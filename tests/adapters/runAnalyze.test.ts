import { describe, expect, it, vi } from 'vitest';
import { htmlToText } from '../../src/adapters/htmlToText';
import { analyzeLinks, analyzeText, buildContexts } from '../../src/adapters/runAnalyze';
import { sha256Hex } from '../../src/core/hash';
import type { LlmCall } from '../../src/core/index';
import { normalizeText } from '../../src/core/normalize';
import type { Finding, Result } from '../../src/core/types';

const SHORT_URL = 'https://short.test/terms';
const LONG_URL = 'https://long.test/terms';
const LONG_TEXT = '甲'.repeat(3000);
const SHORT_TEXT = '乙'.repeat(800);
const QUOTE = '我们可能将您的个人信息共享给第三方合作伙伴';

function page(title: string, body: string, status = 200): Response {
  return new Response(`<title>${title}</title><p>${body}</p>`, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function silentLlm(): LlmCall {
  return async () => ({ json: { findings: [] } });
}

describe('analyzeLinks', () => {
  it('picks the longest document and returns ten findings', async () => {
    const seen: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = urlOf(input);
      seen.push(url);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 20));
      inFlight -= 1;
      if (url === LONG_URL) return page('长协议', LONG_TEXT);
      if (url === SHORT_URL) return page('短协议', SHORT_TEXT);
      return page('多余', '丙'.repeat(4000));
    };

    const prompts: string[] = [];
    const llm: LlmCall = async ({ user }) => {
      prompts.push(user);
      return { json: { findings: [] } };
    };

    const outcome = await analyzeLinks([SHORT_URL, LONG_URL], { llm, fetchImpl, model: 'stub' });

    const longDoc = htmlToText(`<title>长协议</title><p>${LONG_TEXT}</p>`);
    expect(maxInFlight).toBe(2);
    expect(seen).toEqual([SHORT_URL, LONG_URL]);
    expect(outcome).toMatchObject({
      ok: true,
      docUrl: LONG_URL,
      docTitle: '长协议',
      linkCount: 2,
      text: longDoc.text,
    });
    if (!outcome.ok) return;
    expect(longDoc.text.length).toBeGreaterThan(SHORT_TEXT.length);
    expect(outcome.result.findings).toHaveLength(10);
    expect(outcome.result.model).toBe('stub');
    expect(outcome.result.docHash).toBe(await sha256Hex(normalizeText(longDoc.text)));
    expect(prompts.join('\n')).toContain('甲');
    expect(prompts.join('\n')).not.toContain('乙');
  });

  it('fetches at most three links', async () => {
    const seen: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      seen.push(urlOf(input));
      return page('协议', '甲'.repeat(300));
    };
    const links = ['https://a.test/1', 'https://a.test/2', 'https://a.test/3', 'https://a.test/4'];
    const outcome = await analyzeLinks(links, { llm: silentLlm(), fetchImpl });
    expect(seen).toEqual(links.slice(0, 3));
    expect(outcome).toMatchObject({ ok: true, linkCount: 3, docUrl: links[0] });
  });

  it('returns no-docs when every fetch fails', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      return page('缺失', '没有', 404);
    };
    const llm: LlmCall = async () => {
      throw new Error('should not run');
    };
    await expect(
      analyzeLinks([SHORT_URL, LONG_URL], { llm, fetchImpl }),
    ).resolves.toEqual({ ok: false, error: 'no-docs' });
    expect(calls).toBe(2);
  });

  it('falls back to renderImpl when plain fetch only returns a JS shell (too short)', async () => {
    const shell = () => page('百度隐私保护平台', '', 200);
    const fetchImpl: typeof fetch = async () => shell();
    const renderedUrl = 'https://privacy.baidu.com/policy/PrivacyPolicy';
    const renderImpl = async (url: string) =>
      url === renderedUrl
        ? { ok: true as const, text: '甲'.repeat(1200), title: '百度隐私政策' }
        : { ok: false as const, reason: 'too-short' };
    const outcome = await analyzeLinks([renderedUrl], { llm: silentLlm(), fetchImpl, renderImpl });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.docTitle).toBe('百度隐私政策');
  });

  it('returns no-docs when both fetch and render fail', async () => {
    const fetchImpl: typeof fetch = async () => page('百度隐私保护平台', '', 200);
    const renderImpl = async () => ({ ok: false as const, reason: 'too-short' });
    const outcome = await analyzeLinks([SHORT_URL], { llm: silentLlm(), fetchImpl, renderImpl });
    expect(outcome).toEqual({ ok: false, error: 'no-docs' });
  });

  it('reports safe per-link failure reasons in diagnostics', async () => {
    const fetchImpl: typeof fetch = async (input) => {
      if (urlOf(input) === SHORT_URL) return page('Missing', '', 404);
      throw new Error('Network failed for a private URL');
    };
    const renderImpl = async () => ({ ok: false, reason: 'too-short' });
    await expect(analyzeLinks([SHORT_URL, LONG_URL], {
      llm: silentLlm(), fetchImpl, renderImpl, diagnose: true,
    })).resolves.toEqual({
      ok: false,
      error: 'no-docs',
      attempts: [
        { fetch: 'http-404', render: 'too-short' },
        { fetch: 'network', render: 'too-short' },
      ],
    });
  });

  it('maps a total analyze failure to no-llm', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const fetchImpl: typeof fetch = async () => page('协议', '甲'.repeat(250));
      const llm: LlmCall = async () => {
        throw new Error('upstream down');
      };
      await expect(analyzeLinks(['https://a.test/terms'], { llm, fetchImpl })).resolves.toEqual({
        ok: false,
        error: 'no-llm',
      });
      const warned = warn.mock.calls.some((args) =>
        args.some((item) => item instanceof Error && item.message.includes('all chunks failed')),
      );
      expect(warned).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('analyzeText', () => {
  it('returns the analyzed paste', async () => {
    const text = `${QUOTE}。`;
    const llm: LlmCall = async () => ({
      json: {
        findings: [{ class: 'data_sharing', verdict: 'present', quote: QUOTE, explain: '交给第三方' }],
      },
    });
    const outcome = await analyzeText(text, 'https://example.test/paste', '粘贴', { llm, model: 'stub' });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.docUrl).toBe('https://example.test/paste');
    expect(outcome.docTitle).toBe('粘贴');
    expect(outcome.result.findings).toHaveLength(10);
    expect(outcome.result.findings.find((finding) => finding.class === 'data_sharing')).toMatchObject({
      verdict: 'present',
      quote: QUOTE,
    });
  });
});

