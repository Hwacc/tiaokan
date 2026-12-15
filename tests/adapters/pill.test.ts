import { describe, expect, it } from 'vitest';
import { PILL_CSS, pillHtml } from '../../src/adapters/pill';

describe('pillHtml', () => {
  it('names the product, the agreement count, and the close control', () => {
    const html = pillHtml(3);
    expect(html).toContain('小字');
    expect(html).toContain('3 份协议');
    expect(html).toContain('×');
  });
});

describe('PILL_CSS', () => {
  it('uses the indigo mark and a dark color scheme', () => {
    expect(PILL_CSS).toContain('#24406B');
    expect(PILL_CSS).toContain('prefers-color-scheme');
    expect(PILL_CSS).toContain('#FAF9F6');
    expect(PILL_CSS).toContain('#14161A');
    expect(PILL_CSS).toContain('#E4E2DC');
    expect(PILL_CSS).toContain('#14161C');
    expect(PILL_CSS).toContain('#E8EAED');
    expect(PILL_CSS).toContain('#8FA9D6');
  });
});
