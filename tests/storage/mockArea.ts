import type { StorageLike } from '../../src/storage/area';

export function createMockArea(seed: Record<string, unknown> = {}): StorageLike {
  const data = new Map<string, unknown>();
  for (const [key, value] of Object.entries(seed)) {
    data.set(key, structuredClone(value));
  }
  return {
    async get(keys) {
      const out: Record<string, unknown> = {};
      for (const key of keys) {
        if (data.has(key)) out[key] = structuredClone(data.get(key));
      }
      return out;
    },
    async set(items) {
      for (const [key, value] of Object.entries(items)) {
        data.set(key, structuredClone(value));
      }
    },
    async remove(keys) {
      for (const key of keys) data.delete(key);
    },
  };
}
