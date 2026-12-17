import { describe, expect, it } from 'vitest';
import { batchChunks, chunk } from '../../src/core/chunk';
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

  describe('batchChunks', () => {
    it('keeps a whole subsection under its chapter before considering child boundaries', () => {
      const preamble = `一、范围\n${'前'.repeat(1550)}。\n二、信息收集\n功能包括：\n`;
      const section = `(一)会员及账户管理\n1、账户服务\n${'甲'.repeat(410)}。\n2、登录\n${'乙'.repeat(335)}。\n3、身份验证\n验证方式如下：\n【证件验证】${'丙'.repeat(225)}。\n【号码验证】需要核验号码。\n`;
      const sibling = `(二)展示商品\n${'丁'.repeat(1350)}。`;
      const batches = batchChunks(preamble + section + sibling);
      expect(batches[0].end).toBe(preamble.length);
      expect(batches[1].text).toBe(section);
      expect(batches[1].heading).toBe('二、信息收集\n功能包括：');
      expect(batches[2].text).toBe(sibling);
      expect(batches[2].heading).not.toContain('会员及账户管理');
    });

    it('moves a numbered parent, its lead and the bracketed children together when the group fits', () => {
      const preamble = `2、前一节\n${'前'.repeat(1750)}。\n`;
      const group = `3、身份验证\n需要验证您的身份，例如：\n【找回账号】${'甲'.repeat(225)}。\n【实名验证】${'乙'.repeat(450)}。\n【号码验证】需要核验号码。\n`;
      const next = `（二）后续功能\n${'丙'.repeat(1100)}。`;
      const batches = batchChunks(preamble + group + next);
      expect(batches[0].end).toBe(preamble.length);
      expect(batches[1].text).toContain(group);
    });

    it('carries the parent and lead into a child batch when the group cannot fit together', () => {
      const intro = '3、身份验证\n需要验证您的身份，例如：';
      const text = `${intro}\n【找回账号】${'甲'.repeat(1400)}。\n【号码验证】${'乙'.repeat(1400)}。\n4、另一小节\n${'丙'.repeat(1400)}。`;
      const batches = batchChunks(text);
      expect(batches[1].text).toMatch(/^【号码验证】/);
      expect(batches[1].heading).toBe(intro);
      expect(batches[2].heading).toBeUndefined();
    });

    it('packs more clauses per batch under a larger budget without gaps, leaving the default untouched', () => {
      const text = Array.from({ length: 12 }, (_, i) => `第${'一二三四五六七八九十'[i] ?? '十'}条 ${'款'.repeat(1400)}。\n`).join('');
      const byDefault = batchChunks(text);
      const larger = batchChunks(text, 16000);
      expect(byDefault).toHaveLength(12);
      expect(batchChunks(text, 4600)).toEqual(byDefault);
      expect(larger.length).toBeLessThan(byDefault.length);
      expect(larger.length).toBeGreaterThan(1);
      let cursor = 0;
      for (const batch of larger) {
        expect(batch.start).toBe(cursor);
        expect(batch.text).toBe(text.slice(batch.start, batch.end));
        cursor = batch.end;
      }
      expect(cursor).toBe(text.length);
    });

    it('packs numbered clauses but retains overlap for an oversized clause without mixing distant passages', () => {
      const prefix = '第一条 短条款。\n第二条 又一短条款。\n第三条 ';
      const text = prefix + '多数内容说明条款的适用范围。'.repeat(250);
      const batches = batchChunks(text);
      expect(batches).toHaveLength(2);
      expect(batches[0].text.startsWith(prefix)).toBe(true);
      expect(batches[1].start).toBeLessThan(batches[0].end);
      expect(batches[1].start).toBeGreaterThan(prefix.length);
      expect(batches[1].heading).toContain('第三条');
      expect(batches[1].end).toBe(text.length);
      for (const batch of batches) expect(batch.text).toBe(text.slice(batch.start, batch.end));
    });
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

  it('moves an entire sentence to the next batch instead of cutting at its inline references', () => {
    const prefix = '第一条 ' + '甲'.repeat(1875) + '。\n';
    const sentence = `如需更正已有记录，请先确认您所使用的账号和当前的服务范围后，参照【您的权利】及本协议第八条办理。${'乙'.repeat(410)}`;
    const text = prefix + sentence;
    expectPartition(text, chunk(text));
    const batches = batchChunks(text);
    expect(batches).toHaveLength(2);
    expect(batches[0].end).toBe(prefix.length);
    expect(batches[1].text).toContain(sentence);
    expect(batches[1].heading).toContain('第一条');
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
