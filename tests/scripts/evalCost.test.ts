import { describe, expect, it } from 'vitest';
import { PRICES, callCost, docCost, isPeak, resolvePrice } from '../../scripts/eval/cost';

const FLASH = PRICES['deepseek-flash'];
const OFF_PEAK = new Date('2026-12-14T00:59:00Z');
const PEAK = new Date('2026-12-14T07:00:00Z');

describe('isPeak', () => {
  it('follows the UTC weekday windows 01-04 and 06-10', () => {
    const at = (iso: string) => isPeak(new Date(iso));
    expect(at('2026-12-14T00:59:00Z')).toBe(false); // Monday
    expect(at('2026-12-14T01:00:00Z')).toBe(true);
    expect(at('2026-12-14T03:59:00Z')).toBe(true);
    expect(at('2026-12-14T04:00:00Z')).toBe(false);
    expect(at('2026-12-14T06:00:00Z')).toBe(true);
    expect(at('2026-12-14T09:59:00Z')).toBe(true);
    expect(at('2026-12-14T10:00:00Z')).toBe(false);
    expect(at('2026-12-19T07:00:00Z')).toBe(false); // Saturday
    expect(at('2026-12-20T07:00:00Z')).toBe(false); // Sunday
  });
});

describe('callCost', () => {
  const deepseek = {
    prompt_tokens: 1_000_000,
    completion_tokens: 1_000_000,
    prompt_cache_hit_tokens: 400_000,
    prompt_cache_miss_tokens: 600_000,
    completion_tokens_details: { reasoning_tokens: 700_000 },
  };

  it('prices DeepSeek usage without double counting reasoning, and halves off-peak', () => {
    const peak = callCost(deepseek, PEAK, FLASH);
    expect(peak).toMatchObject({ hit: 400_000, miss: 600_000, output: 1_000_000, reasoning: 700_000, peak: true, cacheInfo: true });
    expect(peak.usd).toBeCloseTo(0.4 * 0.006 + 0.6 * 0.3 + 1.2, 10);
    expect(callCost(deepseek, OFF_PEAK, FLASH).usd).toBeCloseTo(peak.usd! / 2, 10);
  });

  it('falls back to OpenAI cached_tokens and derives miss from the prompt', () => {
    const cost = callCost({ prompt_tokens: 1000, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 250 } }, PEAK, FLASH);
    expect(cost).toMatchObject({ hit: 250, miss: 750, output: 10, reasoning: 0, cacheInfo: true });
  });

  it('treats the whole prompt as a miss and flags missing cache info', () => {
    const cost = callCost({ prompt_tokens: 1000, completion_tokens: 10 }, PEAK, FLASH);
    expect(cost).toMatchObject({ hit: 0, miss: 1000, cacheInfo: false });
    expect(cost.usd).toBeCloseTo((1000 * 0.3 + 10 * 1.2) / 1_000_000, 12);
  });

  it('returns unknown cost for missing usage or an unpriced model, never zero', () => {
    expect(callCost(null, PEAK, FLASH).usd).toBeNull();
    expect(callCost({ prompt_tokens: 5 }, PEAK, FLASH).usd).toBeNull();
    expect(callCost(deepseek, PEAK, null).usd).toBeNull();
  });
});

describe('resolvePrice', () => {
  it('uses the table, lets the env override win, and returns null for unknown models', () => {
    expect(resolvePrice('deepseek-flash', undefined)).toEqual(FLASH);
    expect(resolvePrice('other-model', undefined)).toBeNull();
    expect(resolvePrice('other-model', '{"hit":1,"miss":2,"output":3,"offPeakFactor":0.5}')).toEqual({ hit: 1, miss: 2, output: 3, offPeakFactor: 0.5 });
    expect(() => resolvePrice('x', '{"hit":1}')).toThrow('CLAUSEEYE_PRICE');
  });
});

describe('docCost', () => {
  const usage = { prompt_tokens: 100, completion_tokens: 10, prompt_cache_hit_tokens: 0, prompt_cache_miss_tokens: 100 };

  it('skips unsuccessful responses but counts them, and goes unknown when a success lacks usage', () => {
    const failed = { at: PEAK, status: 400, ok: false, ms: 120, usage: null };
    const good = { at: PEAK, status: 200, ok: true, ms: 800, usage };
    const summary = docCost([failed, good], FLASH);
    expect(summary.http).toEqual({ calls: 2, ok: 1, failed: 1 });
    expect(summary.costUsd).toBeGreaterThan(0);
    expect(summary.peakCalls).toBe(1);
    expect(docCost([good, { ...good, usage: null }], FLASH).costUsd).toBeNull();
    expect(docCost([good], null).costUsd).toBeNull();
  });
});
