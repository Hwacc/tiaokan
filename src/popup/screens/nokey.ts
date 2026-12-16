import { html, type TemplateResult } from 'lit-html';

export function noKeyHtml(hasAgreements: boolean): TemplateResult {
  return html`<div class="center">
  <h3>还没有 API key</h3>
  <p>解析协议需要自带的 API key（只存在这台电脑）。填好后就能解析这页的协议。</p>
  <p>${hasAgreements ? '可以在上方切换协议查看已缓存的报告，或先看「我签过的」。' : '可以先看「我签过的」里的历史报告。'}</p>
  <div class="row">
    <button class="btn primary" type="button" data-action="open-onboard">填写 API key</button>
    <button class="btn line" type="button" data-action="history-list">我签过的</button>
  </div>
</div>`;
}
