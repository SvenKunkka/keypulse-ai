import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Command, type Packet } from '../src/protocol.js';
import { AutoDiscoveryTransport, SimulatorTransport } from '../src/transports.js';

test('auto discovery verifies protocol and connects without VID/PID configuration',async()=>{
  const simulator=new SimulatorTransport(61,8);
  const transport=new AutoDiscoveryTransport({kind:'auto',scanIntervalMs:500},async()=>[{identity:{id:'hid:auto-test',name:'Detected Keyboard',kind:'hid'},create:()=>simulator}]);
  let reply:Packet|undefined;
  const connected=new Promise<void>((resolve)=>void transport.open(packet=>{if(packet.command===Command.HelloReply)reply=packet},state=>{if(state.connected)resolve()}));
  await transport.write({command:Command.Hello,seq:77});
  await connected;
  assert.ok(reply?.command===Command.HelloReply);assert.equal(reply.ledCount,61);
  await transport.close();
});
