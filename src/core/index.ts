import { buildUserPrompt, SYSTEM_PROMPT } from '../llm/prompts';
import { validateFindingsPayload } from '../llm/openaiCompat';
import { chunk } from './chunk';
import { sha256Hex } from './hash';
import { mergeFindings } from './merge';
import { normalizeText } from './normalize';
import { headlineOf, rankFindings } from './rank';
import type { ClauseClass, Finding, RawDoc, Result } from './types';
import { verifyFinding } from './verify';

export interface LlmCall {
  (args: { system: string; user: string }): Promise<{
    json: unknown;
    usage?: { promptTokens: number; completionTokens: number };
  }>;
}

export interface AnalyzeDeps {
  llm: LlmCall;
  focus?: ClauseClass[];
  docId?: string;
  model?: string;
}

const CHUNK_CONCURRENCY = 3;

interface ChunkHit {
  ok: true;
  findings: Finding[];
  usage?: { promptTokens: number; completionTokens: number };
}

interface ChunkMiss {
  ok: false;
  error: unknown;
}

type ChunkOutcome = ChunkHit | ChunkMiss;

/**
 * 规范化后切块，最多 3 路调用注入的 llm。
 * 单块 llm 抛错再试 1 次（同参数），两次都失败则跳过；全部失败才抛错。
 * quote 校验失败的条目丢掉。
 */
export async function analyze(doc: RawDoc, deps: AnalyzeDeps): Promise<Result> {
  const normalized = normalizeText(doc.text);
  const docHash = await sha256Hex(normalized);
  const chunks = chunk(normalized);
  const docId = deps.docId ?? docHash.slice(0, 12);

  const outcomes = await mapLimit(chunks, CHUNK_CONCURRENCY, (piece) =>
    runChunk(piece.text, deps.llm, normalized, docId),
  );

  const failures = outcomes.filter((item): item is ChunkMiss => !item.ok);
  if (chunks.length > 0 && failures.length === chunks.length) {
    throw new Error('all chunks failed: ' + failures.map((item) => errorText(item.error)).join('; '));
  }

  const merged = mergeFindings(
    outcomes.flatMap((item) => (item.ok ? item.findings : [])),
    docId,
  );
  const ranked = rankFindings(merged, deps.focus);
  const result: Result = {
    schemaVersion: 1,
    docHash,
    taxonomyVersion: 'v1',
    promptVersion: 'v1',
    model: deps.model ?? '',
    headline: headlineOf(ranked),
    findings: ranked,
    createdAt: new Date().toISOString(),
  };
  const usage = combinedUsage(outcomes);
  if (usage) result.usage = usage;
  return result;
}

async function runChunk(
  text: string,
  llm: LlmCall,
  normalized: string,
  docId: string,
): Promise<ChunkOutcome> {
  const args = { system: SYSTEM_PROMPT, user: buildUserPrompt(text) };
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { json, usage } = await llm(args);
      const findings = validateFindingsPayload(json)
        .map((finding) => verifyFinding({ ...finding, docId }, normalized))
        .filter((finding): finding is Finding => finding !== null);
      return usage ? { ok: true, findings, usage } : { ok: true, findings };
    } catch (error) {
      lastError = error;
    }
  }
  return { ok: false, error: lastError };
}

/** 成功块都带 usage 才累加；任一块没带则整段省略。失败块不计入。 */
function combinedUsage(outcomes: ChunkOutcome[]): Result['usage'] | undefined {
  const hits = outcomes.filter((item): item is ChunkHit => item.ok);
  if (hits.length === 0) return undefined;

  let promptTokens = 0;
  let completionTokens = 0;
  for (const hit of hits) {
    if (!hit.usage) return undefined;
    promptTokens += hit.usage.promptTokens;
    completionTokens += hit.usage.completionTokens;
  }
  return { promptTokens, completionTokens };
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export * from './types';
