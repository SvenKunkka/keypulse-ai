import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { defaultConfig } from '../src/config.js';
import { KeyPulseEngine, resolveMappings } from '../src/engine.js';
import { AgentState, Command, Effect, type Packet } from '../src/protocol.js';
import { SimulatorTransport, type Transport } from '../src/transports.js';

/** A transport that behaves like a physical keyboard link: the engine's write
 *  gate must apply to it (unlike the simulator, which is exempt). */
class FakePhysicalTransport implements Transport {
  readonly label = 'qmk-raw-hid';
  readonly packets: Packet[] = [];
  async open(): Promise<void> {}
  async write(packet: Packet): Promise<void> { this.packets.push(packet); }
  async close(): Promise<void> {}
}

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
  test('previewKey restores the bound slot afterwards', async () => {
    const config=defaultConfig();
    config.mappings=[{id:'x',label:'x',provider:'codex',session:'s1',slot:11,ledIndex:7,enabled:true}];
    const transport=new SimulatorTransport(87,12);
    const engine=new KeyPulseEngine(config,transport);
    await engine.start();
    await engine.ingest({eventId:'e1',providerId:'codex',sessionId:'s1',state:'tool-running'});
    await engine.previewKey(7);
    const sets=()=>transport.packets.filter(p=>p.command===Command.SetSlot);
    const preview=sets().at(-1);
    assert.equal(preview.effect,Effect.Blink);
    await new Promise((resolve)=>setTimeout(resolve,2800));
    assert.equal(sets().at(-1).effect,Effect.Breathe); // restored tool-running style
    await engine.stop();
  });
  test('previewKey clears an unbound preview slot afterwards', async () => {
    const transport=new SimulatorTransport(87,12);
    const engine=new KeyPulseEngine(defaultConfig(),transport);
    await engine.start();
    await engine.previewKey(3); // no mapping uses slot 11
    await new Promise((resolve)=>setTimeout(resolve,2800));
    assert.ok(transport.packets.some(p=>p.command===Command.ClearSlot&&p.slot===11));
    await engine.stop();
  });
  test('active states are not expired by the short session timeout', async () => {
    const config=defaultConfig();
    config.mappings=[{id:'x',label:'x',provider:'*',session:'*',slot:0,ledIndex:0,enabled:true}];
    const transport=new SimulatorTransport();
    const engine=new KeyPulseEngine(config,transport);
    await engine.start();
    await engine.ingest({eventId:'e1',providerId:'codex',sessionId:'s1',state:'tool-running',timestamp:Date.now()-180_000});
    await new Promise((resolve)=>setTimeout(resolve,1300)); // let expireStaleSessions tick
    assert.equal(transport.packets.filter(p=>p.command===Command.SetSlot&&p.state===AgentState.Offline).length,0);
    // a done state older than sessionTimeoutMs IS expired
    await engine.ingest({eventId:'e2',providerId:'codex',sessionId:'s1',state:'done',timestamp:Date.now()-180_000});
    await new Promise((resolve)=>setTimeout(resolve,1300));
    assert.ok(transport.packets.some(p=>p.command===Command.SetSlot&&p.state===AgentState.Offline));
    await engine.stop();
  });
  test('write gate: physical transports receive no writes while disabled', async (t) => {
    const config=defaultConfig(); // writesEnabled=false
    config.mappings=[{id:'x',label:'x',provider:'*',session:'*',slot:0,ledIndex:0,enabled:true}];
    const transport=new FakePhysicalTransport();
    const engine=new KeyPulseEngine(config,transport);
    t.after(()=>engine.stop());
    await engine.start();
    await engine.ingest({eventId:'e1',providerId:'codex',sessionId:'s1',state:'thinking'});
    assert.equal(transport.packets.length,0,'no SET_SLOT may reach a physical device while the gate is closed');
    await assert.rejects(engine.clearAll(),/写入已禁用/);
    await assert.rejects(engine.previewKey(0),/写入已禁用/);
  });
  test('write gate: enabling writes mid-session triggers a fresh handshake', async (t) => {
    const config=defaultConfig();
    config.mappings=[{id:'x',label:'x',provider:'*',session:'*',slot:0,ledIndex:0,enabled:true}];
    const transport=new FakePhysicalTransport();
    const engine=new KeyPulseEngine(config,transport);
    t.after(()=>engine.stop());
    await engine.start();
    await engine.ingest({eventId:'e1',providerId:'codex',sessionId:'s1',state:'thinking'});
    assert.equal(transport.packets.length,0);
    // mirror production: the server PUTs a validated clone, never mutating the live config
    const next=structuredClone(config);
    next.writesEnabled=true;
    engine.updateConfig(next);
    assert.ok(transport.packets.some(p=>p.command===Command.Hello),'enabling the gate re-runs the HELLO handshake');
    await engine.ingest({eventId:'e2',providerId:'codex',sessionId:'s1',state:'done'});
    assert.ok(transport.packets.some(p=>p.command===Command.SetSlot&&p.state===AgentState.Done));
  });
  test('seen event ids are capped FIFO, so an evicted id may be replayed', async (t) => {
    const config=defaultConfig();
    config.mappings=[{id:'x',label:'x',provider:'*',session:'*',slot:0,ledIndex:0,enabled:true}];
    const transport=new SimulatorTransport();
    const engine=new KeyPulseEngine(config,transport);
    t.after(()=>engine.stop());
    await engine.start();
    await engine.ingest({eventId:'first',providerId:'p',sessionId:'s-first',state:'done'});
    for(let i=0;i<10_000;i++) await engine.ingest({eventId:`evt-${i}`,providerId:'p',sessionId:`s-${i}`,state:'done'});
    // oldest id ('first') has been evicted by the cap and is accepted again
    assert.equal((await engine.ingest({eventId:'first',providerId:'p',sessionId:'s-first',state:'done'})).length,1);
  });
  test('stateTimeoutsMs overrides the active-state expiry', async (t) => {
    const config=defaultConfig();
    config.sessionTimeoutMs=1000;
    config.activeTimeoutMs=1000;
    config.stateTimeoutsMs={thinking:60_000};
    config.mappings=[{id:'x',label:'x',provider:'*',session:'*',slot:0,ledIndex:0,enabled:true}];
    const transport=new SimulatorTransport();
    const engine=new KeyPulseEngine(config,transport);
    t.after(()=>engine.stop());
    await engine.start();
    await engine.ingest({eventId:'e1',providerId:'codex',sessionId:'s1',state:'thinking',timestamp:Date.now()-2000});
    await new Promise((resolve)=>setTimeout(resolve,1400)); // expireStaleSessions ticks
    assert.equal(transport.packets.filter(p=>p.command===Command.SetSlot&&p.state===AgentState.Offline).length,0,'thinking must not expire while the override says 60s');
  });
});
