import { analyze, type LlmCall } from '../core/index';
import type { AnalysisProgress, ClauseClass, Finding, RawDoc, Result } from '../core/types';
import { normalizeText } from '../core/normalize';
import { sha256Hex } from '../core/hash';
import { headlineOf, rankFindings } from '../core/rank';
import { fetchDoc, type FetchDocResult } from './fetchDoc';

export interface AnalyzeLinksDeps {
  llm: LlmCall;
  focus?: ClauseClass[];
  model?: string;
  fetchImpl?: typeof fetch;
  /** fetch 拿不到正文（JS 壳页 / SPA）时的兜底：真浏览器渲染后再读文本。 */
  renderImpl?: (url: string) => Promise<FetchDocResult>;
  diagnose?: boolean;
  readReport?: (docHash: string) => Promise<Result | undefined>;
  onProgress?: (progress: AnalysisProgress) => void;
  readInline?: (url: string) => Promise<FetchDocResult>;
}

interface DocReadFailure {
  fetch: string;
  render?: string;
}

export type AnalyzeLinkOutcome =
  | {
      ok: true;
      docUrl: string;
      docTitle: string;
      result: Result;
      linkCount: number;
      /** 送进 analyze 的正文。background 用它算 contexts，避免再抓一次。 */
      text: string;
      cached?: true;
    }
  | { ok: false; error: 'no-docs'; attempts?: DocReadFailure[] }
  | { ok: false; error: 'no-llm' };

const MAX_LINKS = 3;
const FETCH_CONCURRENCY = 2;
const CONTEXT_PAD = 200;

interface FetchedDoc {
  url: string;
  title: string;
  text: string;
}

type DocRead = { doc: FetchedDoc } | { failure: DocReadFailure };

/** 最多抓 3 条，并发 2。成功的里面取正文最长的一份做主文档。 */
export async function analyzeLinks(links: string[], deps: AnalyzeLinksDeps): Promise<AnalyzeLinkOutcome> {
  const targets = links.slice(0, MAX_LINKS);
  if (targets.length === 0) return { ok: false, error: 'no-docs' };

  const fetched = await mapLimit(targets, FETCH_CONCURRENCY, (url) => fetchOne(url, deps));
  const best = longest(fetched.flatMap((item) => 'doc' in item ? [item.doc] : []));
  if (!best) {
    const attempts = fetched.flatMap((item) => 'failure' in item ? [item.failure] : []);
    return deps.diagnose ? { ok: false, error: 'no-docs', attempts } : { ok: false, error: 'no-docs' };
  }

  return runAnalyze(
    { url: best.url, title: best.title, text: best.text, source: 'fetch' },
    deps,
    targets.length,
  );
}

export async function analyzeText(
  text: string,
  url: string,
  title: string,
  deps: AnalyzeLinksDeps,
): Promise<AnalyzeLinkOutcome> {
  return runAnalyze({ url, title, text, source: 'paste' }, deps, 0);
}

/** 只给 present 的类留上下文：有 span 时取前后各 200 字，否则退回 quote。 */
export function buildContexts(result: Result, docText: string): Record<string, string> {
  const normalized = normalizeText(docText);
  const contexts: Record<string, string> = {};
  for (const finding of result.findings) {
    if (finding.verdict !== 'present') continue;
    const context = contextOf(finding, normalized);
    if (context) contexts[finding.class] = context;
  }
  return contexts;
}

async function runAnalyze(doc: RawDoc, deps: AnalyzeLinksDeps, linkCount: number): Promise<AnalyzeLinkOutcome> {
  try {
    if (deps.readReport) {
      const cached = await deps.readReport(await sha256Hex(normalizeText(doc.text)));
      if (cached) {
        const findings = rankFindings(cached.findings, deps.focus);
        const result = { ...cached, findings, headline: headlineOf(findings) };
        return { ok: true, docUrl: doc.url, docTitle: doc.title, result, linkCount, text: doc.text, cached: true };
      }
    }
    const result = await analyze(doc, {
      llm: deps.llm,
      focus: deps.focus,
      model: deps.model,
      onProgress: deps.onProgress,
    });
    return {
      ok: true,
      docUrl: doc.url,
      docTitle: doc.title,
      result,
      linkCount,
      text: doc.text,
    };
  } catch (error) {
    console.warn('[clause-eye]', error);
    return { ok: false, error: 'no-llm' };
  }
}

async function fetchOne(url: string, deps: AnalyzeLinksDeps): Promise<DocRead> {
  if (deps.readInline) {
    const inline = await deps.readInline(url);
    if (inline.ok && inline.text) return { doc: { url, title: inline.title ?? url, text: inline.text } };
    return { failure: { fetch: readFailure(inline.reason) } };
  }
  const hit = deps.fetchImpl ? await fetchDoc(url, deps.fetchImpl) : await fetchDoc(url);
  if (hit.ok && hit.text) {
    const title = hit.title?.trim() || url;
    return { doc: { url, title, text: hit.text } };
  }
  const failure: DocReadFailure = { fetch: readFailure(hit.reason) };
  if (!deps.renderImpl) return { failure };
  const rendered = await deps.renderImpl(url);
  if (!rendered.ok || !rendered.text) return { failure: { ...failure, render: readFailure(rendered.reason) } };
  const title = rendered.title?.trim() || url;
  return { doc: { url, title, text: rendered.text } };
}

function readFailure(reason: string | undefined): string {
  if (!reason) return 'unavailable';
  if (/^http-\d{3}$/.test(reason)) return reason;
  if (reason === 'timeout' || reason === 'non-html' || reason === 'too-short' || reason === 'no-tab') return reason;
  if (reason === 'missing-inline' || reason === 'unsupported-charset') return reason;
  if (reason.startsWith('network:')) return 'network';
  if (reason.startsWith('render:')) return 'render-error';
  return 'unavailable';
}

function longest(docs: FetchedDoc[]): FetchedDoc | null {
  let best: FetchedDoc | null = null;
  for (const doc of docs) {
    if (!best || doc.text.length > best.text.length) best = doc;
  }
  return best;
}

function contextOf(finding: Finding, normalized: string): string | undefined {
  const span = finding.span;
  if (span && Number.isFinite(span.start) && Number.isFinite(span.end) && span.end >= span.start) {
    const start = Math.max(0, span.start - CONTEXT_PAD);
    const end = Math.min(normalized.length, span.end + CONTEXT_PAD);
    return normalized.slice(start, end);
  }
  return finding.quote || undefined;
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
