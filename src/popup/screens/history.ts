import { html, type TemplateResult } from 'lit-html';
import type { Lamp } from '../../core/types';
import type { HistoryEntry } from '../../storage/history';
import { lampShape } from '../format';

export function historyHtml(entries: HistoryEntry[]): TemplateResult {
  if (entries.length === 0) {
    return html`<div class="sect">我签过的</div><p class="empty-note">还没有解析记录。本地档案只留你点过解析的站。</p>`;
  }
  return html`<div class="sect">我签过的</div>${entries.map(historyRow)}<p class="empty-note">本地档案：不登录也能看。不记录浏览历史。</p>`;
}

function historyRow(entry: HistoryEntry): TemplateResult {
  const points = entry.lampCounts.red + entry.lampCounts.amber + entry.lampCounts.green;
  const when = entry.at.slice(0, 10);
  const name = entry.docTitle ? `${entry.host} · ${entry.docTitle}` : entry.host;
  return html`<button class="hitem" type="button" data-action="open-history" data-host="${entry.host}" data-doc-url="${entry.docUrl ?? ''}">${lampShape(worstLamp(entry.lampCounts), 'lamp')}<span class="h-main"><span class="name">${name}</span><span class="sub">${entry.headline}</span></span><span class="meta">${when}<br>${points} 条要点</span></button>`;
}

function worstLamp(counts: HistoryEntry['lampCounts']): Lamp | undefined {
  if (counts.red > 0) return 'red';
  if (counts.amber > 0) return 'amber';
  if (counts.green > 0) return 'green';
  return undefined;
}
