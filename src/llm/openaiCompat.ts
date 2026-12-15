import { TAXONOMY } from '../core/taxonomy';
import type { ClauseClass, Finding, Lamp } from '../core/types';

export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface LlmCallArgs {
  system: string;
  user: string;
}

export interface LlmCallResult {
  json: unknown;
  usage?: { promptTokens: number; completionTokens: number };
}

interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

interface ChatBody {
  model: string;
  temperature: 0;
  messages: ChatMessage[];
  response_format?: { type: 'json_object' };
}

interface ChatResponse {
  choices?: Array<{ message?: { content?: unknown } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
}

export function createLlmCall(
  cfg: LlmConfig,
  fetchImpl: typeof fetch = fetch,
): (args: LlmCallArgs) => Promise<LlmCallResult> {
  const url = `${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`;

  const post = (body: ChatBody) =>
    fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

  return async (args) => {
    const messages: ChatMessage[] = [
      { role: 'system', content: args.system },
      { role: 'user', content: args.user },
    ];
    const common: ChatBody = { model: cfg.model, temperature: 0, messages };

    let response = await post({ ...common, response_format: { type: 'json_object' } });
    if (response.status === 400) {
      const body = await response.text();
      if (mentionsUnsupportedFormat(body)) {
        response = await post(common);
      } else {
        throw httpError(response.status, body);
      }
    }
    if (!response.ok) throw httpError(response.status, await response.text());

    const data = (await response.json()) as ChatResponse;
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== 'string') {
      throw new Error('status 200: missing choices[0].message.content');
    }

    const result: LlmCallResult = { json: JSON.parse(stripFence(content)) };
    if (data.usage && typeof data.usage === 'object') {
      result.usage = {
        promptTokens: typeof data.usage.prompt_tokens === 'number' ? data.usage.prompt_tokens : 0,
        completionTokens: typeof data.usage.completion_tokens === 'number' ? data.usage.completion_tokens : 0,
      };
    }
    return result;
  };
}

/** 宽容校验模型 JSON。非法条目丢弃；present 缺合法 severity 时用分类默认值。 */
export function validateFindingsPayload(json: unknown): Finding[] {
  if (!isRecord(json) || !Array.isArray(json.findings)) return [];

  const out: Finding[] = [];
  for (const item of json.findings) {
    const finding = parseFinding(item);
    if (finding) out.push(finding);
  }
  return out;
}

function parseFinding(item: unknown): Finding | null {
  if (!isRecord(item)) return null;
  if (!isClauseClass(item.class)) return null;
  if (item.verdict !== 'present' && item.verdict !== 'not_mentioned') return null;
  if ('quote' in item && item.quote !== undefined && typeof item.quote !== 'string') return null;

  const explain = clipExplain(item.explain);
  if (item.verdict === 'not_mentioned') {
    const finding: Finding = {
      class: item.class,
      verdict: 'not_mentioned',
      ...(typeof item.quote === 'string' ? { quote: item.quote } : {}),
      ...(explain !== undefined ? { explain } : {}),
      docId: '',
    };
    return finding;
  }

  if (typeof item.quote !== 'string') return null;
  const severity = isSeverity(item.severity) ? item.severity : TAXONOMY[item.class].severity;
  const finding: Finding = {
    class: item.class,
    verdict: 'present',
    lamp: lampOf(severity),
    severity,
    quote: item.quote,
    ...(explain !== undefined ? { explain } : {}),
    docId: '',
  };
  return finding;
}

function mentionsUnsupportedFormat(body: string): boolean {
  const lower = body.toLowerCase();
  return lower.includes('response_format') || lower.includes('unsupported');
}

function stripFence(content: string): string {
  const text = content.trim();
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)```$/i);
  return (fenced ? fenced[1] : text).trim();
}

function httpError(status: number, body: string): Error {
  const summary = body.trim().replace(/\s+/g, ' ').slice(0, 240);
  return new Error(`status ${status}: ${summary}`);
}

function clipExplain(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return Array.from(value).slice(0, 40).join('');
}

function lampOf(severity: 1 | 2 | 3): Lamp {
  if (severity === 3) return 'red';
  if (severity === 2) return 'amber';
  return 'green';
}

function isSeverity(value: unknown): value is 1 | 2 | 3 {
  return value === 1 || value === 2 || value === 3;
}

function isClauseClass(value: unknown): value is ClauseClass {
  return typeof value === 'string' && Object.hasOwn(TAXONOMY, value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
