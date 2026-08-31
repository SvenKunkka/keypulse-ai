import { createRequire } from 'node:module';
import { Command, decodePacket, encodePacket, Feature, type Packet } from './protocol.js';
import type { DeviceIdentity, TransportConfig } from './types.js';

export interface TransportState {
  connected: boolean;
  device?: DeviceIdentity;
  error?: string;
}

export interface Transport {
  readonly label: string;
  open(onPacket: (packet: Packet) => void, onState?: (state: TransportState) => void): Promise<void>;
  write(packet: Packet): Promise<void>;
  close(): Promise<void>;
}

export class SimulatorTransport implements Transport {
  readonly label = 'simulator';
  readonly packets: Packet[] = [];
  private onPacket: ((packet: Packet) => void) | null = null;
  private onState: ((state: TransportState) => void) | null = null;
  constructor(private readonly ledCount = 87, private readonly maxSlots = 12) {}
  async open(onPacket: (packet: Packet) => void, onState?: (state: TransportState) => void): Promise<void> {
    this.onPacket = onPacket;
    this.onState = onState ?? null;
    this.onState?.({ connected: true, device: { id: 'simulator:tkl-87', name: 'Virtual TKL 87', kind: 'simulator' } });
  }
  async write(packet: Packet): Promise<void> {
    this.packets.push(decodePacket(encodePacket(packet)));
    if (packet.command === Command.Hello) {
      this.onPacket?.({ command: Command.HelloReply, seq: packet.seq, maxSlots: this.maxSlots, ledCount: this.ledCount, features: Feature.AutonomousEffects | Feature.LedInfo });
    } else if (packet.command === Command.GetLedInfo) {
      const key = simulatorKey(packet.ledIndex, this.ledCount);
      this.onPacket?.({ command: Command.LedInfoReply, seq: packet.seq, ...key });
    } else if (packet.command === Command.Ping) {
      this.onPacket?.({ command: Command.Pong, seq: packet.seq, uptimeMs: packet.uptimeMs });
    }
  }
  async close(): Promise<void> {
    this.onState?.({ connected: false });
    this.onPacket = null;
    this.onState = null;
  }
}

interface HidConfig { path: string; identity: DeviceIdentity }

class HidTransport implements Transport {
  readonly label = 'qmk-raw-hid';
  private device: any;
  private onState: ((state: TransportState) => void) | null = null;
  constructor(private readonly config: HidConfig) {}
  async open(onPacket: (packet: Packet) => void, onState?: (state: TransportState) => void): Promise<void> {
    const require = createRequire(import.meta.url);
    let hid: any;
    try { hid = require('node-hid'); } catch { throw new Error('node-hid is not installed'); }
    this.onState = onState ?? null;
    this.device = new hid.HID(this.config.path);
    this.device.on('data', (data: Buffer) => {
      const raw = data.length === 33 && data[0] === 0 ? data.subarray(1) : data;
      try { onPacket(decodePacket(Uint8Array.from(raw))); } catch { /* unrelated vendor report */ }
    });
    this.device.on('error', (error: Error) => this.onState?.({ connected: false, device: this.config.identity, error: error.message }));
    this.onState?.({ connected: true, device: this.config.identity });
  }
  async write(packet: Packet): Promise<void> {
    if (!this.device) throw new Error('HID transport is not open');
    const written = this.device.write([0, ...encodePacket(packet)]);
    if (written <= 0) throw new Error('HID write failed');
  }
  async close(): Promise<void> {
    try { this.device?.close(); } finally { this.device = null; }
  }
}

interface SerialConfig { path: string; baudRate: number; identity: DeviceIdentity }

