import { html, type TemplateResult } from 'lit-html';
import { keyed } from 'lit-html/directives/keyed.js';
import { ref } from 'lit-html/directives/ref.js';
import { TAXONOMY } from '../../core/taxonomy';
import type { ClauseClass, Result } from '../../core/types';
import { lampKind, lampLabel, lampOf, markedQuote } from '../format';

let quoteObserver: ResizeObserver | undefined;

function observeQuote(container?: Element): void {
  quoteObserver?.disconnect();
  quoteObserver = undefined;
  const viewport = container?.querySelector<HTMLElement>('.quote-viewport');
  const text = viewport?.firstElementChild;
  const button = container?.querySelector('button');
  if (!viewport || !text || !button) return;

  quoteObserver = new ResizeObserver(() => {
    if (!viewport.classList.contains('expanded')) {
      button.hidden = viewport.scrollHeight <= viewport.clientHeight;
    }
  });
  quoteObserver.observe(viewport);
  quoteObserver.observe(text);
}

function toggleQuote(event: Event): void {
  const button = event.currentTarget;
  if (!(button instanceof HTMLButtonElement)) return;
  const viewport = button.parentElement?.querySelector('.quote-viewport');
  if (!viewport) return;
  const expanded = viewport.classList.toggle('expanded');
  button.setAttribute('aria-expanded', String(expanded));
  button.textContent = expanded ? '折叠原文' : '展开原文';
}

export function detailHtml(
  result: Result,
  cls: ClauseClass,
  contexts: Record<string, string> = {},
): TemplateResult {
  const finding = result.findings.find((item) => item.class === cls);
  const name = TAXONOMY[cls].zh;
  const lamp = finding ? lampOf(finding) : undefined;
  const word = lampLabel(lamp);
  const lampLine = word ? `${word} · ${name}` : name;
  const explain = finding?.explain || '协议里出现了这类条款。';
  return html`<button class="back" type="button" data-action="back">← 返回</button>
<div class="detail-lamp ${lampKind(lamp)}">● ${lampLine}</div>
<p class="detail-title">${name}</p>
${keyed(`${result.docHash}:${cls}`, html`<div ${ref(observeQuote)}>
  <blockquote><div class="quote-viewport" id="detail-quote"><div>${markedQuote(finding?.quote ?? '', contexts[cls])}</div></div></blockquote>
  <button class="back" type="button" aria-controls="detail-quote" aria-expanded="false" hidden @click=${toggleQuote}>展开原文</button>
</div>`)}
<p class="why"><b>为什么算风险：</b>${explain}</p>
<div class="fb"><span>这条对你判断有用吗？</span>
  <button class="btn" type="button" data-action="feed" data-vote="up" data-cls="${cls}">👍 有用</button>
  <button class="btn" type="button" data-action="feed" data-vote="down" data-cls="${cls}">👎 判错了</button>
</div>`;
}
