import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { defaultConfig } from '../src/config.js';
import { KeyPulseEngine, resolveMappings } from '../src/engine.js';
import { Command, Effect } from '../src/protocol.js';
import { SimulatorTransport } from '../src/transports.js';

describe('conversation mapping engine', () => {
  test('wildcards and exact mappings can target different slots', () => {
    const config = defaultConfig();
    config.mappings = [
      { id:'all',label:'all',provider:'*',session:'*',slot:0,ledIndex:1,enabled:true },
      { id:'exact',label:'exact',provider:'codex',session:'task-42',slot:1,ledIndex:8,enabled:true },
    ];
    const rows = resolveMappings(config,{eventId:'e',providerId:'codex',sessionId:'task-42',state:'waiting-approval'});
    assert.deepEqual(rows.map(r=>r.mapping.slot),[0,1]);
    assert.equal(rows[0].style.effect,Effect.Blink);
  });
  test('glob mappings match a family of session ids', () => {
    const config=defaultConfig();
    config.mappings=[{id:'g',label:'g',provider:'codex',session:'task-*',slot:0,ledIndex:0,enabled:true}];
    assert.equal(resolveMappings(config,{eventId:'e',providerId:'codex',sessionId:'task-42',state:'thinking'}).length,1);
    assert.equal(resolveMappings(config,{eventId:'f',providerId:'codex',sessionId:'chat-42',state:'thinking'}).length,0);
  });
  test('ingest emits one autonomous slot command per matching conversation binding', async () => {
    const config=defaultConfig();
    config.mappings=[{id:'x',label:'x',provider:'codex',session:'s1',slot:2,ledIndex:11,enabled:true}];
    const transport=new SimulatorTransport(87,12);
    const engine=new KeyPulseEngine(config,transport);
    await engine.start();
    await engine.ingest({eventId:'e1',providerId:'codex',sessionId:'s1',state:'thinking'});
    const set=transport.packets.find(p=>p.command===Command.SetSlot);
    assert.ok(set && set.command===Command.SetSlot);
    assert.equal(set.slot,2); assert.equal(set.ledIndex,11); assert.equal(set.effect,Effect.Breathe);
    await engine.stop();
  });
  test('device capability limits are enforced', async () => {
    const config=defaultConfig();
    config.mappings=[{id:'x',label:'x',provider:'*',session:'*',slot:20,ledIndex:1,enabled:true}];
    const engine=new KeyPulseEngine(config,new SimulatorTransport(87,12));
    await engine.start();
    await assert.rejects(engine.ingest({eventId:'e',providerId:'p',sessionId:'s',state:'done'}),/slot 20/);
    await engine.stop();
  });
  test('duplicate event ids are idempotent', async () => {
    const config=defaultConfig();config.mappings=[{id:'x',label:'x',provider:'*',session:'*',slot:0,ledIndex:0,enabled:true}];const transport=new SimulatorTransport();const engine=new KeyPulseEngine(config,transport);await engine.start();
    const event={eventId:'same',providerId:'p',sessionId:'s',state:'done' as const};
    assert.equal((await engine.ingest(event)).length,1);assert.equal((await engine.ingest(event)).length,0);
    assert.equal(transport.packets.filter(p=>p.command===Command.SetSlot).length,1);await engine.stop();
  });
  test('keyboard layout is read from firmware and exposes named physical keys', async () => {
    const engine=new KeyPulseEngine(defaultConfig(),new SimulatorTransport(87,12));await engine.start();
    const status=engine.getStatus();assert.equal(status.keys.length,87);assert.equal(status.keys[0].label,'Esc');assert.equal(status.keys[1].label,'F1');
    await engine.stop();
  });
});
