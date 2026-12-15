import { TAXONOMY } from '../../core/taxonomy';
import type { ClauseClass, Result } from '../../core/types';
import { escapeHtml, lampKind, lampLabel, lampOf, markedQuote } from '../format';

export function detailHtml(
  result: Result,
  cls: ClauseClass,
  contexts: Record<string, string> = {},
): string {
  const finding = result.findings.find((item) => item.class === cls);
  const name = TAXONOMY[cls].zh;
  const lamp = finding ? lampOf(finding) : undefined;
  const word = lampLabel(lamp);
  const lampLine = word ? `${word} · ${name}` : name;
  const explain = finding?.explain || '协议里出现了这类条款。';
  return `<button class="back" type="button" data-action="back">← 返回</button>
<div class="detail-lamp ${lampKind(lamp)}">● ${escapeHtml(lampLine)}</div>
<p class="detail-title">${escapeHtml(name)}</p>
<blockquote>${markedQuote(finding?.quote ?? '', contexts[cls])}</blockquote>
<p class="why"><b>为什么算风险：</b>${escapeHtml(explain)}</p>
<div class="fb"><span>这条对你判断有用吗？</span>
  <button class="btn" type="button" data-action="feed" data-vote="up" data-cls="${cls}">👍 有用</button>
  <button class="btn" type="button" data-action="feed" data-vote="down" data-cls="${cls}">👎 判错了</button>
</div>`;
}
