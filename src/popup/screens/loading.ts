import { html, type TemplateResult } from 'lit-html';

export function loadingHtml(): TemplateResult {
  return html`<div class="prog"><span class="spinner" aria-hidden="true"></span>正在读协议…</div>
<div class="skl" style="width:70%;height:16px"></div>
<div class="skl"></div>
<div class="skl" style="width:92%"></div>
<div class="skl" style="width:96%"></div>
<div class="skl" style="width:64%"></div>
<p class="empty-note">读完就会显示在这里。</p>`;
}
