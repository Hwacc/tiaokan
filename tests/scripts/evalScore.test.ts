import { describe, expect, it } from 'vitest';
import { aggregate, batchesContaining, parseLabels, resolveQuote, scoreDoc, sumKnown } from '../../scripts/eval/score';
import type { ClassLabel, ResolvedLabel } from '../../scripts/eval/score';
import { CLASS_ORDER } from '../../src/core/taxonomy';
import type { ClauseClass } from '../../src/core/types';

const TEXT = '甲方可以共享数据。我们不会共享数据。乙方可以共享数据。';

function labelsOf(overrides: Partial<Record<ClauseClass, ClassLabel>>) {
  return Object.fromEntries(
    CLASS_ORDER.map((cls) => [cls, overrides[cls] ?? { verdict: 'not_mentioned' }]),
  ) as Record<ClauseClass, ClassLabel>;
}

function resolvedOf(overrides: Partial<Record<ClauseClass, ResolvedLabel>>) {
  return Object.fromEntries(
    CLASS_ORDER.map((cls) => [cls, overrides[cls] ?? { verdict: 'not_mentioned', exception: false, spans: [] }]),
  ) as Record<ClauseClass, ResolvedLabel>;
}

describe('resolveQuote', () => {
  it('rejects quotes that are missing or ambiguous', () => {
    expect(resolveQuote(TEXT, '我们不会共享数据', 'x')).toEqual({ start: 9, end: 17 });
    expect(() => resolveQuote(TEXT, '不存在的引文', 'x')).toThrow('未在正文中找到');
    expect(() => resolveQuote(TEXT, '可以共享数据', 'x')).toThrow('出现多次');
  });
});

describe('parseLabels', () => {
  const base = { id: 'd', site: 's', source: 'src', forms: [], reviewed: false };

  it('requires evidence for non-absent verdicts and two quotes for exceptions', () => {
    const missing = { ...base, labels: labelsOf({ ai_training: { verdict: 'denied' } }) };
    expect(() => parseLabels(missing, TEXT)).toThrow('至少需要 1 条 evidence');

    const lone = { ...base, labels: labelsOf({ data_sharing: { verdict: 'present', exception: true, evidence: ['甲方可以共享数据'] } }) };
    expect(() => parseLabels(lone, TEXT)).toThrow('exception 需要');

    const ok = {
      ...base,
      labels: labelsOf({ data_sharing: { verdict: 'present', exception: true, evidence: ['甲方可以共享数据', '我们不会共享数据'] } }),
    };
    const { resolved } = parseLabels(ok, TEXT);
    expect(resolved.data_sharing.spans).toEqual([{ start: 0, end: 8 }, { start: 9, end: 17 }]);
  });

  it('resolves altEvidence under the same rules and counts it as an evidence hit', () => {
    const doc = {
      ...base,
      labels: labelsOf({ data_sharing: { verdict: 'present', evidence: ['甲方可以共享数据'], altEvidence: ['乙方可以共享数据'] } }),
    };
    const { resolved } = parseLabels(doc, TEXT);
    expect(resolved.data_sharing.altSpans).toEqual([{ start: 18, end: 26 }]);
    const [score] = scoreDoc(resolved, [{ class: 'data_sharing', verdict: 'present', span: { start: 20, end: 24 } }]).filter(
      (item) => item.class === 'data_sharing',
    );
    expect(score).toMatchObject({ outcome: 'TP', evidenceHit: true });

    const bad = (altEvidence: string[], verdict: ClassLabel['verdict'] = 'present') =>
      ({ ...base, labels: labelsOf({ data_sharing: { verdict, evidence: ['甲方可以共享数据'], altEvidence } }) });
    expect(() => parseLabels(bad(['不存在的引文']), TEXT)).toThrow('altEvidence: evidence 未在正文中找到');
    expect(() => parseLabels(bad(['可以共享数据']), TEXT)).toThrow('出现多次');
    expect(() => parseLabels(bad(['乙方可以共享数据'], 'denied'), TEXT)).toThrow('只用于 present');
  });

  it('rejects documents that miss a class', () => {
    const labels = labelsOf({}) as Partial<Record<ClauseClass, ClassLabel>>;
    delete labels.cross_border;
    expect(() => parseLabels({ ...base, labels }, TEXT)).toThrow('缺少类别 cross_border');
  });
});

describe('batchesContaining', () => {
  it('returns every batch that fully contains the span, including overlapped context', () => {
    const batches = [{ start: 0, end: 100 }, { start: 80, end: 200 }, { start: 200, end: 300 }];
    expect(batchesContaining(batches, { start: 85, end: 95 })).toEqual([0, 1]);
    expect(batchesContaining(batches, { start: 95, end: 105 })).toEqual([1]);
    expect(batchesContaining(batches, { start: 190, end: 210 })).toEqual([]);
  });
});

describe('scoreDoc', () => {
  const resolved = resolvedOf({
    data_sharing: { verdict: 'present', exception: false, spans: [{ start: 0, end: 10 }] },
    ai_training: { verdict: 'present', exception: false, spans: [{ start: 50, end: 60 }] },
    cross_border: { verdict: 'denied', exception: false, spans: [{ start: 100, end: 110 }] },
    unilateral_change: { verdict: 'denied', exception: true, spans: [{ start: 20, end: 30 }, { start: 40, end: 50 }] },
  });

  const scores = scoreDoc(resolved, [
    { class: 'data_sharing', verdict: 'present', span: { start: 5, end: 15 } },
    { class: 'ai_training', verdict: 'present', span: { start: 200, end: 210 } },
    { class: 'cross_border', verdict: 'present', span: { start: 100, end: 110 } },
    { class: 'unilateral_change', verdict: 'present', span: { start: 20, end: 30 } },
    { class: 'auto_renewal', verdict: 'present', span: { start: 300, end: 310 } },
  ]);
  const byClass = Object.fromEntries(scores.map((score) => [score.class, score]));

  it('keeps denied labels out of the confusion matrix and counts them as false alarms', () => {
    expect(byClass.cross_border).toMatchObject({ outcome: null, falseAlarmOnDenied: true });
    expect(byClass.data_sharing).toMatchObject({ outcome: 'TP', evidenceHit: true });
    expect(byClass.ai_training).toMatchObject({ outcome: 'TP', evidenceHit: false });
    expect(byClass.auto_renewal.outcome).toBe('FP');
    expect(byClass.account_termination.outcome).toBe('TN');
  });

  it('aggregates precision/recall, exception accuracy and evidence hit rate', () => {
    const missed = scoreDoc(resolved, []);
    const agg = aggregate([scores, missed]);
    expect(agg.overall).toMatchObject({ tp: 2, fp: 1, fn: 2 });
    expect(agg.overall.precision).toBeCloseTo(2 / 3);
    expect(agg.overall.recall).toBeCloseTo(2 / 4);
    expect(agg.denied).toEqual({ total: 4, falseAlarms: 2 });
    expect(agg.exception).toEqual({ total: 2, correct: 1, accuracy: 0.5 });
    expect(agg.evidence).toEqual({ truePositives: 2, hits: 1, rate: 0.5 });
    expect(agg.perClass.auto_renewal.precision).toBe(0);
    expect(agg.perClass.dispute_arbitration.precision).toBeNull();
  });
});

describe('sumKnown', () => {
  it('never treats unknown usage as zero', () => {
    expect(sumKnown([1, 2, 3])).toBe(6);
    expect(sumKnown([1, null, 3])).toBeNull();
    expect(sumKnown([])).toBe(0);
  });
});