class SerialTransport implements Transport {
  readonly label = 'zmk-cdc-acm';
  private port: any;
  private buffer = Buffer.alloc(0);
  private onState: ((state: TransportState) => void) | null = null;
  constructor(private readonly config: SerialConfig) {}
  async open(onPacket: (packet: Packet) => void, onState?: (state: TransportState) => void): Promise<void> {
    const require = createRequire(import.meta.url);
    let serial: any;
    try { serial = require('serialport'); } catch { throw new Error('serialport is not installed'); }
    this.onState = onState ?? null;
    this.port = new serial.SerialPort({ path: this.config.path, baudRate: this.config.baudRate, autoOpen: false });
    await new Promise<void>((resolve, reject) => this.port.open((err: Error | null) => err ? reject(err) : resolve()));
    this.port.on('data', (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      while (this.buffer.length >= 32) {
        const magic = this.buffer.indexOf(Buffer.from([0x4b, 0x50]));
        if (magic < 0) { this.buffer = Buffer.alloc(0); return; }
        if (magic > 0) this.buffer = this.buffer.subarray(magic);
        if (this.buffer.length < 32) return;
        const frame = this.buffer.subarray(0, 32);
        this.buffer = this.buffer.subarray(32);
        try { onPacket(decodePacket(Uint8Array.from(frame))); } catch { /* resync */ }
      }
    });
    const disconnected = (error?: Error) => this.onState?.({ connected: false, device: this.config.identity, error: error?.message });
    this.port.on('error', disconnected);
    this.port.on('close', () => disconnected());
    this.onState?.({ connected: true, device: this.config.identity });
  }
  async write(packet: Packet): Promise<void> {
    if (!this.port?.isOpen) throw new Error('serial transport is not open');
    await new Promise<void>((resolve, reject) => this.port.write(Buffer.from(encodePacket(packet)), (err: Error | null) => err ? reject(err) : resolve()));
  }
  async close(): Promise<void> {
    if (this.port?.isOpen) await new Promise<void>((resolve) => this.port.close(() => resolve()));
    this.port = null;
  }
}

export interface TransportCandidate {
  identity: DeviceIdentity;
  create(): Transport;
}

export type CandidateScanner = () => Promise<TransportCandidate[]>;

export class AutoDiscoveryTransport implements Transport {
  readonly label = 'auto-discovery';
  private active: Transport | null = null;
  private stopped = true;
  private scanning = false;
  private timer: NodeJS.Timeout | null = null;
  private hello: Extract<Packet, { command: Command.Hello }> = { command: Command.Hello, seq: 0xa11d };
  private onPacket: (packet: Packet) => void = () => {};
  private onState: (state: TransportState) => void = () => {};

  constructor(private readonly config: Extract<TransportConfig, { kind: 'auto' }>, private readonly scanner: CandidateScanner = scanTransportCandidates) {}

  async open(onPacket: (packet: Packet) => void, onState?: (state: TransportState) => void): Promise<void> {
    this.onPacket = onPacket;
    this.onState = onState ?? (() => {});
    this.stopped = false;
    this.onState({ connected: false });
    void this.scanNow();
  }

  async write(packet: Packet): Promise<void> {
    if (packet.command === Command.Hello) this.hello = packet;
    if (this.active) return this.active.write(packet);
    if (packet.command !== Command.Hello) throw new Error('no compatible KeyPulse keyboard is connected');
  }

  async close(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const active = this.active;
    this.active = null;
    await active?.close();
    this.onState({ connected: false });
  }

  private schedule(): void {
    if (this.stopped || this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; void this.scanNow(); }, Math.max(500, this.config.scanIntervalMs ?? 2000));
  }

  private async scanNow(): Promise<void> {
    if (this.stopped || this.scanning || this.active) return;
    this.scanning = true;
    try {
      const candidates = await this.scanner();
      candidates.sort((a, b) => Number(b.identity.id === this.config.preferredDeviceId) - Number(a.identity.id === this.config.preferredDeviceId));
      for (const candidate of candidates) {
        if (this.stopped) return;
        const transport = candidate.create();
        let resolveProbe!: (packet: Packet | null) => void;
        const probe = new Promise<Packet | null>((resolve) => { resolveProbe = resolve; });
        let settled = false;
        const settle = (packet: Packet | null) => { if (!settled) { settled = true; resolveProbe(packet); } };
        try {
          await transport.open((packet) => {
            if (packet.command === Command.HelloReply && packet.seq === this.hello.seq) settle(packet);
            else if (this.active === transport) this.onPacket(packet);
          }, (state) => {
            if (this.active === transport && !state.connected) void this.disconnected(transport, state.error);
          });
          await transport.write(this.hello);
          const timeout = setTimeout(() => settle(null), 350);
          const reply = await probe;
          clearTimeout(timeout);
          if (reply?.command === Command.HelloReply) {
            this.active = transport;
            this.onState({ connected: true, device: candidate.identity });
            this.onPacket(reply);
            return;
          }
        } catch { /* candidate is not a KeyPulse endpoint */ }
        await transport.close().catch(() => {});
      }
      this.onState({ connected: false, error: '未发现兼容的 KeyPulse 键盘，正在自动扫描' });
    } finally {
      this.scanning = false;
      this.schedule();
    }
  }

  private async disconnected(transport: Transport, error?: string): Promise<void> {
    if (this.active !== transport) return;
    this.active = null;
    await transport.close().catch(() => {});
    this.onState({ connected: false, error: error ?? '键盘已断开，正在自动重连' });
    this.schedule();
  }
}

