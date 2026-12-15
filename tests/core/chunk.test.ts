import { describe, expect, it } from 'vitest';
import { chunk } from '../../src/core/chunk';
import { normalizeText } from '../../src/core/normalize';

function expectPartition(text: string, chunks: ReturnType<typeof chunk>) {
  expect(chunks.length).toBeGreaterThan(0);
  expect(chunks[0].start).toBe(0);
  let cursor = 0;
  for (const c of chunks) {
    expect(c.start).toBe(cursor);
    expect(c.end).toBeGreaterThan(c.start);
    expect(c.text).toBe(text.slice(c.start, c.end));
    expect(c.text.length).toBeLessThanOrEqual(2100);
    cursor = c.end;
  }
  expect(cursor).toBe(text.length);
  expect(chunks.map((c) => c.text).join('')).toBe(text);
}

describe('chunk', () => {
  it('covers a 5000-character sample with contiguous, non-overlapping spans', () => {
    const sentence = '文'.repeat(99) + '。';
    const text = sentence.repeat(50);
    expect(text).toHaveLength(5000);

    const chunks = chunk(text);
    expectPartition(text, chunks);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.map((c) => c.end - c.start)).toEqual([2000, 2000, 1000]);
  });

  it('opens a new chunk at 第一条 and 第二条', () => {
    const text = '前言部分。\n第一条 收集范围包括设备信息。\n第二条 共享给第三方合作伙伴。';
    const chunks = chunk(text);
    expectPartition(text, chunks);

    const first = chunks.find((c) => c.text.includes('第一条'));
    const second = chunks.find((c) => c.text.includes('第二条'));
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(first!.text).not.toContain('第二条');
    expect(second!.text).not.toContain('第一条');
    expect(second!.start).toBe(first!.end);
  });

  it('opens a new chunk at bracket headings, arabic indexes, and chinese indexes', () => {
    const text = [
      '总则说明。',
      '【定义】平台指甲方。',
      '1. 服务范围如下。',
      '2、账号归属如下。',
      '一、费用由用户承担。',
      '二、争议提交仲裁。',
    ].join('\n');
    const chunks = chunk(text);
    expectPartition(text, chunks);

    const markers = ['【定义】', '1. 服务', '2、账号', '一、费用', '二、争议'];
    const indexes = markers.map((marker) => chunks.findIndex((c) => c.text.includes(marker)));
    for (let i = 0; i < indexes.length; i++) {
      expect(indexes[i]).toBeGreaterThanOrEqual(0);
      if (i > 0) expect(indexes[i]).toBeGreaterThan(indexes[i - 1]);
    }
  });

  it('merges short plain lines and hard-splits a period-less run so each chunk stays ≤ 2100', () => {
    const short = '第一行说明。\n第二行说明。';
    expect(chunk(short)).toEqual([{ start: 0, end: short.length, text: short }]);

    const text = '长'.repeat(5000);
    const chunks = chunk(text);
    expectPartition(text, chunks);
    expect(chunks.map((c) => c.end - c.start)).toEqual([2000, 2000, 1000]);
  });

  it('keeps offsets in the given text and does not normalize it', () => {
    const text = '第一条\u3000内容。\n第二条  内容。';
    const chunks = chunk(text);
    expectPartition(text, chunks);
    expect(normalizeText(text)).not.toBe(text);
    expect(chunks.some((c) => c.text.includes('第一条'))).toBe(true);
    expect(chunks.some((c) => c.text.includes('第二条') && !c.text.includes('第一条'))).toBe(true);
  });
});
