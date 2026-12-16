import { html, type TemplateResult } from 'lit-html';
import type { Settings } from '../../storage/settings';
import { byokFields } from '../format';

export function onboardHtml(settings: Settings): TemplateResult {
  return html`<div class="ob">
  <h2>开始之前</h2>
  <p>条看用模型读协议。v1 只支持把 key 放在这台电脑上。</p>
  <button class="btn ghost" type="button" data-action="skip">先看看（跳过）</button>
  <div class="opt is-muted" aria-disabled="true"><span class="v2">v2</span><b>官方额度</b><span>还没开放。</span></div>
  <div class="opt">
    <b>自带 API key</b>
    <span>用你自己的接口。key 只存在本机。</span>
    ${byokFields(settings)}
    <button class="btn primary" type="button" data-action="save-start">保存并开始</button>
  </div>
</div>`;
}