export async function scanTransportCandidates(): Promise<TransportCandidate[]> {
  const candidates: TransportCandidate[] = [];
  const require = createRequire(import.meta.url);
  try {
    const hid = require('node-hid');
    for (const device of hid.devices()) {
      const usagePage = Number(device.usagePage ?? 0);
      const usage = Number(device.usage ?? 0);
      if (!device.path || usagePage !== 0xff60 || usage !== 0x61) continue;
      const identity: DeviceIdentity = {
        id: `hid:${device.serialNumber || device.path}`,
        name: cleanName(device.product, 'QMK RGB Keyboard'),
        manufacturer: device.manufacturer || undefined,
        kind: 'hid',
      };
      candidates.push({ identity, create: () => new HidTransport({ path: String(device.path), identity }) });
    }
  } catch { /* HID support is optional */ }
  try {
    const serial = require('serialport');
    const ports = await serial.SerialPort.list();
    for (const port of ports) {
      const usbLike = Boolean(port.vendorId || port.productId || /usbmodem|ttyacm|^com\d+$/i.test(port.path));
      if (!port.path || !usbLike) continue;
      const identity: DeviceIdentity = {
        id: `serial:${port.serialNumber || port.path}`,
        name: cleanName(port.friendlyName || port.manufacturer, 'ZMK RGB Keyboard'),
        manufacturer: port.manufacturer || undefined,
        kind: 'serial',
      };
      candidates.push({ identity, create: () => new SerialTransport({ path: port.path, baudRate: 115200, identity }) });
    }
  } catch { /* serial support is optional */ }
  return dedupe(candidates);
}

export function createTransport(config: TransportConfig): Transport {
  if (config.kind === 'simulator') return new SimulatorTransport(config.ledCount, config.maxSlots);
  return new AutoDiscoveryTransport(config);
}

function cleanName(value: unknown, fallback: string): string {
  const name = String(value ?? '').trim();
  return name || fallback;
}

function dedupe(candidates: TransportCandidate[]): TransportCandidate[] {
  return [...new Map(candidates.map((candidate) => [candidate.identity.id, candidate])).values()];
}

const TKL_ROWS: number[][] = [
  [0x29,0x3a,0x3b,0x3c,0x3d,0x3e,0x3f,0x40,0x41,0x42,0x43,0x44,0x45,0x46,0x47,0x48],
  [0x35,0x1e,0x1f,0x20,0x21,0x22,0x23,0x24,0x25,0x26,0x27,0x2d,0x2e,0x2a,0x49,0x4a,0x4b],
  [0x2b,0x14,0x1a,0x08,0x15,0x17,0x1c,0x18,0x0c,0x12,0x13,0x2f,0x30,0x31,0x4c,0x4d,0x4e],
  [0x39,0x04,0x16,0x07,0x09,0x0a,0x0b,0x0d,0x0e,0x0f,0x33,0x34,0x28],
  [0xe1,0x1d,0x1b,0x06,0x19,0x05,0x11,0x10,0x36,0x37,0x38,0xe5,0x52],
  [0xe0,0xe3,0xe2,0x2c,0xe6,0xe7,0x65,0xe4,0x50,0x51,0x4f],
];

function simulatorKey(ledIndex: number, ledCount: number): { ledIndex: number; row: number; col: number; x: number; y: number; keycode: number; flags: number } {
  let offset = 0;
  for (let row = 0; row < TKL_ROWS.length; row++) {
    const keys = TKL_ROWS[row];
    if (ledIndex < offset + keys.length) {
      const col = ledIndex - offset;
      return { ledIndex, row, col, x: Math.round(col * 224 / Math.max(1, keys.length - 1)), y: Math.round(row * 64 / Math.max(1, TKL_ROWS.length - 1)), keycode: keys[col], flags: 1 };
    }
    offset += keys.length;
  }
  return { ledIndex, row: 255, col: 255, x: Math.round((ledIndex % 18) * 224 / 17), y: Math.round(Math.floor(ledIndex / 18) * 64 / Math.max(1, Math.ceil(ledCount / 18) - 1)), keycode: 0, flags: 1 };
}
