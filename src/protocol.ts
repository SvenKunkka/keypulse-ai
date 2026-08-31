export const REPORT_SIZE = 32;
export const PROTOCOL_VERSION = 2;

export const Feature = {
  AutonomousEffects: 0x0001,
  LedInfo: 0x0002,
} as const;

export enum Command {
  Hello = 0x01,
  HelloReply = 0x02,
  SetSlot = 0x10,
  ClearSlot = 0x11,
  ClearAll = 0x12,
  Ping = 0x20,
  Pong = 0x21,
  GetLedInfo = 0x30,
  LedInfoReply = 0x31,
}

export enum Effect {
  Off = 0,
  Solid = 1,
  Blink = 2,
  Breathe = 3,
}

export enum AgentState {
  Idle = 0,
  Thinking = 1,
  ToolRunning = 2,
  WaitingApproval = 3,
  WaitingUser = 4,
  Done = 5,
  Error = 6,
  Offline = 7,
}

export interface Rgb { r: number; g: number; b: number }

export interface SlotCommand {
  slot: number;
  ledIndex: number;
  effect: Effect;
  color: Rgb;
  brightness: number;
  periodMs: number;
  state: AgentState;
  ttlMs?: number;
}

export type Packet =
  | { command: Command.Hello; seq: number }
  | { command: Command.HelloReply; seq: number; maxSlots: number; ledCount: number; features: number }
  | ({ command: Command.SetSlot; seq: number } & SlotCommand)
  | { command: Command.ClearSlot; seq: number; slot: number }
  | { command: Command.ClearAll; seq: number }
  | { command: Command.Ping | Command.Pong; seq: number; uptimeMs: number }
  | { command: Command.GetLedInfo; seq: number; ledIndex: number }
  | { command: Command.LedInfoReply; seq: number; ledIndex: number; row: number; col: number; x: number; y: number; keycode: number; flags: number };

export function encodePacket(packet: Packet): Uint8Array {
  const out = new Uint8Array(REPORT_SIZE);
  const view = new DataView(out.buffer);
  out[0] = 0x4b; // K
  out[1] = 0x50; // P
  out[2] = PROTOCOL_VERSION;
  out[3] = packet.command;
  view.setUint16(4, packet.seq & 0xffff, true);
  switch (packet.command) {
    case Command.HelloReply:
      out[6] = clamp(packet.maxSlots, 0, 255);
      view.setUint16(7, clamp(packet.ledCount, 0, 65535), true);
      view.setUint16(9, packet.features & 0xffff, true);
      break;
    case Command.SetSlot:
      out[6] = clamp(packet.slot, 0, 255);
      view.setUint16(7, clamp(packet.ledIndex, 0, 65535), true);
      out[9] = packet.effect;
      out[10] = clamp(packet.color.r, 0, 255);
      out[11] = clamp(packet.color.g, 0, 255);
      out[12] = clamp(packet.color.b, 0, 255);
      out[13] = clamp(packet.brightness, 0, 100);
      view.setUint16(14, clamp(packet.periodMs, 100, 60_000), true);
      out[16] = packet.state;
      view.setUint32(17, Math.max(0, packet.ttlMs ?? 0), true);
      break;
    case Command.ClearSlot:
      out[6] = clamp(packet.slot, 0, 255);
      break;
    case Command.Ping:
    case Command.Pong:
      view.setUint32(6, packet.uptimeMs >>> 0, true);
      break;
    case Command.GetLedInfo:
      view.setUint16(6, clamp(packet.ledIndex, 0, 65535), true);
      break;
    case Command.LedInfoReply:
      view.setUint16(6, clamp(packet.ledIndex, 0, 65535), true);
      out[8] = clamp(packet.row, 0, 255);
      out[9] = clamp(packet.col, 0, 255);
      out[10] = clamp(packet.x, 0, 255);
      out[11] = clamp(packet.y, 0, 255);
      view.setUint16(12, clamp(packet.keycode, 0, 65535), true);
      out[14] = clamp(packet.flags, 0, 255);
      break;
  }
  out[31] = crc8(out.subarray(0, 31));
  return out;
}

export function decodePacket(bytes: Uint8Array): Packet {
  if (bytes.length !== REPORT_SIZE) throw new Error(`packet must be ${REPORT_SIZE} bytes`);
  if (bytes[0] !== 0x4b || bytes[1] !== 0x50) throw new Error('bad KeyPulse magic');
  if (bytes[2] !== PROTOCOL_VERSION) throw new Error(`unsupported protocol ${bytes[2]}`);
  if (crc8(bytes.subarray(0, 31)) !== bytes[31]) throw new Error('bad CRC-8');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const command = bytes[3] as Command;
  const seq = view.getUint16(4, true);
  switch (command) {
    case Command.Hello: return { command, seq };
    case Command.HelloReply: return { command, seq, maxSlots: bytes[6], ledCount: view.getUint16(7, true), features: view.getUint16(9, true) };
    case Command.SetSlot:
      return {
        command, seq, slot: bytes[6], ledIndex: view.getUint16(7, true), effect: bytes[9] as Effect,
        color: { r: bytes[10], g: bytes[11], b: bytes[12] }, brightness: bytes[13],
        periodMs: view.getUint16(14, true), state: bytes[16] as AgentState, ttlMs: view.getUint32(17, true),
      };
    case Command.ClearSlot: return { command, seq, slot: bytes[6] };
    case Command.ClearAll: return { command, seq };
    case Command.Ping:
    case Command.Pong: return { command, seq, uptimeMs: view.getUint32(6, true) };
    case Command.GetLedInfo: return { command, seq, ledIndex: view.getUint16(6, true) };
    case Command.LedInfoReply:
      return { command, seq, ledIndex: view.getUint16(6, true), row: bytes[8], col: bytes[9], x: bytes[10], y: bytes[11], keycode: view.getUint16(12, true), flags: bytes[14] };
    default: throw new Error(`unknown command 0x${Number(bytes[3]).toString(16)}`);
  }
}

export function crc8(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc & 0x80) ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
  }
  return crc;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}
