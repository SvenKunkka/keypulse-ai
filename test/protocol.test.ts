import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { AgentState, Command, Effect, crc8, decodePacket, encodePacket } from '../src/protocol.js';

describe('KeyPulse protocol', () => {
  test('SET_SLOT round trips in one fixed 32-byte packet', () => {
    const packet = encodePacket({ command: Command.SetSlot, seq: 42, slot: 3, ledIndex: 87, effect: Effect.Breathe, color: { r: 1, g: 2, b: 255 }, brightness: 73, periodMs: 1400, state: AgentState.Thinking, ttlMs: 120000 });
    assert.equal(packet.length, 32);
    assert.deepEqual(decodePacket(packet), { command: Command.SetSlot, seq: 42, slot: 3, ledIndex: 87, effect: Effect.Breathe, color: { r: 1, g: 2, b: 255 }, brightness: 73, periodMs: 1400, state: AgentState.Thinking, ttlMs: 120000 });
  });
  test('CRC rejects corruption', () => {
    const packet = encodePacket({ command: Command.ClearAll, seq: 1 });
    packet[10] ^= 0xff;
    assert.throws(() => decodePacket(packet), /CRC/);
  });
  test('CRC-8 has a stable cross-language vector', () => {
    assert.equal(crc8(Uint8Array.from([0x4b,0x50,2,0x12,1,0])), 0xf5);
  });
  test('LED_INFO_REPLY carries the physical key position and keycode', () => {
    const packet=encodePacket({command:Command.LedInfoReply,seq:7,ledIndex:42,row:3,col:5,x:120,y:32,keycode:0x04,flags:1});
    assert.deepEqual(decodePacket(packet),{command:Command.LedInfoReply,seq:7,ledIndex:42,row:3,col:5,x:120,y:32,keycode:0x04,flags:1});
  });
});
