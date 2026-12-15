import { describe, expect, it } from 'vitest';
import { CLASS_ORDER, TAXONOMY } from '../../src/core/taxonomy';

describe('TAXONOMY v1', () => {
  it('has exactly 10 keys in CLASS_ORDER', () => {
    const keys = Object.keys(TAXONOMY);
    expect(keys).toHaveLength(10);
    expect(CLASS_ORDER).toEqual(keys);
    expect(new Set(CLASS_ORDER).size).toBe(10);
  });

  it('gives every class a severity in {1,2,3} and non-empty zh/hint', () => {
    for (const key of CLASS_ORDER) {
      const entry = TAXONOMY[key];
      expect([1, 2, 3]).toContain(entry.severity);
      expect(entry.zh.trim().length).toBeGreaterThan(0);
      expect(entry.hint.trim().length).toBeGreaterThan(0);
    }
  });
});
