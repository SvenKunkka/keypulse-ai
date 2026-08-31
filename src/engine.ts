import { EventEmitter } from 'node:events';
import { AgentState, Command, Effect, Feature, type Packet } from './protocol.js';
import type { AgentEvent, AppConfig, DeviceCapabilities, KeyDescriptor, ResolvedSlot, StateName } from './types.js';
import type { Transport, TransportState } from './transports.js';

const STATE_IDS: Record<StateName, AgentState> = {
  idle: AgentState.Idle,
  thinking: AgentState.Thinking,
  'tool-running': AgentState.ToolRunning,
  'waiting-approval': AgentState.WaitingApproval,
  'waiting-user': AgentState.WaitingUser,
  done: AgentState.Done,
  error: AgentState.Error,
  offline: AgentState.Offline,
};

/** States that may legitimately outlive sessionTimeoutMs (long tool calls,
 *  long-running approvals). They use activeTimeoutMs instead. */
const ACTIVE_STATES = new Set<StateName>(['thinking', 'tool-running', 'waiting-approval', 'waiting-user']);
/** PING heartbeat period. Must stay well below the firmware host-timeout
 *  watchdog (KEYPULSE_HOST_TIMEOUT_MS / CONFIG_KEYPULSE_HOST_TIMEOUT_MS). */
const HEARTBEAT_INTERVAL_MS = 30_000;
/** A PING that goes unanswered for this long marks the link suspect. */
const HEARTBEAT_LOST_MS = 90_000;
const PREVIEW_TTL_MS = 2200;
/** Upper bound on remembered event ids (FIFO eviction). */
const MAX_SEEN_EVENT_IDS = 10_000;

export class KeyPulseEngine extends EventEmitter {
  private seq = 0;
  private events = new Map<string, AgentEvent>();
  private staleSlots = new Set<number>();
  /** Insertion-ordered map used as an LRU-ish set (oldest evicted first). */
  private seenEventIds = new Map<string, boolean>();
  private timer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private lastPong = 0;
  private heartbeatLost = false;
  private previewGen = 0;
  private capabilities: DeviceCapabilities;

  constructor(private config: AppConfig, private transport: Transport) {
    super();
    this.capabilities = { connected: false, ledCount: 0, maxSlots: 0, features: 0, transport: transport.label, keys: [] };
  }

  /** True when the transport may receive writes. The simulator is a virtual
   *  device whose writes are harmless, so the write gate never applies to it. */
  private writesAllowed(): boolean {
    if (this.transport.label === 'simulator') return true;
    return this.config.writesEnabled;
  }

  private assertWrites(action: string): void {
    if (!this.writesAllowed()) throw new Error(`${action}：写入已禁用。请先在控制面板开启“启用写入”。`);
  }

  async start(): Promise<void> {
    try {
      this.transport.setWritesEnabled?.(this.writesAllowed());
      await this.transport.open((packet) => this.receive(packet), (state) => this.transportState(state));
      if (this.writesAllowed()) {
        await this.transport.write({ command: Command.Hello, seq: this.nextSeq() });
      } else {
        this.capabilities.lastError = '写入已禁用（只读模式）：开启写入后才会探测并连接键盘';
        this.emitStatus();
      }
    } catch (error) {
      this.capabilities.connected = false;
      this.capabilities.lastError = (error as Error).message;
    }
    this.timer = setInterval(() => void this.expireStaleSessions(), 1000);
    this.heartbeatTimer = setInterval(() => void this.heartbeatTick(), HEARTBEAT_INTERVAL_MS);
    this.emitStatus();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
    await this.transport.close();
    this.capabilities.connected = false;
    this.emitStatus();
  }

