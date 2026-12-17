// @vitest-environment happy-dom
import { render } from 'lit-html';
import { describe, expect, it } from 'vitest';
import { PILL_CSS, pillHtml } from '../../src/adapters/pill';

describe('pillHtml', () => {
  it('names the product, the agreement count, and the close control', () => {
    const shadow = document.createElement('div').attachShadow({ mode: 'open' });
    render(pillHtml(3), shadow);
    const close = shadow.querySelector('.close');
    expect(shadow.querySelector('.name')?.textContent).toBe('条目');
    expect(shadow.querySelector('[data-count]')?.textContent).toBe('· 3 份协议');
    expect(close?.textContent).toBe('×');
    render(pillHtml(2), shadow);
    expect(shadow.querySelector('[data-count]')?.textContent).toBe('· 2 份协议');
    expect(shadow.querySelector('.close')).toBe(close);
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
