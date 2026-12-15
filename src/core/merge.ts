import { CLASS_ORDER } from './taxonomy';
import type { Finding } from './types';

/**
 * 把各块 findings 收成恰好 10 条，顺序为 CLASS_ORDER。
 * 同类多条 present：severity 最高，同级取 quote 更长者；没有 present 则补 not_mentioned。
 * 不修改入参数组或对象。
 */
export function mergeFindings(all: Finding[], docId: string): Finding[] {
  const byClass = new Map<Finding['class'], Finding[]>();
  for (const finding of all) {
    const list = byClass.get(finding.class);
    if (list) list.push(finding);
    else byClass.set(finding.class, [finding]);
  }

  return CLASS_ORDER.map((cls) => {
    const present = (byClass.get(cls) ?? []).filter((finding) => finding.verdict === 'present');
    if (present.length === 0) {
      return { class: cls, verdict: 'not_mentioned' as const, docId };
    }
    let best = present[0];
    for (let i = 1; i < present.length; i++) best = preferPresent(best, present[i]);
    return { ...best };
  });
}

/** severity 高者胜出；同级取更长 quote；仍相同则保留先出现的。 */
function preferPresent(current: Finding, next: Finding): Finding {
  const severityDelta = (next.severity ?? 0) - (current.severity ?? 0);
  if (severityDelta > 0) return next;
  if (severityDelta < 0) return current;
  const quoteDelta = (next.quote?.length ?? 0) - (current.quote?.length ?? 0);
  return quoteDelta > 0 ? next : current;
}