  getStatus(): DeviceCapabilities { return { ...this.capabilities }; }
  getEvents(): AgentEvent[] { return [...this.events.values()].sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0)); }

  updateConfig(config: AppConfig): void {
    const wasEnabled = this.config.writesEnabled;
    this.config = config;
    this.transport.setWritesEnabled?.(this.writesAllowed());
    // Write gate flipped off -> on: drop any stale connection state and
    // re-run the handshake probe now that the host may write again.
    if (!wasEnabled && this.writesAllowed() && this.transport.label !== 'simulator') {
      this.capabilities.connected = false;
      this.capabilities.ledCount = 0;
      this.capabilities.maxSlots = 0;
      this.capabilities.features = 0;
      this.capabilities.keys = [];
      this.capabilities.lastError = undefined;
      void this.transport.write({ command: Command.Hello, seq: this.nextSeq() })
        .then(() => this.transport.rescan?.())
        .catch(() => {});
      this.emitStatus();
    }
  }


  async ingest(event: AgentEvent): Promise<ResolvedSlot[]> {
    validateEvent(event);
    if (this.seenEventIds.has(event.eventId)) return [];
    // Insertion-ordered map as a capped FIFO: evict the oldest seen id so a
    // replayed eventId cannot be resubmitted after a full-map reset.
    this.seenEventIds.set(event.eventId, true);
    if (this.seenEventIds.size > MAX_SEEN_EVENT_IDS) this.seenEventIds.delete(this.seenEventIds.keys().next().value!);
    event.timestamp ??= Date.now();
    this.events.set(keyOf(event), { ...event });
    const resolved = resolveMappings(this.config, event);
    if (this.writesAllowed()) {
      for (const item of resolved) {
        this.staleSlots.delete(item.mapping.slot);
        await this.sendSlot(item);
      }
    }
    this.emit('event', event);
    return resolved;
  }

  async clearAll(): Promise<void> {
    this.assertWrites('清空指示灯');
    await this.transport.write({ command: Command.ClearAll, seq: this.nextSeq() });
    this.events.clear();
    this.seenEventIds.clear();
    this.staleSlots.clear();
  }

  async previewKey(ledIndex: number): Promise<void> {
    this.assertWrites('按键预览闪烁');
    if (!Number.isInteger(ledIndex) || ledIndex < 0 || (this.capabilities.ledCount > 0 && ledIndex >= this.capabilities.ledCount)) throw new Error('invalid key LED');
    const slot = Math.max(0, (this.capabilities.maxSlots || 1) - 1);
    const gen = ++this.previewGen;
    await this.transport.write({
      command: Command.SetSlot, seq: this.nextSeq(), slot, ledIndex, effect: Effect.Blink,
      color: { r: 255, g: 255, b: 255 }, brightness: 100, periodMs: 240,
      state: AgentState.WaitingUser, ttlMs: PREVIEW_TTL_MS,
    });
    // Restore whatever the previewed slot held before the locator blink, so a
    // bound conversation is never permanently replaced by the preview.
    setTimeout(() => { if (gen === this.previewGen) void this.restoreSlot(slot); }, PREVIEW_TTL_MS + 400);
  }

  private async restoreSlot(slot: number): Promise<void> {
    if (!this.writesAllowed()) return;
    const mapping = this.config.mappings.find((m) => m.enabled && m.slot === slot);
    if (!mapping) {
      await this.transport.write({ command: Command.ClearSlot, seq: this.nextSeq(), slot }).catch(() => {});
      return;
    }
    const events = [...this.events.values()].filter((e) => matches(mapping.provider, e.providerId) && matches(mapping.session, e.sessionId));
    const latest = events.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))[0];
    const stateName = latest?.state ?? 'idle';
    const state = STATE_IDS[stateName];
    const style = this.config.styles[stateName] ?? this.config.styles.idle;
    await this.sendSlot({ mapping, stateName, state, style }).catch(() => {});
  }

  private async sendSlot(item: ResolvedSlot): Promise<void> {
    this.assertWrites('写入对话灯效');
    if (this.capabilities.maxSlots > 0 && item.mapping.slot >= this.capabilities.maxSlots) throw new Error(`slot ${item.mapping.slot} exceeds device limit ${this.capabilities.maxSlots}`);
    if (this.capabilities.ledCount > 0 && item.mapping.ledIndex >= this.capabilities.ledCount) throw new Error(`LED ${item.mapping.ledIndex} exceeds device limit ${this.capabilities.ledCount}`);
    await this.transport.write({
      command: Command.SetSlot, seq: this.nextSeq(), slot: item.mapping.slot, ledIndex: item.mapping.ledIndex,
      effect: item.style.effect, color: item.style.color, brightness: item.style.brightness,
      periodMs: item.style.periodMs, state: item.state, ttlMs: this.timeoutFor(item.stateName),
    });
  }

  private timeoutFor(stateName: StateName): number {
    const override = this.config.stateTimeoutsMs?.[stateName];
    if (override !== undefined) return override;
    return ACTIVE_STATES.has(stateName) ? (this.config.activeTimeoutMs ?? 600_000) : this.config.sessionTimeoutMs;
  }

  private receive(packet: Packet): void {
    if (packet.command === Command.HelloReply) {
      this.lastPong = Date.now();
      this.heartbeatLost = false;
      this.capabilities = { ...this.capabilities, connected: true, ledCount: packet.ledCount, maxSlots: packet.maxSlots, features: packet.features, transport: this.transport.label, lastError: undefined, keys: [] };
      this.emitStatus();
      if ((packet.features & Feature.LedInfo) !== 0 && packet.ledCount > 0) void this.requestLedInfo(0);
      else this.capabilities.keys = fallbackKeys(packet.ledCount);
    } else if (packet.command === Command.Pong) {
      this.lastPong = Date.now();
      if (this.heartbeatLost) { this.heartbeatLost = false; this.capabilities.lastError = undefined; this.emitStatus(); }
    } else if (packet.command === Command.LedInfoReply) {
      const key: KeyDescriptor = { ...packet, label: keyLabel(packet.keycode, packet.row, packet.col, packet.ledIndex) };
      const existing = this.capabilities.keys.findIndex((item) => item.ledIndex === key.ledIndex);
      if (existing >= 0) this.capabilities.keys[existing] = key;
      else this.capabilities.keys.push(key);
      this.capabilities.keys.sort((a, b) => a.ledIndex - b.ledIndex);
      this.emitStatus();
      if (key.ledIndex + 1 < this.capabilities.ledCount) void this.requestLedInfo(key.ledIndex + 1);
    }
  }

  private async requestLedInfo(ledIndex: number): Promise<void> {
    try { await this.transport.write({ command: Command.GetLedInfo, seq: this.nextSeq(), ledIndex }); }
    catch (error) { this.capabilities.lastError = `读取键位失败: ${(error as Error).message}`; this.emitStatus(); }
  }

  private transportState(state: TransportState): void {
    this.capabilities.connected = state.connected;
    if (state.device) this.capabilities.device = state.device;
    this.capabilities.lastError = state.error;
    if (!state.connected) {
      this.capabilities.ledCount = 0;
      this.capabilities.maxSlots = 0;
      this.capabilities.features = 0;
      this.capabilities.keys = [];
    }
    this.emitStatus();
  }

  private async expireStaleSessions(): Promise<void> {
    const now = Date.now();
    for (const event of this.events.values()) {
      if (now - (event.timestamp ?? now) <= this.timeoutFor(event.state)) continue;
      for (const mapping of this.config.mappings.filter((m) => m.enabled && matches(m.provider, event.providerId) && matches(m.session, event.sessionId))) {
        if (this.staleSlots.has(mapping.slot)) continue;
        this.staleSlots.add(mapping.slot);
        if (this.writesAllowed()) {
          await this.sendSlot({ mapping, stateName: 'offline', state: AgentState.Offline, style: this.config.styles.offline });
        }
      }
    }
  }

  private async heartbeatTick(): Promise<void> {
    if (!this.capabilities.connected) return;
    try {
      await this.transport.write({ command: Command.Ping, seq: this.nextSeq(), uptimeMs: Date.now() >>> 0 });
    } catch { /* device vanished; transport errors surface separately */ }
    const lost = this.lastPong !== 0 && Date.now() - this.lastPong > HEARTBEAT_LOST_MS;
    if (lost && !this.heartbeatLost) {
      this.heartbeatLost = true;
      this.capabilities.lastError = 'heartbeat lost: keyboard did not answer PING';
      this.emitStatus();
    } else if (!lost) {
      this.heartbeatLost = false;
    }
  }

  private emitStatus(): void { this.emit('status', this.getStatus()); }
  private nextSeq(): number { this.seq = (this.seq + 1) & 0xffff; return this.seq; }
}

