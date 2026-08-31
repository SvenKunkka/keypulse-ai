import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Command, type Packet } from '../src/protocol.js';
import { AutoDiscoveryTransport, serialCandidateAllowed, SimulatorTransport, stripReportPrefix } from '../src/transports.js';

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

test('auto discovery never probes when the write gate is disabled',async()=>{
  const simulator=new SimulatorTransport(61,8);
  const transport=new AutoDiscoveryTransport({kind:'auto',scanIntervalMs:500},async()=>[{identity:{id:'hid:gated',name:'Gated Keyboard',kind:'hid'},create:()=>simulator}]);
  transport.setWritesEnabled(false);
  let stateError='';
  await transport.open(()=>{},(state)=>{if(state.error)stateError=state.error});
  await new Promise((resolve)=>setTimeout(resolve,50));
  assert.equal(simulator.packets.length,0,'no HELLO may be written while the gate is closed');
  assert.match(stateError,/写入已禁用/);
  await transport.close();
});

test('stripReportPrefix handles 33-byte (report-id) and oversized QMK reports',()=>{
  const frame=Uint8Array.from({length:32},(_,i)=>i);
  // node-hid 33-byte report: leading report id 0
  const withReportId=new Uint8Array([0,...frame]);
  assert.deepEqual([...stripReportPrefix(withReportId)],[...frame]);
  // keyboard compiled with RAW_HID_BUFFER_SIZE=64: 65 bytes with report id
  const oversized=new Uint8Array(65);
  oversized.set([0,...frame]);
  assert.deepEqual([...stripReportPrefix(oversized)],[...frame]);
  // exact 32-byte frame passes through untouched
  assert.deepEqual([...stripReportPrefix(frame)],[...frame]);
});

test('serial candidates are never probed unless explicitly allowed',()=>{
  const port={path:'/dev/ttyACM0',vendorId:'feed',productId:'0001'};
  // default policy: allowSerialProbe is false -> no writes to serial
  assert.equal(serialCandidateAllowed(port,{allowSerialProbe:false}),false);
  assert.equal(serialCandidateAllowed(port,{}),false);
  // non-USB serial path is rejected even when probing is allowed
  assert.equal(serialCandidateAllowed({path:'/dev/cu.some-debugger'},{allowSerialProbe:true}),false);
  // vendor allowlist restricts probing
  assert.equal(serialCandidateAllowed(port,{allowSerialProbe:true,allowedVendorIds:['dead']}),false);
  assert.equal(serialCandidateAllowed(port,{allowSerialProbe:true,allowedVendorIds:['FEED']}),true);
  assert.equal(serialCandidateAllowed(port,{allowSerialProbe:true}),true);
  assert.equal(serialCandidateAllowed({path:''},{allowSerialProbe:true}),false);
});
