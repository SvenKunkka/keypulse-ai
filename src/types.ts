import type { AgentState, Effect, Rgb } from './protocol.js';

export type StateName = 'idle' | 'thinking' | 'tool-running' | 'waiting-approval' | 'waiting-user' | 'done' | 'error' | 'offline';

export interface AgentEvent {
  eventId: string;
  providerId: string;
  sessionId: string;
  state: StateName;
  timestamp?: number;
  title?: string;
  detail?: string;
  softwareId?: string;
  conversationUrl?: string;
}

export interface ConversationMapping {
  id: string;
  label: string;
  provider: string;
  session: string;
  slot: number;
  ledIndex: number;
  enabled: boolean;
  softwareId?: string;
  conversationUrl?: string;
}

export interface StateStyle {
  color: Rgb;
  effect: Effect;
  brightness: number;
  periodMs: number;
}

export type TransportConfig =
  | { kind: 'auto'; scanIntervalMs?: number; preferredDeviceId?: string }
  | { kind: 'simulator'; ledCount: number; maxSlots: number }
  ;

/** Device discovery policy. Safety-first: probing a device means WRITING a
 *  KeyPulse HELLO frame to it, so unknown devices are never written to
 *  unless the user explicitly opts in. */
export interface DiscoveryPolicy {
  /** QMK Raw HID usage page to match during discovery (default 0xFF60).
   *  Overridable for keyboards that compile with a custom RAW_USAGE_PAGE. */
  qmkUsagePage?: number;
  /** QMK Raw HID usage to match during discovery (default 0x61). */
  qmkUsage?: number;
  /** When false (default), ZMK CDC serial candidates are never written to
   *  for probing — zero writes to unknown serial devices. Enable only when
   *  you trust every USB serial device on the machine. */
  allowSerialProbe: boolean;
  /** Optional serial vendor-ID allowlist (lowercase hex strings, e.g.
   *  ["feed"]). When set, only serial candidates whose vendorId matches are
   *  probed; empty list means "no VID restriction". */
  allowedVendorIds?: string[];
  /** Device ids the user explicitly approved. When non-empty, probing is
   *  limited to these ids (id format: "hid:<serial|path>" / "serial:<serial|path>"). */
  approvedDeviceIds?: string[];
}

export interface AppConfig {
  port: number;
  sessionTimeoutMs: number;
  /** Timeout for states that legitimately run long (thinking / tool-running /
   *  waiting-approval / waiting-user). Keeps long tool calls lit instead of
   *  falsely flipping them to offline after sessionTimeoutMs. */
  activeTimeoutMs: number;
  /** Per-state expiry overrides (ms); wins over session/active defaults. */
  stateTimeoutsMs?: Partial<Record<StateName, number>>;
  /** Master write gate. When false (default), the host never writes to a
   *  physical keyboard — no handshake probe, no slot commands, no preview
   *  blinks. The simulator is exempt (virtual device, harmless writes). */
  writesEnabled: boolean;
  mappings: ConversationMapping[];
  styles: Record<StateName, StateStyle>;
  transport: TransportConfig;
  discovery: DiscoveryPolicy;
}

export interface DeviceCapabilities {
  connected: boolean;
  ledCount: number;
  maxSlots: number;
  features: number;
  transport: string;
  lastError?: string;
  device?: DeviceIdentity;
  keys: KeyDescriptor[];
}

export interface DeviceIdentity {
  id: string;
  name: string;
  kind: 'hid' | 'serial' | 'simulator';
  manufacturer?: string;
}

export interface KeyDescriptor {
  ledIndex: number;
  row: number;
  col: number;
  x: number;
  y: number;
  keycode: number;
  flags: number;
  label: string;
}

export interface SoftwareDefinition {
  id: string;
  name: string;
  domains: string[];
  statusSource: 'hook' | 'extension' | 'api';
}

export interface ConversationChoice {
  id: string;
  softwareId: string;
  softwareName: string;
  providerId: string;
  sessionId: string;
  title: string;
  url?: string;
  state?: StateName;
  lastSeen?: number;
  observed: boolean;
}

export interface ResolvedSlot {
  mapping: ConversationMapping;
  stateName: StateName;
  state: AgentState;
  style: StateStyle;
}
