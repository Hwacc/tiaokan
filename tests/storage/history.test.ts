import { describe, expect, it } from 'vitest';
import { addHistory, clearHistory, listHistory, type HistoryEntry } from '../../src/storage/history';
import { createMockArea } from './mockArea';

function entry(n: number, extra: Partial<HistoryEntry> = {}): HistoryEntry {
  return {
    host: `h${n}.example`,
    title: `标题 ${n}`,
    url: `https://h${n}.example/terms`,
    docHash: `hash-${n}`,
    headline: `结论 ${n}`,
    lampCounts: { red: 1, amber: 0, green: 0 },
    at: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString(),
    ...extra,
  };
}

describe('history', () => {
  it('lists newest first', async () => {
    const area = createMockArea();
    await addHistory(entry(1), area);
    await addHistory(entry(2), area);
    await addHistory(entry(3), area);
    expect((await listHistory(area)).map((item) => item.docHash)).toEqual(['hash-3', 'hash-2', 'hash-1']);
  });

  it('replaces the same host and docHash and moves it to the front', async () => {
    const area = createMockArea();
    const first = entry(1, { host: 'a.com', docHash: 'same' });
    await addHistory(first, area);
    await addHistory(entry(2, { host: 'b.com', docHash: 'other' }), area);
    await addHistory(entry(3, { host: 'a.com', docHash: 'newer-doc' }), area);

    const renewed = entry(1, {
      host: 'a.com',
      docHash: 'same',
      headline: '更新后的结论',
      at: '2020-01-01T00:00:00.000Z',
    });
    const listed = await addHistory(renewed, area);

    expect(listed).toHaveLength(3);
    expect(listed.map((item) => `${item.host}:${item.docHash}`)).toEqual([
      'a.com:same',
      'a.com:newer-doc',
      'b.com:other',
    ]);
    expect(listed[0]).toEqual(renewed);
    expect(listed.filter((item) => item.host === 'a.com' && item.docHash === 'same')).toHaveLength(1);
  });

  it('keeps the newest 200 entries and drops the oldest', async () => {
    const area = createMockArea();
    for (let n = 0; n < 205; n += 1) {
      await addHistory(entry(n), area);
    }
    const listed = await listHistory(area);
    expect(listed).toHaveLength(200);
    expect(listed[0].docHash).toBe('hash-204');
    expect(listed[199].docHash).toBe('hash-5');
    expect(listed.some((item) => item.docHash === 'hash-0')).toBe(false);
    expect(listed.some((item) => item.docHash === 'hash-4')).toBe(false);
  });

  it('keeps separate entries for different agreement URLs even if their text matches', async () => {
    const area = createMockArea();
    const terms = entry(1, { docUrl: 'https://h1.example/terms', docTitle: 'Terms' });
    const privacy = { ...terms, docUrl: 'https://h1.example/privacy', docTitle: 'Privacy' };
    await addHistory(terms, area);
    await addHistory(privacy, area);
    const revised = { ...terms, docHash: 'revised' };
    await addHistory(revised, area);
    expect(await listHistory(area)).toEqual([revised, privacy]);
  });

  it('clears every entry', async () => {
    const area = createMockArea();
    await addHistory(entry(1), area);
    await addHistory(entry(2), area);
    await clearHistory(area);
    expect(await listHistory(area)).toEqual([]);
  });
});
