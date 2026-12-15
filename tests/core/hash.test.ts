import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../../src/core/hash';
import { normalizeText } from '../../src/core/normalize';

describe('normalizeText + sha256Hex', () => {
  it('treats differing newlines and spaces as the same document', async () => {
    const a = '用户协议\t\t第一条\n\n\n\n第二条  内容';
    const b = '用户协议 第一条\n\n第二条 内容';
    expect(normalizeText(a)).toBe(b);
    expect(await sha256Hex(normalizeText(a))).toBe(await sha256Hex(normalizeText(b)));
  });

  it('folds fullwidth parentheses to halfwidth before hashing', async () => {
    const full = '条款（一）适用';
    const half = '条款(一)适用';
    expect(normalizeText(full)).toBe(half);
    expect(await sha256Hex(normalizeText(full))).toBe(await sha256Hex(normalizeText(half)));
  });

  it('strips zero-width characters so they do not change the hash', async () => {
    const dirty = '协\u200B议\u200C\u200D正\uFEFF文';
    const clean = '协议正文';
    expect(normalizeText(dirty)).toBe(clean);
    expect(await sha256Hex(normalizeText(dirty))).toBe(await sha256Hex(clean));
  });
});

describe('sha256Hex', () => {
  it('returns the sha256 of an empty string', async () => {
    expect(await sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });
});