function fallbackKeys(count: number): KeyDescriptor[] {
  return Array.from({ length: count }, (_, ledIndex) => ({
    ledIndex, row: Math.floor(ledIndex / 18), col: ledIndex % 18,
    x: Math.round((ledIndex % 18) * 224 / 17), y: Math.round(Math.floor(ledIndex / 18) * 64 / Math.max(1, Math.ceil(count / 18) - 1)),
    keycode: 0, flags: 0, label: `灯 ${ledIndex + 1}`,
  }));
}

const KEY_LABELS: Record<number, string> = {
  0x28:'Enter',0x29:'Esc',0x2a:'Backspace',0x2b:'Tab',0x2c:'Space',0x2d:'-',0x2e:'=',0x2f:'[',0x30:']',0x31:'\\',0x33:';',0x34:"'",0x35:'`',0x36:',',0x37:'.',0x38:'/',0x39:'Caps',
  0x46:'PrtSc',0x47:'Scroll',0x48:'Pause',0x49:'Insert',0x4a:'Home',0x4b:'PgUp',0x4c:'Delete',0x4d:'End',0x4e:'PgDn',0x4f:'→',0x50:'←',0x51:'↓',0x52:'↑',0x65:'Menu',
  0xe0:'LCtrl',0xe1:'LShift',0xe2:'LAlt',0xe3:'LWin',0xe4:'RCtrl',0xe5:'RShift',0xe6:'RAlt',0xe7:'RWin',
};
for (let index = 0; index < 26; index++) KEY_LABELS[0x04 + index] = String.fromCharCode(65 + index);
for (let index = 0; index < 9; index++) KEY_LABELS[0x1e + index] = String(index + 1);
KEY_LABELS[0x27] = '0';
for (let index = 0; index < 12; index++) KEY_LABELS[0x3a + index] = `F${index + 1}`;

function keyLabel(keycode: number, row: number, col: number, ledIndex: number): string {
  return KEY_LABELS[keycode] ?? (row !== 255 && col !== 255 ? `R${row + 1}C${col + 1}` : `灯 ${ledIndex + 1}`);
}

export function resolveMappings(config: AppConfig, event: AgentEvent): ResolvedSlot[] {
  return config.mappings
    .filter((m) => m.enabled && matches(m.provider, event.providerId) && matches(m.session, event.sessionId))
    .map((mapping) => ({ mapping, stateName: event.state, state: STATE_IDS[event.state], style: config.styles[event.state] }));
}

function matches(pattern: string, value: string): boolean {
  if (pattern === '*') return true;
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*');
  return new RegExp(`^${escaped}$`).test(value);
}

function keyOf(event: AgentEvent): string { return `${event.providerId}:${event.sessionId}`; }

export function validateEvent(event: AgentEvent): void {
  if (!event || typeof event !== 'object') throw new Error('event must be an object');
  if (!event.eventId || !event.providerId || !event.sessionId) throw new Error('eventId, providerId and sessionId are required');
  if (!(event.state in STATE_IDS)) throw new Error(`unknown state ${event.state}`);
}
