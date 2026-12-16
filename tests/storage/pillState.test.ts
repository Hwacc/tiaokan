import { describe, expect, it } from 'vitest';
import { dismissHost, resetPillState, shouldShowPill } from '../../src/storage/pillState';
import { createMockArea } from './mockArea';

describe('pillState', () => {
  it('ignores a recent legacy display timestamp', async () => {
    const area = createMockArea({ lastPillAt: { 'a.com': Date.now() } });
    expect(await shouldShowPill('a.com', area)).toBe(true);
  });

  it('hides only the dismissed host', async () => {
    const area = createMockArea();
    await dismissHost('a.com', area);

    expect(await shouldShowPill('a.com', area)).toBe(false);
    expect(await shouldShowPill('b.com', area)).toBe(true);
  });

  it('restores a dismissed host after reset', async () => {
    const area = createMockArea();
    await dismissHost('a.com', area);

    await resetPillState(area);
    expect(await shouldShowPill('a.com', area)).toBe(true);
  });
});
