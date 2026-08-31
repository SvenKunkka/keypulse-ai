import type { AgentEvent, ConversationChoice, SoftwareDefinition } from './types.js';

export const SOFTWARE: SoftwareDefinition[] = [
  { id: 'codex', name: 'Codex', domains: ['chatgpt.com'], statusSource: 'hook' },
  { id: 'chatgpt', name: 'ChatGPT', domains: ['chatgpt.com', 'chat.openai.com'], statusSource: 'extension' },
  { id: 'claude', name: 'Claude / Claude Code', domains: ['claude.ai'], statusSource: 'hook' },
  { id: 'gemini', name: 'Gemini', domains: ['gemini.google.com'], statusSource: 'extension' },
  { id: 'cursor', name: 'Cursor', domains: ['cursor.com'], statusSource: 'hook' },
  { id: 'windsurf', name: 'Windsurf', domains: ['windsurf.com', 'codeium.com'], statusSource: 'hook' },
  { id: 'copilot', name: 'GitHub Copilot', domains: ['github.com'], statusSource: 'extension' },
  { id: 'perplexity', name: 'Perplexity', domains: ['perplexity.ai', 'www.perplexity.ai'], statusSource: 'extension' },
];

interface UrlRule {
  softwareId: string;
  test(url: URL): boolean;
  session(url: URL): string | undefined;
}

const rules: UrlRule[] = [
  { softwareId: 'codex', test: (u) => u.hostname === 'chatgpt.com' && /(^|\/)codex(\/|$)/.test(u.pathname), session: idAfter('tasks', 'task', 'threads', 'thread') },
  { softwareId: 'chatgpt', test: domain('chatgpt.com', 'chat.openai.com'), session: idAfter('c', 'share') },
  { softwareId: 'claude', test: domain('claude.ai'), session: idAfter('chat') },
  { softwareId: 'gemini', test: domain('gemini.google.com'), session: idAfter('app') },
  { softwareId: 'cursor', test: domain('cursor.com'), session: idAfter('agents', 'agent', 'chat') },
  { softwareId: 'windsurf', test: domain('windsurf.com', 'codeium.com'), session: lastUsefulSegment },
  { softwareId: 'copilot', test: (u) => u.hostname === 'github.com' && /copilot|spaces/.test(u.pathname), session: lastUsefulSegment },
  { softwareId: 'perplexity', test: domain('perplexity.ai', 'www.perplexity.ai'), session: idAfter('search') },
];

export function resolveConversationUrl(raw: string, observed: ConversationChoice[] = []): ConversationChoice {
  const normalized = normalizeUrl(raw);
  const url = new URL(normalized);
  const rule = rules.find((candidate) => candidate.test(url));
  if (!rule) throw new Error('暂不识别这个链接所属的 AI 软件');
  const software = softwareById(rule.softwareId);
  const sessionId = querySession(url) ?? rule.session(url);
  if (!sessionId) throw new Error(`已识别为 ${software.name}，但链接中没有可识别的对话 ID`);
  const known = observed.find((choice) => choice.softwareId === software.id && (choice.sessionId === sessionId || normalizeMaybe(choice.url) === normalized));
  if (known) return { ...known, url: normalized };
  return {
    id: `${software.id}:${sessionId}`,
    softwareId: software.id,
    softwareName: software.name,
    providerId: software.id,
    sessionId,
    title: `${software.name} 对话 ${shortId(sessionId)}`,
    url: normalized,
    observed: false,
  };
}

export function conversationChoices(events: AgentEvent[]): ConversationChoice[] {
  const choices = new Map<string, ConversationChoice>();
  for (const event of events) {
    const softwareId = event.softwareId ?? event.providerId;
    const software = SOFTWARE.find((item) => item.id === softwareId);
    if (!software) continue;
    const id = `${softwareId}:${event.sessionId}`;
    const current = choices.get(id);
    if (current && (current.lastSeen ?? 0) > (event.timestamp ?? 0)) continue;
    choices.set(id, {
      id,
      softwareId,
      softwareName: software.name,
      providerId: event.providerId,
      sessionId: event.sessionId,
      title: event.title?.trim() || `${software.name} 对话 ${shortId(event.sessionId)}`,
      url: event.conversationUrl,
      state: event.state,
      lastSeen: event.timestamp,
      observed: true,
    });
  }
  return [...choices.values()].sort((a, b) => (b.lastSeen ?? 0) - (a.lastSeen ?? 0));
}

function softwareById(id: string): SoftwareDefinition {
  const software = SOFTWARE.find((item) => item.id === id);
  if (!software) throw new Error(`unknown software ${id}`);
  return software;
}

function domain(...domains: string[]): (url: URL) => boolean {
  return (url) => domains.includes(url.hostname.toLowerCase());
}

function idAfter(...markers: string[]): (url: URL) => string | undefined {
  return (url) => {
    const parts = url.pathname.split('/').filter(Boolean);
    for (const marker of markers) {
      const index = parts.indexOf(marker);
      if (index >= 0 && parts[index + 1]) return decodeURIComponent(parts[index + 1]);
    }
    return lastUsefulSegment(url);
  };
}

function lastUsefulSegment(url: URL): string | undefined {
  const parts = url.pathname.split('/').filter(Boolean);
  const value = parts.at(-1);
  return value && !['app', 'chat', 'search', 'copilot', 'codex'].includes(value) ? decodeURIComponent(value) : undefined;
}

function querySession(url: URL): string | undefined {
  for (const key of ['conversationId', 'conversation_id', 'sessionId', 'session_id', 'threadId', 'thread_id', 'taskId', 'task_id', 'chatId', 'chat_id']) {
    const value = url.searchParams.get(key)?.trim();
    if (value) return value;
  }
  return undefined;
}

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('请粘贴对话链接');
  let url: URL;
  try { url = new URL(trimmed); } catch { throw new Error('链接格式不正确'); }
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('仅支持 http/https 对话链接');
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) if (/^(utm_|ref$|source$)/i.test(key)) url.searchParams.delete(key);
  return url.toString();
}

function normalizeMaybe(raw?: string): string | undefined {
  if (!raw) return undefined;
  try { return normalizeUrl(raw); } catch { return undefined; }
}

function shortId(id: string): string {
  return id.length > 12 ? `${id.slice(0, 6)}…${id.slice(-4)}` : id;
}
