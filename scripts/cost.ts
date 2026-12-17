/**
 * 协议 token 成本实测。不引入新依赖；用 Node 自带的类型剥离直接跑。
 *
 * 真实调用（会抓页面并请求 LLM）:
 *   CLAUSEEYE_API_KEY=<key> CLAUSEEYE_BASE_URL=https://api.deepseek.com/v1 CLAUSEEYE_MODEL=deepseek-chat \
 *     node --experimental-strip-types scripts/cost.ts <url> [url...]
 *
 * 自检（不发网络）:
 *   node --experimental-strip-types scripts/cost.ts --dry
 */
import { registerHooks } from 'node:module';
import type { LlmCall } from '../src/core/index';

/** src 使用无后缀相对导入；Node 原生解析找不到。入口先补 .ts 再动态加载。 */
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (needsTsSuffix(specifier)) return nextResolve(`${specifier}.ts`, context);
    return nextResolve(specifier, context);
  },
});

/** DeepSeek 公开价位。可改常量/占位。单位：人民币 / 百万 token。 */
const PRICE = {
  inputPerMillion: 2,
  outputPerMillion: 8,
};

const DRY_URL = 'https://dry.example/terms';
const REAL_QUOTE = '我们可能将您的个人信息共享给第三方合作伙伴';
const BAD_QUOTE = '本公司有权不经通知单方变更全部条款内容';
const DRY_TEXT = [
  `第一条 ${REAL_QUOTE}用于提供服务。`,
  '第二条 平台可随时修改本协议且您继续使用即视为同意本次变更。',
  '本段仅用于成本脚本自检，不访问网络。',
].join('\n');

interface UrlStat {
  url: string;
  chars: number;
  chunks: number;
  failedBatches: number;
  modelAttempts: number;
  elapsedMs?: number;
  firstFindingMs?: number;
  present: number;
  notMentioned: number;
  promptTokens: number | null;
  completionTokens: number | null;
  droppedQuotes: number;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (!args.dry && args.urls.length === 0) {
    console.error(usage());
    process.exitCode = 1;
    return;
  }

  const baseUrl = process.env.CLAUSEEYE_BASE_URL ?? 'https://api.deepseek.com/v1';
  const model = process.env.CLAUSEEYE_MODEL ?? 'deepseek-chat';
  const apiKey = process.env.CLAUSEEYE_API_KEY ?? '';
  if (!args.dry && apiKey === '') {
    console.error('缺少环境变量 CLAUSEEYE_API_KEY。只想自检脚本时请加 --dry。');
    process.exitCode = 1;
    return;
  }

  const pipeline = await loadPipeline();
  const urls = args.dry ? [DRY_URL] : args.urls;
  const totals = emptyStat('totals');
  let okDocs = 0;
  let failed = 0;

  for (const url of urls) {
    try {
      const stat = await runUrl(url, args.dry, { baseUrl, apiKey, model }, pipeline);
      console.log(JSON.stringify(stat));
      addStat(totals, stat);
      okDocs += 1;
    } catch (error) {
      failed += 1;
      totals.promptTokens = null;
      totals.completionTokens = null;
      console.log(JSON.stringify({ url, error: errorText(error) }));
    }
  }

  printSummary(okDocs, totals);
  if (failed > 0) process.exitCode = 1;
}

interface Pipeline {
  fetchDoc: typeof import('../src/adapters/fetchDoc').fetchDoc;
  normalizeText: typeof import('../src/core/normalize').normalizeText;
  analyze: typeof import('../src/core/index').analyze;
  createLlmCall: typeof import('../src/llm/openaiCompat').createLlmCall;
  validateFindingsPayload: typeof import('../src/llm/openaiCompat').validateFindingsPayload;
  normalizeQuote: typeof import('../src/core/verify').normalizeQuote;
}

async function loadPipeline(): Promise<Pipeline> {
  const [fetchMod, normMod, coreMod, llmMod, verifyMod] = await Promise.all([
    import('../src/adapters/fetchDoc'),
    import('../src/core/normalize'),
    import('../src/core/index'),
    import('../src/llm/openaiCompat'),
    import('../src/core/verify'),
  ]);
  return {
    fetchDoc: fetchMod.fetchDoc,
    normalizeText: normMod.normalizeText,
    analyze: coreMod.analyze,
    createLlmCall: llmMod.createLlmCall,
    validateFindingsPayload: llmMod.validateFindingsPayload,
    normalizeQuote: verifyMod.normalizeQuote,
  };
}

interface RunCfg {
  baseUrl: string;
  apiKey: string;
  model: string;
}

