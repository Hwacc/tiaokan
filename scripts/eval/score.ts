import { CLASS_ORDER } from '../../src/core/taxonomy';
import type { ClauseClass } from '../../src/core/types';

export type LabelVerdict = 'present' | 'denied' | 'not_mentioned';

export interface ClassLabel {
  verdict: LabelVerdict;
  evidence?: string[];
  /** 可接受的替代证据（同样要求逐字且唯一）：证据命中只看预测 span 与 evidence ∪ altEvidence 是否重叠。 */
  altEvidence?: string[];
  exception?: boolean;
  note?: string;
}

export interface DocLabels {
  id: string;
  site: string;
  source: string;
  forms: string[];
  reviewed: boolean;
  labels: Record<ClauseClass, ClassLabel>;
}

export interface Span {
  start: number;
  end: number;
}

export interface ResolvedLabel {
  verdict: LabelVerdict;
  exception: boolean;
  spans: Span[];
  altSpans?: Span[];
}

export interface PredFinding {
  class: ClauseClass;
  verdict: 'present' | 'not_mentioned';
  span?: Span;
}

export type Outcome = 'TP' | 'FP' | 'FN' | 'TN';

export interface ClassScore {
  class: ClauseClass;
  label: LabelVerdict;
  pred: 'present' | 'not_mentioned';
  /** denied 标签不进混淆矩阵（当前流水线没有 denied 判定），单独统计误报。 */
  outcome: Outcome | null;
  falseAlarmOnDenied: boolean;
  exception: boolean;
  evidenceHit: boolean | null;
}

export interface Confusion {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  precision: number | null;
  recall: number | null;
}

export interface Aggregate {
  overall: Confusion;
  perClass: Record<ClauseClass, Confusion>;
  denied: { total: number; falseAlarms: number };
  exception: { total: number; correct: number; accuracy: number | null };
  evidence: { truePositives: number; hits: number; rate: number | null };
}

const VERDICTS: readonly LabelVerdict[] = ['present', 'denied', 'not_mentioned'];

export function parseLabels(
  raw: unknown,
  normalized: string,
): { labels: DocLabels; resolved: Record<ClauseClass, ResolvedLabel> } {
  if (typeof raw !== 'object' || raw === null) throw new Error('labels 不是对象');
  const doc = raw as Partial<DocLabels>;
  for (const key of ['id', 'site', 'source'] as const) {
    if (typeof doc[key] !== 'string' || doc[key] === '') throw new Error(`缺少字段 ${key}`);
  }
  if (!Array.isArray(doc.forms) || typeof doc.reviewed !== 'boolean') throw new Error('缺少 forms / reviewed');
  const table = doc.labels as Record<string, ClassLabel> | undefined;
  if (typeof table !== 'object' || table === null) throw new Error('缺少 labels');
  const extra = Object.keys(table).filter((key) => !CLASS_ORDER.includes(key as ClauseClass));
  if (extra.length) throw new Error(`未知类别: ${extra.join(', ')}`);

  const resolved = {} as Record<ClauseClass, ResolvedLabel>;
  for (const cls of CLASS_ORDER) {
    const label = table[cls];
    if (!label) throw new Error(`缺少类别 ${cls}`);
    if (!VERDICTS.includes(label.verdict)) throw new Error(`${cls}: verdict 非法`);
    const evidence = label.evidence ?? [];
    if (label.verdict !== 'not_mentioned' && evidence.length === 0) {
      throw new Error(`${cls}: ${label.verdict} 至少需要 1 条 evidence`);
    }
    const alt = label.altEvidence ?? [];
    if (!Array.isArray(alt) || alt.some((quote) => typeof quote !== 'string')) {
      throw new Error(`${cls}: altEvidence 必须是字符串数组`);
    }
    if (alt.length && label.verdict !== 'present') throw new Error(`${cls}: altEvidence 只用于 present 标签`);
    if (label.exception && evidence.length < 2) {
      throw new Error(`${cls}: exception 需要授权句与例外句两条 evidence`);
    }
    resolved[cls] = {
      verdict: label.verdict,
      exception: label.exception === true,
      spans: evidence.map((quote) => resolveQuote(normalized, quote, cls)),
      altSpans: alt.map((quote) => resolveQuote(normalized, quote, `${cls}.altEvidence`)),
    };
  }
  return { labels: doc as DocLabels, resolved };
}

