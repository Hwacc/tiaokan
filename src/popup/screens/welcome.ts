import { html, type TemplateResult } from 'lit-html';
import type { Settings } from '../../storage/settings';
import { byokFields } from '../format';

export function welcomeHtml(settings: Settings, hostGranted: boolean): TemplateResult {
  return html`<div class="welcome">
  <div class="w-head">
    <span class="mark">条</span>
    <div>
      <h1>欢迎使用条看</h1>
      <p>注册 / 登录前，先看清《用户协议》《隐私政策》里放弃了什么。</p>
    </div>
  </div>

  <section class="w-card">
    <h2>为什么需要「读取所有网站上的数据」</h2>
    <p>条看要在你打开注册 / 登录页时自动找到页面上的协议链接；你点开解析时，再读取那份协议的正文。这需要站点访问权限。</p>
    <p>Chrome 对这项权限只有固定措辞，弹窗会显示为「读取和更改您在所有网站上的所有数据」。条看实际只会做两件事：</p>
    <ul>
      <li>在注册 / 登录页识别协议链接；</li>
      <li>读取你选择解析的那份协议正文。</li>
    </ul>
    <p class="w-safe">不记录浏览历史，不上传页面内容；API key 只存在这台电脑。</p>
  </section>

  <section class="w-card">
    <h2>1 · 站点访问权限</h2>
    ${hostGranted
      ? html`<p class="status ok">✓ 已授权。打开注册 / 登录页时，右下角会出现条看提醒。</p>`
      : html`<p>点击下方按钮后，Chrome 会弹出权限提示，请选择「允许」。</p>`}
  </section>

  <section class="w-card">
    <h2>2 · 自带 API key<span class="w-optional">可稍后填</span></h2>
    <p>用你自己的 OpenAI-compatible 接口，只在你点开解析时调用。稍后也可以在设置里测试连接。</p>
    ${byokFields(settings)}
  </section>

  <div class="w-actions">
    <button class="btn primary" type="button" data-action="welcome-start">
      ${hostGranted ? '保存设置' : '授权并开启 →'}
    </button>
  </div>
</div>`;
}
