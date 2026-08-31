import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ConfigStore } from './config.js';
import type { KeyPulseEngine } from './engine.js';
import type { AgentEvent, AppConfig } from './types.js';
import { conversationChoices, resolveConversationUrl, SOFTWARE } from './conversations.js';

const UI_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ui');

export class ControlServer {
  private server: http.Server | null = null;
  constructor(private readonly store: ConfigStore, private readonly engine: KeyPulseEngine) {}

  async start(port = this.store.get().port): Promise<number> {
    this.server = http.createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(port, '127.0.0.1', () => resolve());
    });
    return (this.server.address() as { port: number }).port;
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    this.server = null;
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    try {
      if (req.method === 'GET' && url.pathname === '/') return this.file(res, 'index.html', 'text/html; charset=utf-8');
      if (req.method === 'GET' && url.pathname === '/app.js') return this.file(res, 'app.js', 'text/javascript; charset=utf-8');
      if (req.method === 'GET' && url.pathname === '/styles.css') return this.file(res, 'styles.css', 'text/css; charset=utf-8');
      if (req.method === 'GET' && url.pathname === '/api/bootstrap') return this.json(res, 200, { config: this.store.get(), token: this.store.token, device: this.engine.getStatus(), events: this.engine.getEvents(), software: SOFTWARE, conversations: conversationChoices(this.engine.getEvents()) });
      if (req.method === 'GET' && url.pathname === '/api/status') return this.json(res, 200, { device: this.engine.getStatus(), events: this.engine.getEvents() });
      if (req.method === 'GET' && url.pathname === '/api/conversations') {
        const softwareId = url.searchParams.get('softwareId');
        const conversations = conversationChoices(this.engine.getEvents()).filter((choice) => !softwareId || choice.softwareId === softwareId);
        return this.json(res, 200, { software: SOFTWARE, conversations });
      }
      if (req.method === 'POST' && url.pathname === '/api/conversations/resolve') {
        const body = await this.body<{ url: string }>(req);
        const conversation = resolveConversationUrl(body.url, conversationChoices(this.engine.getEvents()));
        return this.json(res, 200, conversation);
      }
      if (req.method === 'POST' && url.pathname === '/api/keys/preview') {
        const body = await this.body<{ ledIndex: number }>(req);
        await this.engine.previewKey(body.ledIndex);
        return this.json(res, 200, { ok: true, ledIndex: body.ledIndex });
      }
      if (req.method === 'PUT' && url.pathname === '/api/config') {
        const next = await this.body<AppConfig>(req);
        const saved = this.store.set(next);
        this.engine.updateConfig(saved);
        return this.json(res, 200, saved);
      }
      if (req.method === 'POST' && url.pathname === '/v1/events') {
        this.authorize(req);
        const event = await this.body<AgentEvent>(req);
        const resolved = await this.engine.ingest(event);
        return this.json(res, 202, { accepted: true, slots: resolved.map((r) => r.mapping.slot) });
      }
      if (req.method === 'POST' && url.pathname === '/api/clear') {
        await this.engine.clearAll();
        return this.json(res, 200, { ok: true });
      }
      this.json(res, 404, { error: 'not found' });
    } catch (error) {
      this.json(res, error instanceof UnauthorizedError ? 401 : 400, { error: (error as Error).message });
    }
  }

  private authorize(req: http.IncomingMessage): void {
    if (req.headers.authorization !== `Bearer ${this.store.token}`) throw new UnauthorizedError('unauthorized');
  }

  private async body<T>(req: http.IncomingMessage): Promise<T> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      const part = Buffer.from(chunk);
      size += part.length;
      if (size > 64 * 1024) throw new Error('request too large');
      chunks.push(part);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as T;
  }

  private file(res: http.ServerResponse, name: string, type: string): void {
    const data = fs.readFileSync(path.join(UI_ROOT, name));
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length, 'Cache-Control': 'no-store' });
    res.end(data);
  }

  private json(res: http.ServerResponse, status: number, body: unknown): void {
    const data = Buffer.from(JSON.stringify(body));
    res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': data.length, 'Cache-Control': 'no-store' });
    res.end(data);
  }
}

class UnauthorizedError extends Error {}
