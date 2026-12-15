export function emptyHtml(): string {
  return `<div class="center">
  <h3>这页没找到协议</h3>
  <p>协议可能在登录后、弹窗里，或只是一张图。可以把正文贴进来。</p>
  <div class="row">
    <button class="btn line" type="button" data-action="paste-focus">粘贴文本</button>
    <button class="btn line is-muted" type="button" disabled>截图识别<span class="v2">v2</span></button>
  </div>
  <label class="field paste"><span>协议正文</span><textarea id="paste-box" name="paste" spellcheck="false"></textarea></label>
  <button class="btn primary" type="button" data-action="paste-submit">解析这段文本</button>
</div>`;
}
