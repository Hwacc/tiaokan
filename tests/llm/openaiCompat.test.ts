import { describe, expect, it } from 'vitest';
import { CLASS_ORDER, TAXONOMY } from '../../src/core/taxonomy';
import { createLlmCall, validateFindingsPayload, type LlmConfig } from '../../src/llm/openaiCompat';
import { buildUserPrompt, SYSTEM_PROMPT } from '../../src/llm/prompts';

const cfg: LlmConfig = {
  baseUrl: 'https://example.test/v1/',
  apiKey: 'sk-test',
  model: 'demo-model',
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function installFetch(handler: (call: number) => Response): {
  fetchImpl: typeof fetch;
  calls: { url: string; init: RequestInit | undefined }[];
} {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    return handler(calls.length);
  };
  return { fetchImpl, calls };
}

function bodyOf(init: RequestInit | undefined): Record<string, unknown> {
  return JSON.parse(String(init?.body)) as Record<string, unknown>;
}

describe('prompts', () => {
  it('lists each class once from TAXONOMY and wraps the chunk', () => {
    expect(SYSTEM_PROMPT.startsWith('你是协议条款审查助手')).toBe(true);
    expect(SYSTEM_PROMPT).toContain(
      '{"findings":[{"class":"<key>","verdict":"present"|"not_mentioned","lamp":"red"|"amber"|"green","severity":1|2|3,"quote":"…","explain":"…"}]}',
    );
    expect(SYSTEM_PROMPT).toContain('逐字');
    expect(SYSTEM_PROMPT).toContain('不加省略号');
    expect(SYSTEM_PROMPT).toContain('不加引号');
    expect(SYSTEM_PROMPT).toContain('not_mentioned 时不要 quote');
    expect(SYSTEM_PROMPT).toContain('explain ≤ 40 字');
    expect(SYSTEM_PROMPT).toContain('其余可省略');
    for (const key of CLASS_ORDER) {
      expect(SYSTEM_PROMPT.match(new RegExp(key, 'g'))).toHaveLength(1);
      expect(SYSTEM_PROMPT).toContain(TAXONOMY[key].zh);
      expect(SYSTEM_PROMPT).toContain(TAXONOMY[key].hint);
    }
    expect(buildUserPrompt('第一条 共享给第三方。')).toBe(
      '<协议片段>\n第一条 共享给第三方。\n</协议片段>',
    );
  });
});

describe('createLlmCall', () => {
  it('POSTs chat completions with bearer auth and json_object format', async () => {
    const { fetchImpl, calls } = installFetch(() =>
      jsonResponse(200, {
        choices: [{ message: { content: '{"findings":[]}' } }],
        usage: { prompt_tokens: 12, completion_tokens: 3 },
      }),
    );

    const result = await createLlmCall(cfg, fetchImpl)({ system: 'sys', user: 'user-text' });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://example.test/v1/chat/completions');
    expect(calls[0].init?.method).toBe('POST');
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer sk-test');
    expect(headers['Content-Type']).toBe('application/json');
    expect(bodyOf(calls[0].init)).toEqual({
      model: 'demo-model',
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'user-text' },
      ],
    });
    expect(result.json).toEqual({ findings: [] });
    expect(result.usage).toEqual({ promptTokens: 12, completionTokens: 3 });
  });

  it('retries once without response_format when a 400 mentions it', async () => {
    const { fetchImpl, calls } = installFetch((call) => {
      if (call === 1) return jsonResponse(400, { error: { message: 'response_format is unsupported' } });
      return jsonResponse(200, {
        choices: [{ message: { content: '{"ok":true}' } }],
      });
    });

    const result = await createLlmCall(cfg, fetchImpl)({ system: 'sys', user: 'user-text' });

    expect(calls).toHaveLength(2);
    expect(bodyOf(calls[0].init).response_format).toEqual({ type: 'json_object' });
    expect(bodyOf(calls[1].init).response_format).toBeUndefined();
    expect(calls[0].url).toBe(calls[1].url);
    expect(result.json).toEqual({ ok: true });
    expect(result.usage).toBeUndefined();
  });

  it('parses a ```json fenced content payload', async () => {
    const payload = { findings: [{ class: 'data_sharing', verdict: 'present', quote: '共享' }] };
    const { fetchImpl } = installFetch(() =>
      jsonResponse(200, {
        choices: [{ message: { content: '```json\n' + JSON.stringify(payload) + '\n```' } }],
        usage: { prompt_tokens: 4, completion_tokens: 8 },
      }),
    );

    const result = await createLlmCall(cfg, fetchImpl)({ system: 'sys', user: 'user-text' });

    expect(result.json).toEqual(payload);
    expect(result.usage).toEqual({ promptTokens: 4, completionTokens: 8 });
  });

  it('throws on non-2xx and includes status plus a body summary', async () => {
    const { fetchImpl, calls } = installFetch(() => jsonResponse(503, { error: 'upstream down' }));

    await expect(createLlmCall(cfg, fetchImpl)({ system: 'sys', user: 'user-text' })).rejects.toThrow(
      /status 503:.*upstream down/,
    );
    expect(calls).toHaveLength(1);
  });

  it('does not retry a 400 that does not mention response_format or unsupported', async () => {
    const { fetchImpl, calls } = installFetch(() => jsonResponse(400, { error: 'bad request' }));

    await expect(createLlmCall(cfg, fetchImpl)({ system: 'sys', user: 'user-text' })).rejects.toThrow(
      /status 400:.*bad request/,
    );
    expect(calls).toHaveLength(1);
  });
});

describe('validateFindingsPayload', () => {
  it('drops unknown classes, backfills severity, and keeps not_mentioned without quote', () => {
    const explain = '为'.repeat(41);
    const findings = validateFindingsPayload({
      findings: [
        { class: 'nope', verdict: 'present', quote: '共享' },
        { class: 'data_sharing', verdict: 'maybe', quote: '共享' },
        { class: 'ai_training', verdict: 'present', quote: '用于训练', explain },
        { class: 'data_sharing', verdict: 'present', severity: 9, lamp: 'green', quote: '共享给第三方' },
        { class: 'account_termination', verdict: 'present', severity: 1, quote: 12 },
        { class: 'cross_border', verdict: 'not_mentioned' },
        { class: 'content_license', verdict: 'present' },
      ],
    });

    expect(findings).toEqual([
      {
        class: 'ai_training',
        verdict: 'present',
        lamp: 'amber',
        severity: 2,
        quote: '用于训练',
        explain: '为'.repeat(40),
        docId: '',
      },
      {
        class: 'data_sharing',
        verdict: 'present',
        lamp: 'red',
        severity: 3,
        quote: '共享给第三方',
        docId: '',
      },
      {
        class: 'cross_border',
        verdict: 'not_mentioned',
        docId: '',
      },
    ]);
  });
});