describe('buildContexts', () => {
  it('keeps 200 characters around a span and falls back to the quote', () => {
    const prefix = '前'.repeat(250);
    const suffix = '后'.repeat(250);
    const docText = `${prefix}${QUOTE}${suffix}`;
    const normalized = normalizeText(docText);
    const start = normalized.indexOf(QUOTE);
    const present: Finding = {
      class: 'data_sharing',
      verdict: 'present',
      lamp: 'red',
      severity: 3,
      quote: QUOTE,
      span: { start, end: start + QUOTE.length },
      docId: 'doc',
    };
    const quotedOnly: Finding = {
      class: 'ai_training',
      verdict: 'present',
      lamp: 'amber',
      severity: 2,
      quote: '仅引用这八个字',
      docId: 'doc',
    };
    const absent: Finding = { class: 'content_license', verdict: 'not_mentioned', docId: 'doc' };
    const result = {
      schemaVersion: 1,
      docHash: 'hash',
      taxonomyVersion: 'v1',
      promptVersion: 'v1',
      model: 'stub',
      headline: '数据共享给第三方',
      findings: [present, quotedOnly, absent],
      createdAt: '2026-12-15T00:00:00.000Z',
    } satisfies Result;

    const contexts = buildContexts(result, docText);

    expect(contexts.data_sharing).toBe(normalized.slice(start - 200, start + QUOTE.length + 200));
    expect(contexts.data_sharing.startsWith('前'.repeat(200))).toBe(true);
    expect(contexts.data_sharing.endsWith('后'.repeat(200))).toBe(true);
    expect(contexts.ai_training).toBe('仅引用这八个字');
    expect(contexts).not.toHaveProperty('content_license');
  });
});
