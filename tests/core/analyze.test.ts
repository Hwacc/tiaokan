import { describe, expect, it } from 'vitest';
import { buildUserPrompt, SYSTEM_PROMPT } from '../../src/llm/prompts';
import { analyze, type LlmCall } from '../../src/core/index';
import { batchChunks } from '../../src/core/chunk';
import { LlmResponseError } from '../../src/llm/openaiCompat';
import { sha256Hex } from '../../src/core/hash';
import { normalizeText } from '../../src/core/normalize';
import { CLASS_ORDER } from '../../src/core/taxonomy';
import type { RawDoc } from '../../src/core/types';

const text = [
  '第一条 我们可能将您的个人信息共享给第三方合作伙伴。' + '第一部分补充说明。'.repeat(160),
  '第二条 平台可随时修改本协议且您继续使用即视为同意。' + '第二部分补充说明。'.repeat(160),
].join('\n');

const realQuote = '我们可能将您的个人信息共享给第三方合作伙伴';
const rewrittenQuote = '本公司有权不经通知单方变更全部条款内容';

const doc: RawDoc = {
  url: 'https://example.test/terms',
  title: '用户协议',
  text,
  source: 'paste',
};

function routedLlm(
  onSecond: () => Promise<{ json: unknown; usage?: { promptTokens: number; completionTokens: number } }>,
): { llm: LlmCall; users: string[] } {
  const users: string[] = [];
  const llm: LlmCall = async ({ system, user }) => {
    expect(system).toBe(SYSTEM_PROMPT);
    users.push(user);
    if (user.includes('共享给第三方')) {
      return {
        json: {
          findings: [{
            class: 'data_sharing',
            verdict: 'present',
            quote: realQuote,
            explain: '把个人信息交给第三方',
          }],
        },
        usage: { promptTokens: 10, completionTokens: 4 },
      };
    }
    return onSecond();
  };
  return { llm, users };
}

