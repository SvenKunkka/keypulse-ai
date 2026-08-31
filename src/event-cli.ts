#!/usr/bin/env node
import * as fs from 'node:fs';
import * as path from 'node:path';
import { configDirectory } from './config.js';
import type { StateName } from './types.js';

const args = new Map<string,string>();
for(let i=2;i<process.argv.length;i+=2) args.set(process.argv[i].replace(/^--/,''),process.argv[i+1] ?? '');
const providerId=args.get('provider') ?? 'custom';
const sessionId=args.get('session') ?? 'default';
const state=(args.get('state') ?? 'thinking') as StateName;
const port=Number(args.get('port') ?? 47125);
const directory=process.env.KEYPULSE_CONFIG_DIR ?? configDirectory();
const token=fs.readFileSync(path.join(directory,'token'),'utf8').trim();
const response=await fetch(`http://127.0.0.1:${port}/v1/events`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({eventId:`${providerId}-${sessionId}-${Date.now()}`,providerId,sessionId,state,timestamp:Date.now(),detail:args.get('detail')})});
if(!response.ok){console.error(await response.text());process.exit(1)}
console.log(await response.text());