export function resolveQuote(normalized: string, quote: string, where: string): Span {
  const start = normalized.indexOf(quote);
  if (quote === '' || start < 0) throw new Error(`${where}: evidence 未在正文中找到: ${quote.slice(0, 30)}`);
  if (normalized.indexOf(quote, start + 1) >= 0) {
    throw new Error(`${where}: evidence 在正文中出现多次，请加长: ${quote.slice(0, 30)}`);
  }
  return { start, end: start + quote.length };
}

/** 完整包含 span 的批次下标；批次之间有上文重叠，可能不止一个。 */
export function batchesContaining(batches: ReadonlyArray<Span>, span: Span): number[] {
  const hits: number[] = [];
  batches.forEach((batch, index) => {
    if (batch.start <= span.start && span.end <= batch.end) hits.push(index);
  });
  return hits;
}

export function overlaps(a: Span, b: Span): boolean {
  return a.start < b.end && b.start < a.end;
}

export function scoreDoc(
  resolved: Record<ClauseClass, ResolvedLabel>,
  findings: ReadonlyArray<PredFinding>,
): ClassScore[] {
  return CLASS_ORDER.map((cls) => {
    const label = resolved[cls];
    const found = findings.find((finding) => finding.class === cls);
    const pred = found?.verdict === 'present' ? 'present' : 'not_mentioned';
    const labelPresent = label.verdict === 'present';
    let outcome: Outcome | null = null;
    if (label.verdict !== 'denied') {
      if (pred === 'present') outcome = labelPresent ? 'TP' : 'FP';
      else outcome = labelPresent ? 'FN' : 'TN';
    }
    let evidenceHit: boolean | null = null;
    if (outcome === 'TP') {
      const span = found?.span;
      evidenceHit = span !== undefined && [...label.spans, ...(label.altSpans ?? [])].some((evidence) => overlaps(span, evidence));
    }
    return {
      class: cls,
      label: label.verdict,
      pred,
      outcome,
      falseAlarmOnDenied: label.verdict === 'denied' && pred === 'present',
      exception: label.exception,
      evidenceHit,
    };
  });
}

export function aggregate(docs: ReadonlyArray<ReadonlyArray<ClassScore>>): Aggregate {
  const all = docs.flat();
  const perClass = {} as Record<ClauseClass, Confusion>;
  for (const cls of CLASS_ORDER) perClass[cls] = confusion(all.filter((score) => score.class === cls));

  const exceptions = all.filter((score) => score.exception);
  const correct = exceptions.filter((score) => (score.pred === 'present') === (score.label === 'present')).length;
  const truePositives = all.filter((score) => score.outcome === 'TP');
  const hits = truePositives.filter((score) => score.evidenceHit).length;
  return {
    overall: confusion(all),
    perClass,
    denied: {
      total: all.filter((score) => score.label === 'denied').length,
      falseAlarms: all.filter((score) => score.falseAlarmOnDenied).length,
    },
    exception: { total: exceptions.length, correct, accuracy: ratio(correct, exceptions.length) },
    evidence: { truePositives: truePositives.length, hits, rate: ratio(hits, truePositives.length) },
  };
}

/** 任一项未知则整体未知，不把未知当 0。 */
export function sumKnown(values: ReadonlyArray<number | null>): number | null {
  let total = 0;
  for (const value of values) {
    if (value === null) return null;
    total += value;
  }
  return total;
}

function confusion(scores: ReadonlyArray<ClassScore>): Confusion {
  const count = (outcome: Outcome) => scores.filter((score) => score.outcome === outcome).length;
  const [tp, fp, fn, tn] = [count('TP'), count('FP'), count('FN'), count('TN')];
  return { tp, fp, fn, tn, precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn) };
}

function ratio(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}
