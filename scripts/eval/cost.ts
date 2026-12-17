import { sumKnown } from './score';

/** USD per 1M tokens. */
export interface Price {
  hit: number;
  miss: number;
  output: number;
  offPeakFactor: number;
}

export interface CallRecord {
  at: Date;
  /** 0 表示网络层失败，没有收到响应。 */
  status: number;
  ok: boolean;
  /** 从发出请求到收到响应头的毫秒数。 */
  ms: number;
  /** 未成功响应的正文前 200 字符（网络错误时为错误信息）；只来自响应，不含请求头。 */
  bodySnippet?: string;
  /** 原始 usage 对象；响应不是 JSON 或没有 usage 时为 null。 */
  usage: unknown;
}

export interface CallCost {
  hit: number | null;
  miss: number | null;
  output: number | null;
  reasoning: number | null;
  usd: number | null;
  peak: boolean;
  cacheInfo: boolean;
}

export interface DocCost {
  http: { calls: number; ok: number; failed: number };
  tokens: { hit: number | null; miss: number | null; output: number | null; reasoning: number | null };
  costUsd: number | null;
  peakCalls: number;
  cacheInfo: boolean;
}

export const PRICES: Record<string, Price> = {
  'deepseek-flash': { hit: 0.006, miss: 0.3, output: 1.2, offPeakFactor: 0.5 },
};

/** 高峰时段：UTC 周一至周五的 01:00–04:00 与 06:00–10:00。中国法定节假日按非高峰计价，这里无法识别。 */
export function isPeak(date: Date): boolean {
  const day = date.getUTCDay();
  if (day === 0 || day === 6) return false;
  const hour = date.getUTCHours();
  return (hour >= 1 && hour < 4) || (hour >= 6 && hour < 10);
}

/** 环境变量覆盖优先；模型不在价目表里且没有覆盖时返回 null，不能当作免费。 */
export function resolvePrice(model: string, override: string | undefined): Price | null {
  if (override !== undefined && override.trim() !== '') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(override);
    } catch {
      throw new Error('CLAUSEEYE_PRICE 不是合法 JSON');
    }
    const record = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as Record<string, unknown>;
    const { hit, miss, output } = record;
    const factor = record.offPeakFactor ?? 1;
    if (![hit, miss, output, factor].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)) {
      throw new Error('CLAUSEEYE_PRICE 需要形如 {"hit":..,"miss":..,"output":..,"offPeakFactor":..}，均为非负数');
    }
    return { hit, miss, output, offPeakFactor: factor } as Price;
  }
  return Object.hasOwn(PRICES, model) ? PRICES[model] : null;
}

export function callCost(usage: unknown, at: Date, price: Price | null): CallCost {
  const peak = isPeak(at);
  const u = asRecord(usage);
  const prompt = u?.prompt_tokens;
  const completion = u?.completion_tokens;
  if (typeof prompt !== 'number' || typeof completion !== 'number') {
    return { hit: null, miss: null, output: null, reasoning: null, usd: null, peak, cacheInfo: false };
  }

  const cachedDetail = asRecord(u?.prompt_tokens_details)?.cached_tokens;
  let hit = 0;
  let miss = prompt;
  let cacheInfo = false;
  if (typeof u?.prompt_cache_hit_tokens === 'number') {
    hit = u.prompt_cache_hit_tokens;
    miss = typeof u.prompt_cache_miss_tokens === 'number' ? u.prompt_cache_miss_tokens : Math.max(0, prompt - hit);
    cacheInfo = true;
  } else if (typeof cachedDetail === 'number') {
    hit = cachedDetail;
    miss = Math.max(0, prompt - hit);
    cacheInfo = true;
  }

  const reasoningRaw = asRecord(u?.completion_tokens_details)?.reasoning_tokens;
  const reasoning = typeof reasoningRaw === 'number' ? reasoningRaw : 0;
  // 推理 token 已含在 completion_tokens 内，按输出价计一次，不再叠加。
  const output = completion;

  let usd: number | null = null;
  if (price) {
    const base = (hit * price.hit + miss * price.miss + output * price.output) / 1_000_000;
    usd = peak ? base : base * price.offPeakFactor;
  }
  return { hit, miss, output, reasoning, usd, peak, cacheInfo };
}

/** 未成功的响应（400 回退、429、网络错误）不计费；成功响应缺 usage 则整份成本未知。 */
export function docCost(records: ReadonlyArray<CallRecord>, price: Price | null): DocCost {
  const billed = records.filter((record) => record.ok).map((record) => callCost(record.usage, record.at, price));
  return {
    http: { calls: records.length, ok: billed.length, failed: records.length - billed.length },
    tokens: {
      hit: sumKnown(billed.map((c) => c.hit)),
      miss: sumKnown(billed.map((c) => c.miss)),
      output: sumKnown(billed.map((c) => c.output)),
      reasoning: sumKnown(billed.map((c) => c.reasoning)),
    },
    costUsd: price ? sumKnown(billed.map((c) => c.usd)) : null,
    peakCalls: billed.filter((c) => c.peak).length,
    cacheInfo: billed.length > 0 && billed.every((c) => c.cacheInfo),
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}
