import { TAXONOMY } from '../../core/taxonomy';
import type { Finding } from '../../core/types';
import type { Settings } from '../../storage/settings';
import { escapeHtml, lampKind, lampLabel, lampOf, lampShape, verdictCounts } from '../format';
import type { LastPayload } from '../payload';

export function summaryHtml(payload: LastPayload, settings: Settings): string {
  const counts = verdictCounts(payload.result.findings);
  const name = payload.serviceName || payload.docTitle || '这页';
  const copies = payload.linkCount && payload.linkCount > 0 ? `${payload.linkCount} 份协议 ▾` : '协议 ▾';
  const focus = new Set(settings.focus);
  const rows = payload.result.findings
    .filter((finding) => finding.verdict === 'present')
    .slice(0, 5)
    .map((finding) => findingRow(finding, focus.has(finding.class)))
    .join('');

  return `<div class="docs"><span><b>${escapeHtml(name)}</b> · 注册页</span><span class="sel">${copies}</span></div>
<p class="verdict">${escapeHtml(payload.result.headline)}</p>
<p class="verdict-sub">${counts.present} 类有提及，${counts.absent} 类未提及</p>
${rows}
<button class="expand" type="button" data-action="go-check"><span class="chev" aria-hidden="true">▸</span> 全部 10 类检查（${counts.absent} 未提及）</button>
<p class="empty-note">点任意一条看原文引文。「未提及」= 协议里没找到对应条款，不代表没有。</p>`;
}

function findingRow(finding: Finding, focused: boolean): string {
  const lamp = lampOf(finding);
  const tag = focused ? '<span class="f-tag">已关注</span>' : '';
  return `<button class="finding" type="button" data-action="go-detail" data-cls="${finding.class}">${lampShape(lamp, 'lamp')}<span class="f-text">${escapeHtml(TAXONOMY[finding.class].zh)}${tag}</span><span class="f-meta ${lampKind(lamp)}">${lampLabel(lamp)}</span></button>`;
}
