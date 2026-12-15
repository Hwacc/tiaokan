/** 半开区间 [start, end)，偏移相对于传入的已 normalize 文本。 */
export interface Chunk {
  start: number;
  end: number;
  text: string;
}

const MAX_CHARS = 2000;
/** 句号仍切不开时允许的单块上限（验收：≤ 2100）。 */
const HARD_CAP = 2100;

const BOUNDARY_RE =
  /^(?:第[一二三四五六七八九十百]+条|【[^】]*】|\d+[.、]|[一二三四五六七八九十]+、)/;

interface Unit {
  start: number;
  end: number;
  /** 条款边界：不能并进上一块。 */
  breakBefore: boolean;
}

/**
 * 按条款边界切块。调用方须先 normalize；本函数不改写字符。
 * 行内遇到「第…条 / 【…】」，或行首遇到编号、中文序号，则另起一块；
 * 块内合并到 ≤ 2000 字，超长先按「。」切，仍超长再硬切。
 */
export function chunk(text: string): Chunk[] {
  if (text.length === 0) return [];
  return mergeUnits(collectUnits(text)).map((range) => ({
    start: range.start,
    end: range.end,
    text: text.slice(range.start, range.end),
  }));
}

function collectUnits(text: string): Unit[] {
  const units: Unit[] = [];
  let lineStart = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i !== text.length && text[i] !== '\n') continue;
    const bodyEnd = i;
    const lineEnd = i < text.length ? i + 1 : i;
    pushLine(text, lineStart, bodyEnd, lineEnd, units);
    if (i === text.length) break;
    lineStart = lineEnd;
  }
  return units;
}

function pushLine(
  text: string,
  lineStart: number,
  bodyEnd: number,
  lineEnd: number,
  units: Unit[],
): void {
  const body = text.slice(lineStart, bodyEnd);
  if (body.length === 0) {
    if (lineEnd > lineStart) units.push({ start: lineStart, end: lineEnd, breakBefore: false });
    return;
  }

  const starts = boundaryIndexes(body);
  for (let s = 0; s < starts.length; s++) {
    const relStart = starts[s];
    const relEnd = s + 1 < starts.length ? starts[s + 1] : body.length;
    const fragment = body.slice(relStart, relEnd);
    const absStart = lineStart + relStart;
    const absEnd = s === starts.length - 1 ? lineEnd : lineStart + relEnd;
    appendSized(fragment, absStart, absEnd, BOUNDARY_RE.test(fragment), units);
  }
}

function boundaryIndexes(body: string): number[] {
  const indexes = [0];
  const re = /【[^】]*】|第[一二三四五六七八九十百]+条/g;
  for (let match = re.exec(body); match; match = re.exec(body)) {
    if (match.index > 0) indexes.push(match.index);
  }
  return indexes;
}

function appendSized(
  fragment: string,
  absStart: number,
  absEnd: number,
  breakBefore: boolean,
  units: Unit[],
): void {
  if (fragment.length <= MAX_CHARS) {
    units.push({ start: absStart, end: absEnd, breakBefore });
    return;
  }

  let offset = 0;
  let first = true;
  while (offset < fragment.length) {
    const periodAt = fragment.indexOf('。', offset);
    const sentenceEnd = periodAt === -1 ? fragment.length : periodAt + 1;
    let cursor = offset;
    while (cursor < sentenceEnd) {
      const remaining = sentenceEnd - cursor;
      const take = remaining <= HARD_CAP ? remaining : MAX_CHARS;
      const pieceEnd = cursor + take;
      units.push({
        start: absStart + cursor,
        end: pieceEnd === fragment.length ? absEnd : absStart + pieceEnd,
        breakBefore: first && breakBefore,
      });
      first = false;
      cursor = pieceEnd;
    }
    offset = sentenceEnd;
  }
}

function mergeUnits(units: Unit[]): Array<{ start: number; end: number }> {
  const merged: Array<{ start: number; end: number }> = [];
  let current: { start: number; end: number } | null = null;
  for (const unit of units) {
    if (!current) {
      current = { start: unit.start, end: unit.end };
      continue;
    }
    const combined = current.end - current.start + (unit.end - unit.start);
    if (!unit.breakBefore && combined <= MAX_CHARS) {
      current.end = unit.end;
      continue;
    }
    merged.push(current);
    current = { start: unit.start, end: unit.end };
  }
  if (current) merged.push(current);
  return merged;
}
