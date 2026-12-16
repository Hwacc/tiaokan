import { html, nothing, type TemplateResult } from 'lit-html';

export function emptyHtml(title = '这页没找到协议', retryAgreement = false): TemplateResult {
  return html`<div class="center">
  <h3>${title}</h3>
  <p>可以把协议正文贴进来解析。</p>
  <div class="row">
    ${retryAgreement ? html`<button class="btn line" type="button" data-action="retry-agreement">重试这份协议</button>` : nothing}
    <button class="btn line" type="button" data-action="paste-focus">粘贴文本</button>
    <button class="btn line is-muted" type="button" disabled>截图识别<span class="v2">v2</span></button>
  </div>
  <label class="field paste"><span>协议正文</span><textarea id="paste-box" name="paste" spellcheck="false"></textarea></label>
  <button class="btn primary" type="button" data-action="paste-submit">解析这段文本</button>
</div>`;
}
