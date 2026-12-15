import { describe, expect, it } from 'vitest';
import { TAXONOMY } from '../../src/core/taxonomy';
import type { Finding, Result } from '../../src/core/types';
import { demoPayload, demoResult } from '../../src/popup/demo';
import { DEFAULT_SETTINGS } from '../../src/storage/settings';
import { checkHtml } from '../../src/popup/screens/check';
import { detailHtml } from '../../src/popup/screens/detail';
import { onboardHtml } from '../../src/popup/screens/onboard';
import { settingsHtml } from '../../src/popup/screens/settings';
import { summaryHtml } from '../../src/popup/screens/summary';

describe('popup screens', () => {
  it('renders the summary headline, five findings, the folded count, and focus tags', () => {
    const payload = demoPayload();
    const html = summaryHtml(payload, { ...DEFAULT_SETTINGS, focus: ['unilateral_change'] });

    expect(html).toContain(payload.result.headline);
    expect(html.match(/class="finding"/g)).toHaveLength(5);
    expect(html).toContain('全部 10 类检查（4 未提及）');
    expect(html).toContain(`${TAXONOMY.unilateral_change.zh}<span class="f-tag">已关注</span>`);
    expect(html).not.toContain(TAXONOMY.account_termination.zh);
  });

  it('renders ten checklist rows and one 未提及 label per absent class', () => {
    const result = demoResult();
    const html = checkHtml(result);
    const absent = result.findings.filter((finding) => finding.verdict !== 'present').length;

    expect(html.match(/class="ck"/g)).toHaveLength(10);
    expect(html.match(/>未提及</g)).toHaveLength(absent);
    expect(absent).toBe(4);
  });

  it('wraps the quote in mark at its place in the context', () => {
    const result = demoResult();
    const quote = quoteOf(result, 'data_sharing');
    const html = detailHtml(result, 'data_sharing', { data_sharing: `前文${quote}后文` });

    expect(html).toContain(`前文<mark>${quote}</mark>后文`);
    expect(html).toContain('为什么算风险');
    expect(html).toContain(TAXONOMY.data_sharing.zh);
  });

  it('marks the quote alone when context is missing, and escapes markup inside it', () => {
    const result = demoResult();
    const quote = quoteOf(result, 'data_sharing');
    expect(detailHtml(result, 'data_sharing', {})).toContain(`<mark>${quote}</mark>`);

    const hostile = resultWithQuote('a<b>&"c');
    const html = detailHtml(hostile, 'data_sharing', { data_sharing: '前a<b>&"c后' });
    expect(html).toContain('前<mark>a&lt;b&gt;&amp;&quot;c</mark>后');
  });

  it('shows BYOK copy and a muted official-quota row on onboard and settings', () => {
    const onboard = onboardHtml(DEFAULT_SETTINGS);
    const settings = settingsHtml({ ...DEFAULT_SETTINGS, focus: ['ai_training'] });

    for (const html of [onboard, settings]) {
      expect(html).toContain('自带 API key');
      expect(html).toContain('官方额度');
      expect(html).toMatch(/is-muted[\s\S]{0,120}官方额度/);
    }
    expect(settings).toContain('v0.1.0 · 非法律意见 · 不记录浏览历史');
    expect(settings).toContain('class="chip on"');
    expect(settings).toContain(TAXONOMY.ai_training.zh);
  });
});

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
