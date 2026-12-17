import { html, type TemplateResult } from 'lit-html';

/** 右下角 pill。色板：纸 / 墨 / 墨靛，暗色走 prefers-color-scheme。 */
export function pillHtml(count: number): TemplateResult {
  return html`<div class="pill" role="button" tabindex="0">
  <span class="mark" aria-hidden="true">条</span>
  <span class="name">条目</span>
  <span class="meta" data-count>· ${count} 份协议</span>
  <button class="close" type="button" aria-label="关闭">×</button>
</div>`;
}

export const PILL_CSS = `
:host {
  all: initial;
  position: fixed;
  right: 16px;
  bottom: 16px;
  z-index: 2147483647;
  display: inline-block;
  width: max-content;
  height: max-content;
}
.stack { position: relative; display: inline-block; }
.pill {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  box-sizing: border-box;
  margin: 0;
  padding: 7px 12px 7px 10px;
  border: 1px solid #E4E2DC;
  border-radius: 999px;
  background: #FAF9F6;
  color: #14161A;
  box-shadow: 0 4px 16px rgba(20, 22, 26, 0.14);
  font: 600 12px/1.2 Inter, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  cursor: pointer;
  user-select: none;
  white-space: nowrap;
}
.pill:focus-visible { outline: 2px solid #24406B; outline-offset: 2px; }
.mark {
  width: 16px;
  height: 16px;
  border-radius: 5px;
  background: #24406B;
  color: #FFFFFF;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  font-weight: 700;
  flex: none;
}
.name { font-weight: 600; }
.meta { color: #767469; font-weight: 500; }
.close {
  position: absolute;
  top: -7px;
  right: -4px;
  width: 18px;
  height: 18px;
  margin: 0;
  padding: 0;
  border: 1px solid #E4E2DC;
  border-radius: 999px;
  background: #FAF9F6;
  color: #14161A;
  font: 600 12px/16px Inter, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  cursor: pointer;
}
.hint {
  position: absolute;
  right: 0;
  bottom: calc(100% + 8px);
  box-sizing: border-box;
  max-width: 240px;
  margin: 0;
  padding: 6px 10px;
  border: 1px solid #E4E2DC;
  border-radius: 8px;
  background: #FAF9F6;
  color: #14161A;
  box-shadow: 0 4px 16px rgba(20, 22, 26, 0.14);
  font: 500 12px/1.4 Inter, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  white-space: nowrap;
  pointer-events: none;
}
.hint[hidden] { display: none !important; }
@media (prefers-color-scheme: dark) {
  .pill {
    background: #14161C;
    color: #E8EAED;
    border-color: #2A2E37;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45);
  }
  .pill:focus-visible { outline-color: #8FA9D6; }
  .mark { background: #8FA9D6; color: #14161C; }
  .meta { color: #8E909A; }
  .close {
    background: #14161C;
    color: #E8EAED;
    border-color: #2A2E37;
  }
  .hint {
    background: #14161C;
    color: #E8EAED;
    border-color: #2A2E37;
  }
}
`;
