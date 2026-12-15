import { CLASS_ORDER, TAXONOMY } from '../../core/taxonomy';
import type { Finding, Result } from '../../core/types';
import { escapeHtml, lampOf, lampShape } from '../format';

export function checkHtml(result: Result): string {
  const rows = rowsOf(result).map((finding) => checkRow(finding)).join('');
  return `<button class="back" type="button" data-action="back">← 返回</button>
<p class="sub-title">全部 10 类检查</p>
${rows}
<p class="empty-note">每条都能展开看原文引文；「未提及」= 协议里没找到对应条款（不代表没有）。</p>`;
}

function rowsOf(result: Result): Finding[] {
  if (result.findings.length === CLASS_ORDER.length) return result.findings;
  const byClass = new Map(result.findings.map((finding) => [finding.class, finding]));
  return CLASS_ORDER.map(
    (cls) => byClass.get(cls) ?? { class: cls, verdict: 'not_mentioned' as const, docId: result.docHash },
  );
}

function checkRow(finding: Finding): string {
  const name = escapeHtml(TAXONOMY[finding.class].zh);
  if (finding.verdict !== 'present') {
    return `<div class="ck" data-verdict="not_mentioned"><span class="dot none" aria-hidden="true"></span><span class="ck-name">${name}</span><span class="st no">未提及</span></div>`;
  }
  return `<button class="ck" type="button" data-action="go-detail" data-cls="${finding.class}" data-verdict="present">${lampShape(lampOf(finding), 'dot')}<span class="ck-name">${name}</span><span class="st yes">有</span></button>`;
}
