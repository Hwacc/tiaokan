import { describe, expect, it } from 'vitest';
import { summarizeRuns } from '../../scripts/eval/summary';
import type { RunMetrics } from '../../scripts/eval/summary';

const run = (overrides: Partial<RunMetrics>): RunMetrics => ({
  recall: 1,
  precision: 1,
  deniedFalseAlarms: 0,
  exceptionAccuracy: 1,
  evidenceHitRate: 1,
  costUsd: 0.1,
  elapsedMs: 1000,
  batches: 10,
  ...overrides,
});

describe('summarizeRuns', () => {
  it('reports per-run values with mean, min and max', () => {
    const summary = summarizeRuns([run({ precision: 0.9, deniedFalseAlarms: 4 }), run({ precision: 1, deniedFalseAlarms: 2 })]);
    expect(summary.precision).toEqual({ values: [0.9, 1], mean: 0.95, min: 0.9, max: 1 });
    expect(summary.deniedFalseAlarms).toEqual({ values: [4, 2], mean: 3, min: 2, max: 4 });
    expect(summary.batches).toEqual({ values: [10, 10], mean: 10, min: 10, max: 10 });
  });

  it('keeps unknown values out of the statistics instead of treating them as zero', () => {
    const summary = summarizeRuns([run({ costUsd: null }), run({ costUsd: 0.2 })]);
    expect(summary.costUsd).toEqual({ values: [null, 0.2], mean: 0.2, min: 0.2, max: 0.2 });
    expect(summarizeRuns([run({ costUsd: null })]).costUsd).toEqual({ values: [null], mean: null, min: null, max: null });
  });
});
