#!/usr/bin/env node
import { ConfigStore } from './config.js';
import { KeyPulseEngine } from './engine.js';
import { ControlServer } from './server.js';
import { createTransport } from './transports.js';

const store = new ConfigStore(process.env.KEYPULSE_CONFIG_DIR);
const config = store.get();
if (process.argv.includes('--simulate')) config.transport = { kind: 'simulator', ledCount: 87, maxSlots: 12 };
const transport = createTransport(config.transport, config.discovery);
const engine = new KeyPulseEngine(config, transport);
const server = new ControlServer(store, engine);

try {
  await engine.start();
  const port = await server.start(config.port);
  console.log(`KeyPulse AI is running at http://127.0.0.1:${port}`);
  console.log(`Config: ${store.configPath}`);
  console.log(`Device: ${engine.getStatus().transport} (${engine.getStatus().connected ? 'connected' : 'offline'})`);
} catch (error) {
  console.error(`KeyPulse AI failed to start: ${(error as Error).message}`);
  process.exitCode = 1;
}

const shutdown = async () => {
  await server.stop();
  await engine.stop();
  process.exit(0);
};
process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
