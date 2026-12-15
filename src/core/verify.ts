import { normalizeText } from './normalize';
import type { Finding } from './types';

const EDGE_QUOTES = /^["'“”‘’]+|["'“”‘’]+$/g;
const ELLIPSIS = /…|\.{3,}/;

/** normalizeText，再去掉首尾引号。整篇文本由调用方预先 normalize。 */
export function normalizeQuote(q: string): string {
  return normalizeText(q).replace(EDGE_QUOTES, '').trim();
}

/**
 * present 的 quote 必须在 normalized 里按原文命中。
 * 含 … 或连续 ≥3 个点时按省略号切段，每段 ≥4 且按顺序出现。
 */
export function verifyFinding<T extends Finding>(f: T, normalized: string): T | null {
  if (f.verdict !== 'present') return f;
  if (!f.quote) return null;

  const raw = normalizeQuote(f.quote);
  if (ELLIPSIS.test(raw)) {
    const parts = raw.split(ELLIPSIS).map(s => s.trim()).filter(s => s.length > 0);
    if (parts.length === 0) return null;

    let cursor = 0;
    let start = -1;
    let end = -1;
    for (const part of parts) {
      if (part.length < 4) return null;
      const i = normalized.indexOf(part, cursor);
      if (i < 0) return null;
      if (start < 0) start = i;
      end = i + part.length;
      cursor = end;
    }
    return { ...f, quote: raw, span: { start, end } };
  }

  if (raw.length < 8) return null;
  const i = normalized.indexOf(raw);
  if (i < 0) return null;
  return { ...f, quote: raw, span: { start: i, end: i + raw.length } };
}
