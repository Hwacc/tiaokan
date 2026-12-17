import type { Aggregate } from './score';

export const METRIC_KEYS = [
  'recall',
  'precision',
  'deniedFalseAlarms',
  'exceptionAccuracy',
  'evidenceHitRate',
  'costUsd',
  'elapsedMs',
  'batches',
] as const;

export type MetricKey = (typeof METRIC_KEYS)[number];
export type RunMetrics = Record<MetricKey, number | null>;

export interface MetricStat {
  values: Array<number | null>;
  mean: number | null;
  min: number | null;
  max: number | null;
}

export function runMetrics(
  agg: Aggregate,
  totals: { costUsd: number | null; elapsedMs: number; batches: number },
): RunMetrics {
  return {
    recall: agg.overall.recall,
    precision: agg.overall.precision,
    deniedFalseAlarms: agg.denied.falseAlarms,
    exceptionAccuracy: agg.exception.accuracy,
    evidenceHitRate: agg.evidence.rate,
    costUsd: totals.costUsd,
    elapsedMs: totals.elapsedMs,
    batches: totals.batches,
  };
}

/** 未知（null）的轮次保留在 values 里，但不参与均值/极值；全部未知则统计量为 null。 */
export function summarizeRuns(runs: ReadonlyArray<RunMetrics>): Record<MetricKey, MetricStat> {
  const summary = {} as Record<MetricKey, MetricStat>;
  for (const key of METRIC_KEYS) {
    const values = runs.map((run) => run[key]);
    const known = values.filter((value): value is number => value !== null);
    summary[key] = {
      values,
      mean: known.length ? known.reduce((a, b) => a + b, 0) / known.length : null,
      min: known.length ? Math.min(...known) : null,
      max: known.length ? Math.max(...known) : null,
    };
  }
  return summary;
}