async function runUrl(url: string, dry: boolean, cfg: RunCfg, pipeline: Pipeline): Promise<UrlStat> {
  const started = performance.now();
  const loaded = dry ? { title: '干跑用户协议', text: DRY_TEXT } : await loadLive(url, pipeline);
  const normalized = pipeline.normalizeText(loaded.text);
  let droppedQuotes = 0;
  let modelAttempts = 0;
  let firstFindingMs: number | undefined;
  const inner: LlmCall = dry
    ? dryLlm
    : pipeline.createLlmCall({ baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model });
  const llm: LlmCall = async (args) => {
    modelAttempts++;
    const response = await inner(args);
    const marker = '\n<协议片段>\n';
    const user = `\n${args.user}`;
    const body = user.slice(user.indexOf(marker) + marker.length, -'\n</协议片段>'.length);
    for (const finding of pipeline.validateFindingsPayload(response.json)) {
      if (finding.verdict !== 'present') continue;
      const quote = pipeline.normalizeQuote(finding.quote ?? '');
      if (quote.length < 8 || !body.includes(quote)) droppedQuotes++;
    }
    return response;
  };

  const result = await pipeline.analyze(
    { url, title: loaded.title, text: loaded.text, source: 'fetch' },
    {
      llm, model: dry ? 'dry-stub' : cfg.model,
      onProgress: ({ findings }) => {
        if (findings.length) firstFindingMs ??= Math.round(performance.now() - started);
      },
    },
  );

  let present = 0;
  let notMentioned = 0;
  for (const finding of result.findings) {
    if (finding.verdict === 'present') present += 1;
    else notMentioned += 1;
  }

  return {
    url,
    chars: normalized.length,
    chunks: result.coverage?.total ?? 0,
    failedBatches: result.coverage?.failed ?? 0,
    modelAttempts,
    elapsedMs: Math.round(performance.now() - started),
    firstFindingMs,
    present,
    notMentioned: result.coverage?.failed ? 0 : notMentioned,
    promptTokens: result.usage?.promptTokens ?? null,
    completionTokens: result.usage?.completionTokens ?? null,
    droppedQuotes,
  };
}

async function loadLive(url: string, pipeline: Pipeline): Promise<{ title: string; text: string }> {
  const fetched = await pipeline.fetchDoc(url);
  if (!fetched.ok || typeof fetched.text !== 'string') {
    throw new Error(fetched.reason ?? 'fetch-failed');
  }
  return { title: fetched.title ?? '', text: fetched.text };
}

const dryLlm: LlmCall = async () => ({
  json: {
    findings: [
      {
        class: 'data_sharing',
        verdict: 'present',
        quote: REAL_QUOTE,
        explain: '把个人信息交给第三方',
      },
      {
        class: 'unilateral_change',
        verdict: 'present',
        quote: BAD_QUOTE,
        explain: '改写引文应被丢弃',
      },
    ],
  },
  usage: { promptTokens: 100, completionTokens: 40 },
});

function printSummary(docs: number, totals: UrlStat): void {
  console.log(`合计 ${docs} 份 · chars ${totals.chars} · chunks ${totals.chunks} · failedBatches ${totals.failedBatches} · modelAttempts ${totals.modelAttempts} · present ${totals.present} · notMentioned ${totals.notMentioned} · promptTokens ${totals.promptTokens ?? '未知'} · completionTokens ${totals.completionTokens ?? '未知'} · droppedQuotes ${totals.droppedQuotes}`);
  if (docs === 0 || totals.promptTokens === null || totals.completionTokens === null) {
    console.log('估算成本未知：没有完整的 token 用量。');
    return;
  }
  const cost = estimateCny(totals.promptTokens, totals.completionTokens);
  const perThousand = (cost / docs) * 1000;
  const note = `输入 ¥${PRICE.inputPerMillion}/百万 token、输出 ¥${PRICE.outputPerMillion}/百万 token，可改常量/占位`;
  console.log(`估算成本 ¥${cost.toFixed(6)}（${note}）`);
  console.log(`按每千份协议外推（未命中缓存）¥${perThousand.toFixed(6)}`);
}

function estimateCny(promptTokens: number, completionTokens: number): number {
  return (
    (promptTokens * PRICE.inputPerMillion + completionTokens * PRICE.outputPerMillion) / 1_000_000
  );
}

function emptyStat(url: string): UrlStat {
  return {
    url,
    chars: 0,
    chunks: 0,
    failedBatches: 0,
    modelAttempts: 0,
    present: 0,
    notMentioned: 0,
    promptTokens: 0,
    completionTokens: 0,
    droppedQuotes: 0,
  };
}

function addStat(target: UrlStat, item: UrlStat): void {
  target.chars += item.chars;
  target.chunks += item.chunks;
  target.failedBatches += item.failedBatches;
  target.modelAttempts += item.modelAttempts;
  target.present += item.present;
  target.notMentioned += item.notMentioned;
  target.promptTokens = target.promptTokens === null || item.promptTokens === null ? null : target.promptTokens + item.promptTokens;
  target.completionTokens = target.completionTokens === null || item.completionTokens === null ? null : target.completionTokens + item.completionTokens;
  target.droppedQuotes += item.droppedQuotes;
}

function parseArgs(argv: string[]): { dry: boolean; urls: string[] } {
  return {
    dry: argv.includes('--dry'),
    urls: argv.filter((arg) => arg !== '--dry'),
  };
}

function needsTsSuffix(specifier: string): boolean {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return false;
  return !/\.[a-zA-Z0-9]+$/.test(specifier);
}

function usage(): string {
  return [
    '用法: CLAUSEEYE_API_KEY=<key> CLAUSEEYE_BASE_URL=https://api.deepseek.com/v1 CLAUSEEYE_MODEL=deepseek-chat node --experimental-strip-types scripts/cost.ts <url> [url...]',
    '自检: node --experimental-strip-types scripts/cost.ts --dry',
  ].join('\n');
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

void main().catch((error: unknown) => {
  console.error(errorText(error));
  process.exitCode = 1;
});
