// @vitest-environment happy-dom
import { nothing, render, type TemplateResult } from 'lit-html';
import { describe, expect, it, vi } from 'vitest';
import { TAXONOMY } from '../../src/core/taxonomy';
import type { Finding, Result } from '../../src/core/types';
import { demoPayload, demoResult } from '../../src/popup/demo';
import { DEFAULT_SETTINGS } from '../../src/storage/settings';
import { checkHtml } from '../../src/popup/screens/check';
import { detailHtml } from '../../src/popup/screens/detail';
import { noKeyHtml } from '../../src/popup/screens/nokey';
import { onboardHtml } from '../../src/popup/screens/onboard';
import { settingsHtml } from '../../src/popup/screens/settings';
import { summaryHtml } from '../../src/popup/screens/summary';
import { welcomeHtml } from '../../src/popup/screens/welcome';

describe('popup screens', () => {
  it('renders the summary headline, five findings, the folded count, and focus tags', () => {
    const payload = demoPayload();
    const root = mount(summaryHtml(payload, { ...DEFAULT_SETTINGS, focus: ['unilateral_change'] }));

    expect(root.textContent).toContain(payload.result.headline);
    expect(root.querySelectorAll('.finding')).toHaveLength(5);
    expect(root.textContent).toContain('全部 10 类检查（4 未提及）');
    expect(root.querySelector('[data-cls="unilateral_change"] .f-tag')?.textContent).toBe('已关注');
    expect(root.textContent).not.toContain(TAXONOMY.account_termination.zh);
  });

  it('renders ten checklist rows and one 未提及 label per absent class', () => {
    const result = demoResult();
    const root = mount(checkHtml(result));
    const absent = result.findings.filter((finding) => finding.verdict !== 'present').length;

    expect(root.querySelectorAll('.ck')).toHaveLength(10);
    expect([...root.querySelectorAll('.ck .st')].filter((el) => el.textContent === '未提及')).toHaveLength(absent);
    expect(absent).toBe(4);
  });

  it('wraps the quote in mark at its place in the context', () => {
    const result = demoResult();
    const quote = quoteOf(result, 'data_sharing');
    const root = mount(detailHtml(result, 'data_sharing', { data_sharing: `前文${quote}后文` }));

    expect(root.querySelector('blockquote')?.textContent).toBe(`前文${quote}后文`);
    expect(root.querySelector('mark')?.textContent).toBe(quote);
    expect(root.textContent).toContain('为什么算风险');
    expect(root.textContent).toContain(TAXONOMY.data_sharing.zh);
  });

  it('marks the quote alone when context is missing, and escapes markup inside it', () => {
    const result = demoResult();
    const quote = quoteOf(result, 'data_sharing');
    expect(mount(detailHtml(result, 'data_sharing', {})).querySelector('mark')?.textContent).toBe(quote);

    const hostile = resultWithQuote('a<b>&"c');
    const root = mount(detailHtml(hostile, 'data_sharing', { data_sharing: '前a<b>&"c后' }));
    expect(root.querySelector('blockquote')?.textContent).toBe('前a<b>&"c后');
    expect(root.querySelector('mark')?.textContent).toBe('a<b>&"c');
    expect(root.querySelector('mark b')).toBeNull();
  });

  it('only offers expansion when the original text overflows and can collapse again', () => {
    let update = () => {};
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { update = callback; }
      observe() {}
      disconnect() {}
    });
    const root = mount(detailHtml(demoResult(), 'data_sharing'));
    try {
      const viewport = root.querySelector<HTMLElement>('#detail-quote')!;
      const toggle = root.querySelector<HTMLButtonElement>('[aria-controls="detail-quote"]')!;
      vi.spyOn(viewport, 'clientHeight', 'get').mockReturnValue(64);
      const scrollHeight = vi.spyOn(viewport, 'scrollHeight', 'get').mockReturnValue(64);
      update();
      expect(toggle.hidden).toBe(true);

      scrollHeight.mockReturnValue(128);
      update();
      expect(toggle.hidden).toBe(false);
      toggle.click();
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(viewport.classList.contains('expanded')).toBe(true);
      expect(toggle.textContent).toBe('折叠原文');

      toggle.click();
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(viewport.classList.contains('expanded')).toBe(false);
      expect(toggle.textContent).toBe('展开原文');
    } finally {
      render(nothing, root);
      vi.unstubAllGlobals();
    }
  });

  it('shows BYOK copy and a muted official-quota row on onboard and settings', () => {
    const onboard = mount(onboardHtml(DEFAULT_SETTINGS));
    const settings = mount(settingsHtml({ ...DEFAULT_SETTINGS, focus: ['ai_training'] }));

    for (const root of [onboard, settings]) {
      expect(root.textContent).toContain('自带 API key');
      expect(root.querySelector('.is-muted')?.textContent).toContain('官方额度');
    }
    expect(settings.textContent).toContain('v0.1.0 · 非法律意见 · 不记录浏览历史');
    expect(settings.querySelector('.chip.on')?.textContent).toBe(TAXONOMY.ai_training.zh);
  });

  it('explains the all-sites permission on the welcome page and reflects grant state', () => {
    const pending = mount(welcomeHtml(DEFAULT_SETTINGS, false));
    expect(pending.textContent).toContain('欢迎使用条看');
    expect(pending.textContent).toContain('读取和更改您在所有网站上的所有数据');
    expect(pending.textContent).toContain('不记录浏览历史');
    expect(pending.querySelector('[data-action="welcome-start"]')?.textContent).toContain('授权并开启');
    expect(pending.querySelector('[data-action="welcome-start"]')?.textContent).not.toContain('保存设置');

    const granted = mount(welcomeHtml(DEFAULT_SETTINGS, true));
    expect(granted.textContent).toContain('已授权');
    expect(granted.querySelector('[data-action="welcome-start"]')?.textContent).toContain('保存设置');
  });

  it('offers onboarding and history from the no-key screen, with picker hint only when agreements exist', () => {
    const withAgreements = mount(noKeyHtml(true));
    expect(withAgreements.textContent).toContain('还没有 API key');
    expect(withAgreements.textContent).toContain('切换协议查看已缓存的报告');
    expect(withAgreements.querySelector('[data-action="open-onboard"]')?.textContent).toBe('填写 API key');
    expect(withAgreements.querySelector('[data-action="history-list"]')).not.toBeNull();

    const withoutAgreements = mount(noKeyHtml(false));
    expect(withoutAgreements.textContent).not.toContain('切换协议');
    expect(withoutAgreements.textContent).toContain('我签过的');
  });

  it('shows site-access status with a grant button on settings', () => {
    const pending = mount(settingsHtml(DEFAULT_SETTINGS, false));
    expect(pending.querySelector('[data-action="grant-permission"]')?.textContent).toBe('去授权');

    const granted = mount(settingsHtml(DEFAULT_SETTINGS, true));
    expect(granted.querySelector('[data-action="grant-permission"]')).toBeNull();
    expect(granted.querySelector('.perm-ok')?.textContent).toContain('已授权');
  });
});

function mount(template: TemplateResult): HTMLElement {
  const root = document.createElement('div');
  render(template, root);
  return root;
}

function quoteOf(result: Result, cls: Finding['class']): string {
  const quote = result.findings.find((finding) => finding.class === cls)?.quote;
  if (!quote) throw new Error(`missing quote for ${cls}`);
  return quote;
}

function resultWithQuote(quote: string): Result {
  const result = demoResult();
  const findings = result.findings.map((finding) =>
    finding.class === 'data_sharing' ? { ...finding, quote } : finding,
  );
  return { ...result, findings };
}
