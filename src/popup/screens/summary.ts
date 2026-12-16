import { html, nothing, type TemplateResult } from 'lit-html';
import { TAXONOMY } from '../../core/taxonomy';
import type { Finding } from '../../core/types';
import type { Settings } from '../../storage/settings';
import { lampKind, lampLabel, lampOf, lampShape, verdictCounts } from '../format';
import type { LastPayload } from '../payload';

export function summaryHtml(payload: LastPayload, settings: Settings): TemplateResult {
  const counts = verdictCounts(payload.result.findings);
  const name = payload.serviceName || payload.docTitle || '这页';
  const focus = new Set(settings.focus);
  const rows = payload.result.findings
    .filter((finding) => finding.verdict === 'present')
    .slice(0, 5)
    .map((finding) => findingRow(finding, focus.has(finding.class)));

  return html`<div class="docs"><span><b>${name}</b>${payload.docTitle && payload.docTitle !== name ? ` · ${payload.docTitle}` : nothing}</span></div>
<p class="verdict">${payload.result.headline}</p>
<p class="verdict-sub">${counts.present} 类有提及，${counts.absent} 类未提及</p>
${rows}
<button class="expand" type="button" data-action="go-check"><span class="chev" aria-hidden="true">▸</span> 全部 10 类检查（${counts.absent} 未提及）</button>
<p class="empty-note">点任意一条看原文引文。「未提及」= 协议里没找到对应条款，不代表没有。</p>`;
}

function findingRow(finding: Finding, focused: boolean): TemplateResult {
  const lamp = lampOf(finding);
  const tag = focused ? html`<span class="f-tag">已关注</span>` : nothing;
  return html`<button class="finding" type="button" data-action="go-detail" data-cls="${finding.class}">${lampShape(lamp, 'lamp')}<span class="f-text">${TAXONOMY[finding.class].zh}${tag}</span><span class="f-meta ${lampKind(lamp)}">${lampLabel(lamp)}</span></button>`;
}
