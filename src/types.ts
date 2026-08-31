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

export interface AppConfig {
  port: number;
  sessionTimeoutMs: number;
  /** Timeout for states that legitimately run long (thinking / tool-running /
   *  waiting-approval / waiting-user). Keeps long tool calls lit instead of
   *  falsely flipping them to offline after sessionTimeoutMs. */
  activeTimeoutMs: number;
  mappings: ConversationMapping[];
  styles: Record<StateName, StateStyle>;
  transport: TransportConfig;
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
