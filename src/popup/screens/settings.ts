import { html, type TemplateResult } from 'lit-html';
import { CLASS_ORDER, TAXONOMY } from '../../core/taxonomy';
import type { Settings } from '../../storage/settings';
import { byokFields } from '../format';

export function settingsHtml(settings: Settings, hostGranted = false): TemplateResult {
  const focus = new Set(settings.focus);
  const chips = CLASS_ORDER.map((cls) => {
    const on = focus.has(cls) ? ' on' : '';
    return html`<button class="chip${on}" type="button" data-action="chip" data-cls="${cls}">${TAXONOMY[cls].zh}</button>`;
  });
  const pillOn = settings.autoPill ? ' on' : '';
  const pressed = settings.autoPill ? 'true' : 'false';

  return html`<div class="sect">我在意的</div>
<div class="chips">${chips}</div>
<p class="empty-note">关注的类会在摘要里标「已关注」，仍显示全部要点。</p>
<div class="sect">触发</div>
<div class="set-row"><span>只在注册 / 登录页出现<span class="set-sub">其他页面不自动出 pill</span></span><button class="switch${pillOn}" type="button" data-action="switch" data-key="autoPill" aria-pressed="${pressed}" aria-label="只在注册页出现"></button></div>
<div class="sect">站点访问</div>
<div class="set-row"><span>读取网站内容<span class="set-sub">识别登录页的协议链接、读取协议正文</span></span>${hostGranted
  ? html`<span class="perm-ok">✓ 已授权</span>`
  : html`<button class="mini-btn" type="button" data-action="grant-permission">去授权</button>`}</div>
<div class="sect">自带 API key</div>
${byokFields(settings)}
<div class="row">
  <button class="btn line" type="button" data-action="test-key">测试连接</button>
  <button class="btn primary" type="button" data-action="save-settings">保存</button>
</div>
<div class="set-row is-muted" aria-disabled="true"><span>官方额度<span class="v2">v2</span><span class="set-sub">还没开放</span></span></div>
<div class="sect">数据</div>
<div class="set-row"><span>清理本地档案<span class="set-sub">删掉这台电脑上的解析记录</span></span><button class="mini-btn" type="button" data-action="clear-history">清理本地档案</button></div>
<div class="set-row"><span>重置提醒状态<span class="set-sub">恢复已手动关闭的站点提醒</span></span><button class="mini-btn" type="button" data-action="reset-pill-state">重置</button></div>
<p class="empty-note">v0.1.0 · 非法律意见 · 不记录浏览历史</p>`;
}
