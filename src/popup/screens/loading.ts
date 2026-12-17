import { html, nothing, type TemplateResult } from 'lit-html';
import type { AnalysisCoverage } from '../../core/types';

export function loadingHtml(progress?: AnalysisCoverage & { quotes: string[] }): TemplateResult {
  if (progress) {
    return html`<div class="prog" role="status"><span class="spinner" aria-hidden="true"></span>
      已检查 ${progress.completed}/${progress.total} 批${progress.failed ? `，${progress.failed} 批未完成` : ''}</div>
      ${progress.quotes.length ? html`<p class="sub-title">已核验的原文（扫描中）</p>
        ${progress.quotes.map((quote) => html`<blockquote>${quote}</blockquote>`)}` : nothing}`;
  }
  return html`<div class="prog"><span class="spinner" aria-hidden="true"></span>正在读协议…</div>
<div class="skl" style="width:70%;height:16px"></div>
<div class="skl"></div>
<div class="skl" style="width:92%"></div>
<div class="skl" style="width:96%"></div>
<div class="skl" style="width:64%"></div>
<p class="empty-note">读完就会显示在这里。</p>`;
}
