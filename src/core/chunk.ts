/** 半开区间 [start, end)，偏移相对于传入的已 normalize 文本。 */
export interface Chunk {
  start: number;
  end: number;
  text: string;
}

const MAX_CHARS = 2000;
/** 句号仍切不开时允许的单块上限（验收：≤ 2100）。 */
const HARD_CAP = 2100;

const SECTION_MARKERS: Array<[RegExp, number]> = [
  [/^(?:第[一二三四五六七八九十百\d]+[章条]|[一二三四五六七八九十]+、)/, 0],
  [/^[（(][一二三四五六七八九十]+[）)]/, 1],
  [/^\d+(?:\.\d+)*(?=$|[.、\s])/, 2],
  [/^[（(]\d+[）)]/, 4],
  [/^【[^】]+】/, 5],
];

function sectionMarker(line: string): { level: number; title: string } | undefined {
  for (const [pattern, base] of SECTION_MARKERS) {
    const match = pattern.exec(line);
    if (!match) continue;
    const marker = match[0];
    if (base === 2 && /^\d+$/.test(marker) && !/^[.、)]/.test(line.slice(marker.length))) continue;
    const level = base === 2 ? Math.min(4, base + marker.split('.').length - 1) : base;
    return { level, title: (base === 5 ? marker : line.split(/[。；;！？!?]/, 1)[0]).slice(0, 80) };
  }
}

interface Unit {
  start: number;
  end: number;
  /** 条款边界：不能并进上一块。 */
  breakBefore: boolean;
}

/**
 * 按条款边界切块。调用方须先 normalize；本函数不改写字符。
 * 仅行首条款标记另起一块，行内引用保留在原句中；
 * 块内合并到 ≤ 2000 字，超长先按「。」切，仍超长再硬切。
 */
export function chunk(text: string): Chunk[] {
  if (text.length === 0) return [];
  return chunkRanges(text).map((range) => ({
    start: range.start,
    end: range.end,
    text: text.slice(range.start, range.end),
  }));
}

function chunkRanges(text: string): Unit[] {
  return mergeUnits(collectUnits(text));
}

const BATCH_BODY_BUDGET = 4600;
const CONTEXT_TAIL = 100;

export interface Batch extends Chunk {
  heading?: string;
}

interface Section {
  start: number;
  end: number;
  headingEnd: number;
  level: number;
  title: string;
  children: Section[];
}

function sectionTree(text: string): Section {
  const root: Section = { start: 0, end: text.length, headingEnd: 0, level: -1, title: '', children: [] };
  const stack = [root];
  for (const match of text.matchAll(/[^\n]+(?:\n|$)/g)) {
    const marker = sectionMarker(match[0].trim());
    if (!marker) continue;
    const start = match.index;
    while (stack.at(-1)!.level >= marker.level) stack.pop()!.end = start;
    const section: Section = {
      ...marker, start, end: text.length, headingEnd: start + match[0].length, children: [],
    };
    stack.at(-1)!.children.push(section);
    stack.push(section);
  }
  return root;
}

interface BatchUnit {
  start: number;
  end: number;
  context: string[];
  continuation: boolean;
}

function batchUnits(text: string, budget: number): BatchUnit[] {
  const units: BatchUnit[] = [];
  function visit(section: Section, ancestors: string[]): void {
    const { start, end, headingEnd, title, children } = section;
    if (start === end) return;
    if (estimateTokens(text.slice(start, end)) <= budget) {
      units.push({ start, end, context: ancestors, continuation: false });
      return;
    }

    const introEnd = children[0]?.start ?? end;
    const path = title ? [...ancestors, title] : ancestors;
    const lead = children.length ? text.slice(headingEnd, introEnd).trim().split(/\n+/).at(-1)?.trim() : undefined;
    for (const piece of chunkRanges(text.slice(start, introEnd))) {
      units.push({
        start: start + piece.start,
        end: start + piece.end,
        context: piece.start ? path : ancestors,
        continuation: piece.start > 0,
      });
    }
    const childContext = lead && lead.length <= 240 && /[:：]$/.test(lead) ? [...path, lead] : path;
    for (const child of children) visit(child, childContext);
  }
  visit(sectionTree(text), []);
  return units;
}

export function batchChunks(text: string, budget = BATCH_BODY_BUDGET): Batch[] {
  const batches: Batch[] = [];
  for (const piece of batchUnits(text, budget)) {
    const previous = batches.at(-1);
    if (previous && estimateTokens(text.slice(previous.start, piece.end)) <= budget) {
      previous.end = piece.end;
      previous.text = text.slice(previous.start, piece.end);
      continue;
    }
    let first = previous && piece.continuation ? Math.max(previous.start, piece.start - CONTEXT_TAIL) : piece.start;
    if (first < piece.start && /[\uDC00-\uDFFF]/.test(text[first])) first++;
    const batch: Batch = { start: first, end: piece.end, text: text.slice(first, piece.end) };
    if (piece.context.length) batch.heading = piece.context.join('\n');
    batches.push(batch);
  }
  return batches;
}

function estimateTokens(text: string): number {
  let weight = 0;
  for (let i = 0; i < text.length; i++) weight += text.charCodeAt(i) < 128 ? 1 : 2;
  return weight;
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

  appendSized(body, lineStart, lineEnd, sectionMarker(body.trimStart()) !== undefined, units);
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
      let take = remaining <= HARD_CAP ? remaining : MAX_CHARS;
      if (take < remaining && /[\uDC00-\uDFFF]/.test(fragment[cursor + take])) take--;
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

function mergeUnits(units: Unit[]): Unit[] {
  const merged: Unit[] = [];
  let current: Unit | null = null;
  for (const unit of units) {
    if (!current) {
      current = { ...unit };
      continue;
    }
    const combined = current.end - current.start + (unit.end - unit.start);
    if (!unit.breakBefore && combined <= MAX_CHARS) {
      current.end = unit.end;
      continue;
    }
    merged.push(current);
    current = { ...unit };
  }
  if (current) merged.push(current);
  return merged;
}
