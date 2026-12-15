import { describe, expect, it } from 'vitest';
import { normalizeText } from '../../src/core/normalize';
import type { Finding } from '../../src/core/types';
import { verifyFinding } from '../../src/core/verify';

const normalized = normalizeText(
  '平台可将您的个人信息 共享给第三方\n\n合作伙伴，并用于广告投放与效果衡量。未经同意不会出售数据。',
);

function present(quote?: string): Finding {
  return {
    class: 'data_sharing',
    verdict: 'present',
    lamp: 'red',
    severity: 3,
    quote,
    docId: 'doc-1',
  };
}

describe('verifyFinding', () => {
  it('attaches a span when the quote is a substring', () => {
    const quote = '个人信息 共享给第三方';
    const f = present(quote);
    const start = normalized.indexOf(quote);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(verifyFinding(f, normalized)).toEqual({
      ...f,
      quote,
      span: { start, end: start + quote.length },
    });
  });

  it('still hits when the quote has extra spaces, newlines, or wrapping quotes', () => {
    const quote = '“个人信息   共享给第三方\n\n\n合作伙伴”';
    const raw = '个人信息 共享给第三方\n\n合作伙伴';
    const f = present(quote);
    const start = normalized.indexOf(raw);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(normalized.includes(quote)).toBe(false);
    expect(verifyFinding(f, normalized)).toEqual({
      ...f,
      quote: raw,
      span: { start, end: start + raw.length },
    });
  });

  it('drops a rewritten quote', () => {
    const f = present('我们可能把用户数据交给外部公司处理');
    expect(normalized.includes(f.quote!)).toBe(false);
    expect(verifyFinding(f, normalized)).toBeNull();
  });

  it('returns a not_mentioned finding unchanged', () => {
    const f: Finding = {
      class: 'ai_training',
      verdict: 'not_mentioned',
      docId: 'doc-1',
      quote: '这段原文里并不存在的改写',
    };
    expect(verifyFinding(f, normalized)).toBe(f);
  });

  it('accepts an ellipsis quote only when every segment hits in order', () => {
    const quote = '个人信息 共享给第三方…用于广告投放';
    const raw = '个人信息 共享给第三方...用于广告投放';
    const f = present(quote);
    const start = normalized.indexOf('个人信息 共享给第三方');
    const end = normalized.indexOf('用于广告投放') + '用于广告投放'.length;
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start + '个人信息 共享给第三方'.length);
    expect(verifyFinding(f, normalized)).toEqual({
      ...f,
      quote: raw,
      span: { start, end },
    });

    const rewritten = present('个人信息 共享给第三方…用于模型训练');
    expect(verifyFinding(rewritten, normalized)).toBeNull();
  });

  it('drops a quote shorter than 8 characters', () => {
    const quote = '共享给第三方';
    expect(quote).toHaveLength(6);
    expect(normalized.includes(quote)).toBe(true);
    expect(verifyFinding(present(quote), normalized)).toBeNull();
  });
});
