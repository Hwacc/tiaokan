import { buildUserPrompt, PROMPT_VERSION, SYSTEM_PROMPT } from '../llm/prompts';
import { LlmResponseError, validateFindingsPayload } from '../llm/openaiCompat';
import { batchChunks, type Batch } from './chunk';
import { sha256Hex } from './hash';
import { mergeFindings } from './merge';
import { normalizeText } from './normalize';
import { headlineOf, rankFindings } from './rank';
import type { AnalysisProgress, ClauseClass, Finding, RawDoc, Result } from './types';
import { normalizeQuote } from './verify';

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
  batchBudget?: number;
  onProgress?: (progress: AnalysisProgress) => void;
}

const CHUNK_CONCURRENCY = 3;
export const TAXONOMY_VERSION = 'v1';

interface ChunkOutcome {
  findings: Finding[];
  error?: string;
  usage: Array<Result['usage']>;
}

export async function analyze(doc: RawDoc, deps: AnalyzeDeps): Promise<Result> {
  const normalized = normalizeText(doc.text);
  if (!normalized) throw new Error('empty agreement');
  const docHash = await sha256Hex(normalized);
  const chunks = batchChunks(normalized, deps.batchBudget);
  const docId = deps.docId ?? docHash.slice(0, 12);
  const coverage = { total: chunks.length, completed: 0, failed: 0 };
  const found: Finding[] = [];
  deps.onProgress?.({ ...coverage, findings: [] });

  const outcomes = await mapLimit(chunks, CHUNK_CONCURRENCY, async (piece) => {
    const outcome = await runChunk(piece, deps.llm, docId);
    if (outcome.error === undefined) coverage.completed++;
    else coverage.failed++;
    found.push(...outcome.findings);
    if (deps.onProgress) {
      const interim = rankFindings(mergeFindings(found, docId), deps.focus);
      deps.onProgress({ ...coverage, findings: interim.filter((finding) => finding.verdict === 'present').slice(0, 5) });
    }
    return outcome;
  });

  if (coverage.failed === coverage.total && found.length === 0) {
    throw new Error('all chunks failed: ' + outcomes.map((item) => item.error).join('; '));
  }

  const merged = mergeFindings(outcomes.flatMap((item) => item.findings), docId);
  const ranked = rankFindings(merged, deps.focus);
  const result: Result = {
    schemaVersion: 1,
    docHash,
    taxonomyVersion: TAXONOMY_VERSION,
    promptVersion: PROMPT_VERSION,
    model: deps.model ?? '',
    headline: coverage.failed ? '扫描不完整' : headlineOf(ranked),
    findings: ranked,
    coverage,
    createdAt: new Date().toISOString(),
  };
  const usage = combinedUsage(outcomes);
  if (usage) result.usage = usage;
  return result;
}

async function runChunk(
  piece: Batch,
  llm: LlmCall,
  docId: string,
): Promise<ChunkOutcome> {
  const args = { system: SYSTEM_PROMPT, user: buildUserPrompt(piece.text, piece.heading) };
  const usage: ChunkOutcome['usage'] = [];
  let lastError = 'invalid findings';
  let findings: Finding[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    let responseReceived = false;
    try {
      const response = await llm(args);
      responseReceived = true;
      usage.push(response.usage);
      const candidates = validateFindingsPayload(response.json, true)
        .filter((finding) => finding.verdict === 'present');
      const verified = candidates.flatMap((finding) => {
        const quote = normalizeQuote(finding.quote ?? '');
        const offset = quote.length >= 8 ? piece.text.indexOf(quote) : -1;
        if (offset < 0) return [];
        const start = piece.start + offset;
        return [{ ...finding, docId, quote, span: { start, end: start + quote.length } }];
      });
      if (verified.length === candidates.length) return { findings: verified, usage };
      findings = findings.concat(verified);
      lastError = 'unverified quote';
    } catch (error) {
      if (!responseReceived) usage.push(error instanceof LlmResponseError ? error.usage : undefined);
      lastError = errorText(error);
    }
  }
  return { findings, error: lastError, usage };
}

function combinedUsage(outcomes: ChunkOutcome[]): Result['usage'] | undefined {
  const attempts = outcomes.flatMap((item) => item.usage);
  if (attempts.length === 0) return undefined;

  let promptTokens = 0;
  let completionTokens = 0;
  for (const usage of attempts) {
    if (!usage) return undefined;
    promptTokens += usage.promptTokens;
    completionTokens += usage.completionTokens;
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
