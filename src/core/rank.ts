import { CLASS_ORDER, TAXONOMY } from './taxonomy';
import type { ClauseClass, Finding } from './types';

const CLASS_INDEX = new Map(CLASS_ORDER.map((cls, index) => [cls, index]));

/**
 * present 在前：severity 降序；同级时 focus 中的类置前，并保持它们在输入里的相对顺序；
 * 同级其余项按 CLASS_ORDER。not_mentioned 按 CLASS_ORDER 放在最后。
 */
export function rankFindings(findings: Finding[], focus: ClauseClass[] = []): Finding[] {
  const focusSet = new Set(focus);
  const present = findings
    .map((finding, index) => ({ finding, index }))
    .filter((item) => item.finding.verdict === 'present');
  const absent = findings
    .map((finding, index) => ({ finding, index }))
    .filter((item) => item.finding.verdict !== 'present');

  present.sort((a, b) => {
    const severityDelta = (b.finding.severity ?? 0) - (a.finding.severity ?? 0);
    if (severityDelta !== 0) return severityDelta;
    const aFocus = focusSet.has(a.finding.class);
    const bFocus = focusSet.has(b.finding.class);
    if (aFocus !== bFocus) return aFocus ? -1 : 1;
    if (aFocus && bFocus) return a.index - b.index;
    return classIndex(a.finding.class) - classIndex(b.finding.class);
  });

  absent.sort((a, b) => {
    const orderDelta = classIndex(a.finding.class) - classIndex(b.finding.class);
    return orderDelta !== 0 ? orderDelta : a.index - b.index;
  });

  return [...present, ...absent].map((item) => item.finding);
}

/** 取前 5 条 present；present 不足 3 条时全部返回（可以是空数组）。 */
export function summaryFindings(ranked: Finding[]): Finding[] {
  const present = ranked.filter((finding) => finding.verdict === 'present');
  if (present.length < 3) return present;
  return present.slice(0, 5);
}

/** 最高 severity 的 present 用分类中文名；全是 not_mentioned 时给固定句。 */
export function headlineOf(findings: Finding[]): string {
  let top: Finding | undefined;
  for (const finding of findings) {
    if (finding.verdict !== 'present') continue;
    if (!top || (finding.severity ?? 0) > (top.severity ?? 0)) top = finding;
  }
  if (!top) return '未发现明显风险条款';
  return TAXONOMY[top.class].zh;
}

function classIndex(cls: ClauseClass): number {
  return CLASS_INDEX.get(cls) ?? CLASS_ORDER.length;
}
