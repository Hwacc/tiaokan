import { describe, expect, it } from 'vitest';
import { dismissHost, markPillShown, resetPillState, shouldShowPill } from '../../src/storage/pillState';
import { createMockArea } from './mockArea';

const HOUR = 60 * 60 * 1000;
const T0 = Date.parse('2026-12-15T00:00:00.000Z');

describe('pillState', () => {
  it('shows on the first visit, hides for 24h after a show, then shows again', async () => {
    const area = createMockArea();
    expect(await shouldShowPill('a.com', T0, area)).toBe(true);

    await markPillShown('a.com', T0, area);
    await markPillShown('b.com', T0 + 5 * 60 * 1000, area);

    expect(await shouldShowPill('a.com', T0 + HOUR, area)).toBe(false);
    expect(await shouldShowPill('b.com', T0 + HOUR, area)).toBe(false);
    expect(await shouldShowPill('c.com', T0 + HOUR, area)).toBe(true);
    expect(await shouldShowPill('a.com', T0 + 25 * HOUR, area)).toBe(true);
  });

  it('stays hidden after dismiss, including after 25 hours', async () => {
    const area = createMockArea();
    await markPillShown('a.com', T0, area);
    await dismissHost('a.com', area);

    expect(await shouldShowPill('a.com', T0 + HOUR, area)).toBe(false);
    expect(await shouldShowPill('a.com', T0 + 25 * HOUR, area)).toBe(false);
    expect(await shouldShowPill('b.com', T0 + 25 * HOUR, area)).toBe(true);
  });

  it('resetPillState clears both dismissal and the 24h window', async () => {
    const area = createMockArea();
    await markPillShown('a.com', T0, area);
    await dismissHost('a.com', area);
    expect(await shouldShowPill('a.com', T0 + HOUR, area)).toBe(false);

    await resetPillState(area);
    expect(await shouldShowPill('a.com', T0 + HOUR, area)).toBe(true);
  });
});
