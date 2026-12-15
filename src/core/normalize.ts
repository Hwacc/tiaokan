/** 统一空白、全半角与零宽字符。quote 校验一律与这份结果比对。 */
export function normalizeText(s: string): string {
  return s.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '')
          .replace(/[\t\f\v ]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}