describe('analyze', () => {
  it('keeps a verbatim quote, drops a rewritten one, and sums usage', async () => {
    const normalized = normalizeText(text);
    const pieces = batchChunks(normalized);
    expect(pieces).toHaveLength(2);

    const { llm, users } = routedLlm(async () => ({
      json: {
        findings: [{
          class: 'unilateral_change',
          verdict: 'present',
          quote: rewrittenQuote,
          explain: '条款可被单方改写',
        }],
      },
      usage: { promptTokens: 7, completionTokens: 2 },
    }));

    const result = await analyze(doc, { llm, model: 'stub-model' });

    expect(users).toEqual([pieces[0], pieces[1], pieces[1]].map((piece) => buildUserPrompt(piece.text)));
    expect(result.docHash).toBe(await sha256Hex(normalized));
    expect(result).toMatchObject({
      schemaVersion: 1,
      taxonomyVersion: 'v1',
      promptVersion: 'v5',
      model: 'stub-model',
      headline: '扫描不完整',
      coverage: { total: 2, completed: 1, failed: 1 },
      usage: { promptTokens: 24, completionTokens: 8 },
    });
    expect(Math.abs(Date.parse(result.createdAt) - Date.now())).toBeLessThan(5_000);
    expect(result.findings).toHaveLength(10);
    expect(result.findings.map((finding) => finding.class)).toEqual(CLASS_ORDER);
    expect(result.findings.map((finding) => finding.verdict)).toEqual([
      'present',
      ...CLASS_ORDER.slice(1).map(() => 'not_mentioned' as const),
    ]);

    const docId = result.docHash.slice(0, 12);
    const start = normalized.indexOf(realQuote);
    const present = result.findings[0];
    expect(present).toMatchObject({
      class: 'data_sharing',
      verdict: 'present',
      quote: realQuote,
      lamp: 'red',
      severity: 3,
      docId,
      span: { start, end: start + realQuote.length },
    });
    expect(normalized.slice(present.span!.start, present.span!.end)).toBe(realQuote);

    const changed = result.findings.find((finding) => finding.class === 'unilateral_change');
    expect(changed).toEqual({ class: 'unilateral_change', verdict: 'not_mentioned', docId });
    expect(JSON.stringify(result.findings)).not.toContain(rewrittenQuote);
  });

  it('rejects when every chunk fails', async () => {
    const llm: LlmCall = async () => {
      throw new Error('upstream down');
    };
    await expect(analyze(doc, { llm })).rejects.toThrow(
      'all chunks failed: upstream down; upstream down',
    );
  });

  it('continues after a partial batch failure but does not guess the failed attempts’ usage', async () => {
    const { llm } = routedLlm(async () => {
      throw new Error('chunk down');
    });
    const result = await analyze(doc, { llm, model: 'partial' });
    expect(result.model).toBe('partial');
    expect(result.findings.filter((finding) => finding.verdict === 'present')).toHaveLength(1);
    expect(result.usage).toBeUndefined();
    expect(result.coverage).toEqual({ total: 2, completed: 1, failed: 1 });
  });

  it('omits usage when a successful chunk does not report it', async () => {
    const { llm } = routedLlm(async () => ({ json: { findings: [] } }));
    const result = await analyze(doc, { llm });
    expect(result.findings).toHaveLength(10);
    expect(result.usage).toBeUndefined();
  });

  it('keeps the chunk when the first call throws and the retry succeeds', async () => {
    const quote = '平台可随时修改本协议且您继续使用即视为同意';
    const seen: { system: string; user: string }[] = [];
    const llm: LlmCall = async ({ system, user }) => {
      seen.push({ system, user });
      if (user.includes('共享给第三方')) {
        return {
          json: {
            findings: [{
              class: 'data_sharing',
              verdict: 'present',
              quote: realQuote,
              explain: '把个人信息交给第三方',
            }],
          },
          usage: { promptTokens: 10, completionTokens: 4 },
        };
      }
      const attempts = seen.filter((call) => call.user === user).length;
      if (attempts === 1) throw new Error('transient');
      return {
        json: {
          findings: [{
            class: 'unilateral_change',
            verdict: 'present',
            quote,
            explain: '继续使用即视为同意',
          }],
        },
        usage: { promptTokens: 8, completionTokens: 3 },
      };
    };

    const result = await analyze(doc, { llm });
    const retry = seen.filter((call) => call.user.includes('随时修改'));
    expect(retry).toHaveLength(2);
    expect(retry[0]).toEqual(retry[1]);
    expect(retry[0].system).toBe(SYSTEM_PROMPT);

    const changed = result.findings.find((finding) => finding.class === 'unilateral_change');
    expect(changed).toMatchObject({ verdict: 'present', quote });
    expect(result.usage).toBeUndefined();
  });

  it('skips a chunk after both attempts throw', async () => {
    const seen: string[] = [];
    const llm: LlmCall = async ({ user }) => {
      seen.push(user);
      if (user.includes('共享给第三方')) {
        return {
          json: {
            findings: [{
              class: 'data_sharing',
              verdict: 'present',
              quote: realQuote,
              explain: '把个人信息交给第三方',
            }],
          },
          usage: { promptTokens: 10, completionTokens: 4 },
        };
      }
      throw new Error('still down');
    };

    const result = await analyze(doc, { llm });
    const failed = seen.filter((user) => user.includes('随时修改'));
    expect(failed).toHaveLength(2);
    expect(failed[0]).toBe(failed[1]);
    expect(result.findings.filter((finding) => finding.verdict === 'present')).toHaveLength(1);
    expect(result.findings.find((finding) => finding.class === 'unilateral_change')).toMatchObject({
      verdict: 'not_mentioned',
    });
    expect(result.usage).toBeUndefined();
  });

  it('runs at most three chunk calls at once', async () => {
    const lines = ['一', '二', '三', '四'].map(
      (n) => `第${n}条 ` + '这是用来占住一个请求的正文。'.repeat(100),
    );
    const body = lines.join('\n');
    expect(batchChunks(normalizeText(body))).toHaveLength(4);

    let inFlight = 0;
    let maxInFlight = 0;
    const llm: LlmCall = async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 20));
      inFlight -= 1;
      return { json: { findings: [] }, usage: { promptTokens: 1, completionTokens: 1 } };
    };

    const result = await analyze({ ...doc, text: body }, { llm });
    expect(maxInFlight).toBe(3);
    expect(result.usage).toEqual({ promptTokens: 4, completionTokens: 4 });
  });

  it('packs short numbered clauses and counts retries without accepting malformed replies as empty', async () => {
    const short = `第一条 ${realQuote}。\n第二条 适用范围。`;
    const calls: string[] = [];
    const llm: LlmCall = async ({ user }) => {
      calls.push(user);
      if (calls.length === 1) throw new LlmResponseError('incomplete model response', { promptTokens: 8, completionTokens: 3 });
      return { json: { findings: [] }, usage: { promptTokens: 8, completionTokens: 2 } };
    };
    const result = await analyze({ ...doc, text: short }, { llm });
    expect(calls).toEqual([buildUserPrompt(short), buildUserPrompt(short)]);
    expect(result.coverage).toEqual({ total: 1, completed: 1, failed: 0 });
    expect(result.usage).toEqual({ promptTokens: 16, completionTokens: 5 });
    await expect(analyze({ ...doc, text: short }, { llm: async () => ({ json: {} }) })).rejects.toThrow('invalid findings payload');
  });

  it('does not verify a quote from a different batch and publishes verified intermediate findings', async () => {
    const snapshots: Array<{ completed: number; quotes: Array<string | undefined> }> = [];
    const llm: LlmCall = async ({ user }) => ({
      json: { findings: [{ class: user.includes('第二条') ? 'unilateral_change' : 'data_sharing', verdict: 'present', quote: realQuote }] },
    });
    const result = await analyze(doc, {
      llm,
      onProgress: (progress) => snapshots.push({
        completed: progress.completed,
        quotes: progress.findings.map((finding) => finding.quote),
      }),
    });
    expect(snapshots[0]).toEqual({ completed: 0, quotes: [] });
    expect(snapshots).toContainEqual({ completed: 1, quotes: [realQuote] });
    expect(result.coverage).toEqual({ total: 2, completed: 1, failed: 1 });
    expect(result.findings.filter((finding) => finding.verdict === 'present')).toHaveLength(1);
  });
});
