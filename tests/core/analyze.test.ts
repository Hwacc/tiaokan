import { describe, expect, it } from 'vitest';
import { buildUserPrompt, SYSTEM_PROMPT } from '../../src/llm/prompts';
import { analyze, type LlmCall } from '../../src/core/index';
import { chunk } from '../../src/core/chunk';
import { sha256Hex } from '../../src/core/hash';
import { normalizeText } from '../../src/core/normalize';
import { CLASS_ORDER } from '../../src/core/taxonomy';
import type { RawDoc } from '../../src/core/types';

const text = [
  '第一条 我们可能将您的个人信息共享给第三方合作伙伴。',
  '第二条 平台可随时修改本协议且您继续使用即视为同意。',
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
    const pieces = chunk(normalized);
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

    expect(users).toEqual(pieces.map((piece) => buildUserPrompt(piece.text)));
    expect(result.docHash).toBe(await sha256Hex(normalized));
    expect(result).toMatchObject({
      schemaVersion: 1,
      taxonomyVersion: 'v1',
      promptVersion: 'v1',
      model: 'stub-model',
      headline: '数据共享给第三方',
      usage: { promptTokens: 17, completionTokens: 6 },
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

  it('continues after a partial chunk failure and keeps that chunk out of usage', async () => {
    const { llm } = routedLlm(async () => {
      throw new Error('chunk down');
    });
    const result = await analyze(doc, { llm, model: 'partial' });
    expect(result.model).toBe('partial');
    expect(result.findings.filter((finding) => finding.verdict === 'present')).toHaveLength(1);
    expect(result.usage).toEqual({ promptTokens: 10, completionTokens: 4 });
    expect(result).not.toHaveProperty('failedChunks');
  });

  it('omits usage when a successful chunk does not report it', async () => {
    const { llm } = routedLlm(async () => ({ json: { findings: [] } }));
    const result = await analyze(doc, { llm });
    expect(result.findings).toHaveLength(10);
    expect(result.usage).toBeUndefined();
  });

  it('runs at most three chunk calls at once', async () => {
    const lines = ['一', '二', '三', '四'].map(
      (n, index) => `第${n}条 这是第${index + 1}块的正文，用来占住一个请求。`,
    );
    const body = lines.join('\n');
    expect(chunk(normalizeText(body))).toHaveLength(4);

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
});
