import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { Effect } from './protocol.js';
import type { AppConfig } from './types.js';

export function defaultConfig(): AppConfig {
  return {
    port: 47125,
    sessionTimeoutMs: 120_000,
    activeTimeoutMs: 600_000,
    transport: { kind: 'auto', scanIntervalMs: 2000 },
    mappings: [],
    styles: {
      idle: { color: { r: 40, g: 40, b: 40 }, effect: Effect.Solid, brightness: 40, periodMs: 1000 },
      thinking: { color: { r: 0, g: 120, b: 255 }, effect: Effect.Breathe, brightness: 80, periodMs: 1400 },
      'tool-running': { color: { r: 150, g: 60, b: 220 }, effect: Effect.Breathe, brightness: 85, periodMs: 900 },
      'waiting-approval': { color: { r: 255, g: 140, b: 0 }, effect: Effect.Blink, brightness: 100, periodMs: 400 },
      'waiting-user': { color: { r: 0, g: 220, b: 220 }, effect: Effect.Blink, brightness: 80, periodMs: 1000 },
      done: { color: { r: 0, g: 220, b: 80 }, effect: Effect.Solid, brightness: 70, periodMs: 1000 },
      error: { color: { r: 255, g: 40, b: 40 }, effect: Effect.Blink, brightness: 100, periodMs: 300 },
      offline: { color: { r: 0, g: 0, b: 0 }, effect: Effect.Off, brightness: 0, periodMs: 1000 },
    },
  };
}

export function configDirectory(): string {
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'KeyPulseAI');
  if (process.platform === 'win32') return path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), 'KeyPulseAI');
  return path.join(process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config'), 'keypulse-ai');
}

export class ConfigStore {
  readonly directory: string;
  readonly configPath: string;
  readonly tokenPath: string;
  private value: AppConfig;
  readonly token: string;

  constructor(directory = configDirectory()) {
    this.directory = directory;
    this.configPath = path.join(directory, 'config.json');
    this.tokenPath = path.join(directory, 'token');
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.value = this.readConfig();
    this.token = this.readToken();
  }

  get(): AppConfig { return structuredClone(this.value); }

  set(next: AppConfig): AppConfig {
    validateConfig(next);
    this.value = structuredClone(next);
    fs.writeFileSync(this.configPath, JSON.stringify(this.value, null, 2), { mode: 0o600 });
    return this.get();
  }

  private readConfig(): AppConfig {
    try {
      const parsed: any = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
      if (parsed.transport?.kind === 'hid' || parsed.transport?.kind === 'serial') parsed.transport = { kind: 'auto', scanIntervalMs: 2000 };
      validateConfig(parsed);
      return parsed;
    } catch {
      return defaultConfig();
    }
  }

  private readToken(): string {
    try {
      const token = fs.readFileSync(this.tokenPath, 'utf8').trim();
      if (token.length >= 32) return token;
    } catch { /* create below */ }
    const token = crypto.randomBytes(24).toString('hex');
    fs.writeFileSync(this.tokenPath, token, { mode: 0o600 });
    return token;
  }
}

export function validateConfig(config: AppConfig): void {
  if (!config || typeof config !== 'object') throw new Error('config must be an object');
  if (!Number.isInteger(config.port) || config.port < 1024 || config.port > 65535) throw new Error('port must be 1024..65535');
  if (!Number.isInteger(config.sessionTimeoutMs) || config.sessionTimeoutMs < 1_000 || config.sessionTimeoutMs > 3_600_000) throw new Error('sessionTimeoutMs must be 1000..3600000');
  if (config.activeTimeoutMs === undefined) config.activeTimeoutMs = 600_000; // legacy configs
  else if (!Number.isInteger(config.activeTimeoutMs) || config.activeTimeoutMs < 1_000 || config.activeTimeoutMs > 3_600_000) throw new Error('activeTimeoutMs must be 1000..3600000');
  if (!Array.isArray(config.mappings) || config.mappings.length > 32) throw new Error('mappings must contain at most 32 entries');
  if (!config.transport || !['auto','simulator'].includes(config.transport.kind)) throw new Error('transport kind must be auto or simulator');
  if (config.transport.kind === 'auto' && config.transport.scanIntervalMs !== undefined && (!Number.isInteger(config.transport.scanIntervalMs) || config.transport.scanIntervalMs < 500 || config.transport.scanIntervalMs > 60_000)) throw new Error('scanIntervalMs must be 500..60000');
  if (config.transport.kind === 'simulator' && (!Number.isInteger(config.transport.ledCount) || config.transport.ledCount < 1 || !Number.isInteger(config.transport.maxSlots) || config.transport.maxSlots < 1)) throw new Error('simulator limits must be positive integers');
  const slots = new Set<number>();
  for (const mapping of config.mappings) {
    if (!mapping.id || !mapping.label || !mapping.provider || !mapping.session) throw new Error('every mapping must reference a selected conversation');
    if (!Number.isInteger(mapping.slot) || mapping.slot < 0 || mapping.slot > 31) throw new Error('slot must be 0..31');
    if (!Number.isInteger(mapping.ledIndex) || mapping.ledIndex < 0 || mapping.ledIndex > 1023) throw new Error('ledIndex must be 0..1023');
    if (slots.has(mapping.slot)) throw new Error(`duplicate slot ${mapping.slot}`);
    slots.add(mapping.slot);
  }
  const states = ['idle','thinking','tool-running','waiting-approval','waiting-user','done','error','offline'];
  for (const name of states) if (!config.styles?.[name as keyof typeof config.styles]) throw new Error(`missing style ${name}`);
  for (const style of Object.values(config.styles)) {
    if (style.brightness < 0 || style.brightness > 100) throw new Error('brightness must be 0..100');
    if (style.periodMs < 100 || style.periodMs > 60_000) throw new Error('periodMs must be 100..60000');
  }
}
