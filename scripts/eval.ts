/**
 * 评测脚本：在标注样本上量化当前长文档流水线的表现（先测量，再重构）。不引入新依赖，用 Node 类型剥离直接跑。
 *
 * 真实评测（会请求 LLM，逐份顺序执行）:
 *   CLAUSEEYE_API_KEY=<key> CLAUSEEYE_BASE_URL=https://api.deepseek.com/v1 CLAUSEEYE_MODEL=deepseek-flash \
 *     node --experimental-strip-types scripts/eval.ts --tag baseline [--only jd,synthetic-1] [--dirs eval/fixtures/synthetic] \
 *       [--thinking enabled|disabled] [--reasoning-effort low|high|max]
 *   --budget N 改写批次预算（estimateTokens 口径，产品默认 4600）；--repeat N 顺序重复整套评测 N 次（默认 1），同一结果文件含全部轮次与 summary（逐轮值/均值/最小/最大）。
 *   --thinking / --reasoning-effort 会改写请求体加入 thinking / reasoning_effort；省略则什么都不发，等同产品现状（deepseek-flash 默认开启思考）。
 *
 * 成本核算：每次 HTTP 响应（含 400 回退重发与重试）都会记录 usage，按 deepseek-flash 价目（USD/百万 token，高峰/非高峰）折算。
 *   覆盖价目: CLAUSEEYE_PRICE='{"hit":0.006,"miss":0.3,"output":1.2,"offPeakFactor":0.5}'（模型不在内置价目表且未覆盖时成本记为未知）。
 *   高峰 = UTC 周一至周五 01:00–04:00、06:00–10:00，其余为非高峰；中国法定节假日实际按非高峰计费但脚本无法识别，会按高峰计，可能高估。
 *   未成功的响应（400/429/网络错误）不计费；成功响应缺 usage 则该文档成本为未知。
 *   每份文档的 httpLog 逐次记录 { at, status, ok, ms }，未成功的再带 bodySnippet（响应正文前 200 字符，不含请求头）。
 *
 * 校验标注（不发网络）：检查 10 类齐全、引文可定位，并打印字数、批次数与每条证据落在哪个批次（可加 --budget N 看更大批次下的布局）:
 *   node --experimental-strip-types scripts/eval.ts --validate [--budget 16000]
 *
 * 自检（不发网络，用桩 fetch 返回 DeepSeek 形态的 usage，走完整评分、成本核算与落盘；成本为桩数据）:
 *   node --experimental-strip-types scripts/eval.ts --dry
 *
 * 样本: eval/fixtures/{synthetic,local}/<id>.txt + <id>.labels.json（local 不入库）。
 * 结果: eval/results/<yyyyMMdd-HHmmss>-<tag>.json（不入库）。
 */
import { registerHooks } from 'node:module';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LlmCall } from '../src/core/index';
import type { ClauseClass } from '../src/core/types';
import type { CallRecord, DocCost, Price } from './eval/cost';
import type { Aggregate, ClassScore, DocLabels, ResolvedLabel } from './eval/score';
import type { MetricKey, MetricStat, RunMetrics } from './eval/summary';

/** src 使用无后缀相对导入；Node 原生解析找不到。入口先补 .ts 再动态加载。 */
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (needsTsSuffix(specifier)) return nextResolve(`${specifier}.ts`, context);
    return nextResolve(specifier, context);
  },
});

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const DEFAULT_DIRS = ['eval/fixtures/synthetic', 'eval/fixtures/local'];
const FORM_TAGS = ['编号密集', '无标题', '中英混排', '嵌套表格', '长条款', '文末风险', '跨章节例外', '附则与附录'];

interface Pipeline {
  analyze: typeof import('../src/core/index').analyze;
  createLlmCall: typeof import('../src/llm/openaiCompat').createLlmCall;
  normalizeText: typeof import('../src/core/normalize').normalizeText;
  batchChunks: typeof import('../src/core/chunk').batchChunks;
  promptVersion: string;
  classOrder: ClauseClass[];
  score: typeof import('./eval/score');
  cost: typeof import('./eval/cost');
  summary: typeof import('./eval/summary');
}

interface Tuning {
  thinking: 'enabled' | 'disabled' | undefined;
  reasoningEffort: 'low' | 'high' | 'max' | undefined;
}

interface Fixture {
  id: string;
  dir: string;
  text: string;
  normalized: string;
  labels: DocLabels;
  resolved: Record<ClauseClass, ResolvedLabel>;
}

interface Args extends Tuning {
  validate: boolean;
  dry: boolean;
  only: string[];
  tag: string | undefined;
  dirs: string[];
  budget: number | undefined;
  repeat: number;
}

interface DocRun extends DocCost {
  id: string;
  dir: string;
  site: string;
  forms: string[];
  reviewed: boolean;
  chars: number;
  error?: string;
  coverage?: { total: number; completed: number; failed: number };
  modelAttempts: number;
  llmMs: number;
  elapsedMs: number;
  firstFindingMs: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
  httpLog: Array<{ at: string; status: number; ok: boolean; ms: number; bodySnippet?: string }>;
  scores: ClassScore[];
  predicted: Array<{ class: ClauseClass; verdict: string; quote?: string; span?: { start: number; end: number } }>;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const pipeline = await loadPipeline();
  const fixtures = loadFixtures(args, pipeline);

  if (args.validate) {
    validate(fixtures, pipeline, args.budget);
    return;
  }

  const baseUrl = process.env.CLAUSEEYE_BASE_URL ?? 'https://api.deepseek.com/v1';
  const model = process.env.CLAUSEEYE_MODEL ?? 'deepseek-flash';
  const apiKey = process.env.CLAUSEEYE_API_KEY ?? '';
  if (!args.dry && apiKey === '') {
    console.error('缺少环境变量 CLAUSEEYE_API_KEY。只想自检脚本时请加 --dry，只校验标注请加 --validate。');
    process.exitCode = 1;
    return;
  }

  const price = pipeline.cost.resolvePrice(model, process.env.CLAUSEEYE_PRICE);
  const recorder = createRecorder(args.dry ? dryFetch : fetch, args);
  const inner = pipeline.createLlmCall({ baseUrl, apiKey, model }, recorder.fetchImpl);
  const startedAt = new Date();
  const runs: Array<{ run: number; startedAt: string; totals: ReturnType<typeof totalsOf>; aggregate: Aggregate; docs: DocRun[] }> = [];
  for (let round = 1; round <= args.repeat; round++) {
    const roundStartedAt = new Date();
    if (args.repeat > 1) console.log(`\n=== 第 ${round}/${args.repeat} 轮 ===`);
    const docs: DocRun[] = [];
    for (const fixture of fixtures) {
      const run = await runDoc(fixture, inner, model, pipeline, recorder, price, args.budget);
      docs.push(run);
      console.log(docLine(run));
    }
    const aggregate = pipeline.score.aggregate(docs.filter((doc) => !doc.error).map((doc) => doc.scores));
    const totals = totalsOf(docs, pipeline);
    runs.push({ run: round, startedAt: roundStartedAt.toISOString(), totals, aggregate, docs });
    if (args.repeat === 1) {
      printSummary(docs, aggregate, totals, pipeline.classOrder);
      printCost(totals, price, args);
    } else {
      console.log(`第 ${round} 轮: ${metricsLine(pipeline.summary.runMetrics(aggregate, totals))}`);
    }
  }

  const summary = pipeline.summary.summarizeRuns(runs.map((item) => pipeline.summary.runMetrics(item.aggregate, item.totals)));
  const tag = args.tag ?? (args.dry ? 'dry' : 'run');
  const report = {
    meta: {
      tag,
      model,
      baseUrlHost: args.dry ? 'dry' : new URL(baseUrl).host,
      promptVersion: pipeline.promptVersion,
      gitHead: git(['rev-parse', '--short', 'HEAD']),
      srcDirty: git(['status', '--porcelain', '--', 'src']) !== '',
      startedAt: startedAt.toISOString(),
      dirs: args.dirs,
      only: args.only,
      thinking: args.thinking ?? null,
      reasoningEffort: args.reasoningEffort ?? null,
      batchBudget: args.budget ?? null,
      repeat: args.repeat,
      price,
    },
    summary,
    runs,
  };
  const file = join(ROOT, 'eval', 'results', `${stamp(startedAt)}-${tag}.json`);
  mkdirSync(join(ROOT, 'eval', 'results'), { recursive: true });
  writeFileSync(file, JSON.stringify(report, null, 2), 'utf8');

  if (args.repeat > 1) {
    printSummaryTable(summary);
    printCost(runs[runs.length - 1].totals, price, args);
  }
  console.log(`结果已写入 ${file}`);
  if (runs.some((item) => item.docs.some((doc) => doc.error))) process.exitCode = 1;
}

async function loadPipeline(): Promise<Pipeline> {
  const [core, llm, norm, chunk, prompts, taxonomy, score, cost, summary] = await Promise.all([
    import('../src/core/index'),
    import('../src/llm/openaiCompat'),
    import('../src/core/normalize'),
    import('../src/core/chunk'),
    import('../src/llm/prompts'),
    import('../src/core/taxonomy'),
    import('./eval/score'),
    import('./eval/cost'),
    import('./eval/summary'),
  ]);
  return {
    analyze: core.analyze,
    createLlmCall: llm.createLlmCall,
    normalizeText: norm.normalizeText,
    batchChunks: chunk.batchChunks,
    promptVersion: prompts.PROMPT_VERSION,
    classOrder: taxonomy.CLASS_ORDER,
    score,
    cost,
    summary,
  };
}

function loadFixtures(args: Args, pipeline: Pipeline): Fixture[] {
  const fixtures: Fixture[] = [];
  const problems: string[] = [];
  for (const dir of args.dirs) {
    const abs = resolve(ROOT, dir);
    if (!existsSync(abs)) {
      console.log(`跳过不存在的目录 ${dir}`);
      continue;
    }
    for (const name of readdirSync(abs).filter((file) => file.endsWith('.labels.json')).sort()) {
      const id = name.slice(0, -'.labels.json'.length);
      if (args.only.length && !args.only.includes(id)) continue;
      try {
        const text = readFileSync(join(abs, `${id}.txt`), 'utf8');
        const normalized = pipeline.normalizeText(text);
        const { labels, resolved } = pipeline.score.parseLabels(JSON.parse(readFileSync(join(abs, name), 'utf8')), normalized);
        const badForms = labels.forms.filter((form) => !FORM_TAGS.includes(form));
        if (badForms.length) throw new Error(`未知 forms: ${badForms.join(', ')}`);
        if (labels.id !== id) throw new Error(`id ${labels.id} 与文件名不一致`);
        fixtures.push({ id, dir, text, normalized, labels, resolved });
      } catch (error) {
        problems.push(`${dir}/${id}: ${errorText(error)}`);
      }
    }
  }
  const missing = args.only.filter((id) => !fixtures.some((fixture) => fixture.id === id) && !problems.some((p) => p.includes(`/${id}:`)));
  if (missing.length) problems.push(`--only 未找到样本: ${missing.join(', ')}`);
  if (problems.length) {
    for (const problem of problems) console.error(`✗ ${problem}`);
    throw new Error(`${problems.length} 个样本有问题`);
  }
  if (fixtures.length === 0) throw new Error('没有可用样本');
  return fixtures;
}

function validate(fixtures: Fixture[], pipeline: Pipeline, budget: number | undefined): void {
  for (const fixture of fixtures) {
    const batches = pipeline.batchChunks(fixture.normalized, budget);
    const unreviewed = fixture.labels.reviewed ? '' : ' · 未复核';
    console.log(`${fixture.dir}/${fixture.id}  chars=${fixture.normalized.length} batches=${batches.length} budget=${budget ?? '默认'} forms=[${fixture.labels.forms.join(',')}]${unreviewed}`);
    for (const cls of pipeline.classOrder) {
      const label = fixture.labels.labels[cls];
      const resolved = fixture.resolved[cls];
      const places = resolved.spans.map((span) => pipeline.score.batchesContaining(batches, span));
      const marks = label.verdict === 'present' ? 'P' : label.verdict === 'denied' ? 'D' : 'N';
      const detail = places.map((hit, index) => `#${index + 1}→批${hit.join('/') || '跨批'}`).join(' ');
      console.log(`  ${cls.padEnd(22)} ${marks}${resolved.exception ? '*' : ' '} ${detail}`);
      if (resolved.exception && places[0].some((index) => places.every((hit) => hit.includes(index)))) {
        console.log(`    ! ${cls}: 授权与例外全部落在同一批次，不构成跨批样本`);
      }
    }
  }
  console.log(`共 ${fixtures.length} 份样本，标注校验通过。`);
}

async function runDoc(
  fixture: Fixture,
  inner: LlmCall,
  model: string,
  pipeline: Pipeline,
  recorder: Recorder,
  price: Price | null,
  budget: number | undefined,
): Promise<DocRun> {
  const started = performance.now();
  const calls = recorder.begin();
  let modelAttempts = 0;
  let llmMs = 0;
  let firstFindingMs: number | null = null;
  const llm: LlmCall = async (args) => {
    modelAttempts++;
    const callStarted = performance.now();
    try {
      return await inner(args);
    } finally {
      llmMs += performance.now() - callStarted;
    }
  };

  const run: DocRun = {
    id: fixture.id,
    dir: fixture.dir,
    site: fixture.labels.site,
    forms: fixture.labels.forms,
    reviewed: fixture.labels.reviewed,
    chars: fixture.normalized.length,
    modelAttempts: 0,
    llmMs: 0,
    elapsedMs: 0,
    firstFindingMs: null,
    promptTokens: null,
    completionTokens: null,
    httpLog: [],
    scores: [],
    predicted: [],
    ...pipeline.cost.docCost([], price),
  };
  try {
    const result = await pipeline.analyze(
      { url: `eval://${fixture.id}`, title: fixture.id, text: fixture.text, source: 'paste' },
      {
        llm,
        model,
        batchBudget: budget,
        onProgress: ({ findings }) => {
          if (findings.length) firstFindingMs ??= Math.round(performance.now() - started);
        },
      },
    );
    run.coverage = result.coverage;
    run.promptTokens = result.usage?.promptTokens ?? null;
    run.completionTokens = result.usage?.completionTokens ?? null;
    run.scores = pipeline.score.scoreDoc(fixture.resolved, result.findings);
    run.predicted = result.findings
      .filter((finding) => finding.verdict === 'present')
      .map(({ class: cls, verdict, quote, span }) => ({ class: cls, verdict, quote, span }));
  } catch (error) {
    run.error = errorText(error);
  }
  run.modelAttempts = modelAttempts;
  run.llmMs = Math.round(llmMs);
  run.elapsedMs = Math.round(performance.now() - started);
  run.firstFindingMs = firstFindingMs;
  Object.assign(run, pipeline.cost.docCost(calls, price));
  run.httpLog = calls.map(({ at, status, ok, ms, bodySnippet }) => ({
    at: at.toISOString(),
    status,
    ok,
    ms,
    ...(bodySnippet === undefined ? {} : { bodySnippet }),
  }));
  return run;
}

function totalsOf(docs: DocRun[], pipeline: Pipeline) {
  const sum = pipeline.score.sumKnown;
  const chars = docs.reduce((total, doc) => total + doc.chars, 0);
  const costUsd = sum(docs.map((doc) => doc.costUsd));
  const hit = sum(docs.map((doc) => doc.tokens.hit));
  const miss = sum(docs.map((doc) => doc.tokens.miss));
  const output = sum(docs.map((doc) => doc.tokens.output));
  const reasoning = sum(docs.map((doc) => doc.tokens.reasoning));
  return {
    docs: docs.length,
    failedDocs: docs.filter((doc) => doc.error).length,
    chars,
    batches: docs.reduce((total, doc) => total + (doc.coverage?.total ?? 0), 0),
    failedBatches: docs.reduce((total, doc) => total + (doc.coverage?.failed ?? 0), 0),
    modelAttempts: docs.reduce((total, doc) => total + doc.modelAttempts, 0),
    promptTokens: sum(docs.map((doc) => doc.promptTokens)),
    completionTokens: sum(docs.map((doc) => doc.completionTokens)),
    elapsedMs: docs.reduce((total, doc) => total + doc.elapsedMs, 0),
    httpCalls: docs.reduce((total, doc) => total + doc.http.calls, 0),
    httpFailed: docs.reduce((total, doc) => total + doc.http.failed, 0),
    peakCalls: docs.reduce((total, doc) => total + doc.peakCalls, 0),
    costUsd,
    avgCostUsdPerDoc: costUsd === null || docs.length === 0 ? null : costUsd / docs.length,
    costUsdPer10kChars: costUsd === null || chars === 0 ? null : (costUsd / chars) * 10_000,
    tokens: { hit, miss, output, reasoning },
    cacheHitRate: rate(hit, miss),
    reasoningShare: reasoning === null || output === null || output === 0 ? null : reasoning / output,
    cacheInfo: docs.every((doc) => doc.cacheInfo),
  };
}

function docLine(run: DocRun): string {
  if (run.error) return `✗ ${run.id}  失败: ${run.error}`;
  const count = (outcome: string) => run.scores.filter((score) => score.outcome === outcome).length;
  const cov = run.coverage ? `批次 ${run.coverage.completed}/${run.coverage.total}${run.coverage.failed ? `(失败${run.coverage.failed})` : ''}` : '';
  const tokens = run.promptTokens === null || run.completionTokens === null ? '未知' : run.promptTokens + run.completionTokens;
  const hitRate = rate(run.tokens.hit, run.tokens.miss);
  const mismatches = run.scores
    .filter((score) => score.outcome === 'FP' || score.outcome === 'FN' || score.falseAlarmOnDenied)
    .map((score) => `${score.falseAlarmOnDenied ? 'FA' : score.outcome}:${score.class}${score.exception ? '*' : ''}`);
  return [
    `${run.id}  ${cov}  调用${run.modelAttempts}  tokens ${tokens}  ${(run.elapsedMs / 1000).toFixed(1)}s`,
    `${usd(run.costUsd)}  缓存命中 ${hitRate === null ? '未知' : pct(hitRate)}`,
    `TP${count('TP')} FP${count('FP')} FN${count('FN')} TN${count('TN')}`,
    mismatches.length ? `错判 ${mismatches.join(' ')}` : '',
  ].filter(Boolean).join('  ·  ');
}

function printCost(totals: ReturnType<typeof totalsOf>, price: Price | null, tuning: Tuning): void {
  console.log('\n成本（USD）');
  console.log(`总成本 ${usd(totals.costUsd)} · 每份均值 ${usd(totals.avgCostUsdPerDoc)} · 每万字 ${usd(totals.costUsdPer10kChars)}`);
  console.log(`缓存命中率 ${totals.cacheHitRate === null ? '未知' : pct(totals.cacheHitRate)} · 推理 token 占输出 ${totals.reasoningShare === null ? '未知' : pct(totals.reasoningShare)} · HTTP ${totals.httpCalls} 次（未成功 ${totals.httpFailed}）`);
  const priceText = price
    ? `hit ${price.hit} / miss ${price.miss} / output ${price.output} / 非高峰系数 ${price.offPeakFactor}`
    : '未知（模型不在价目表且未设置 CLAUSEEYE_PRICE）';
  console.log(`价目 ${priceText} · thinking ${tuning.thinking ?? '未指定(模型默认)'} · reasoning_effort ${tuning.reasoningEffort ?? '未指定'}`);
  if (!totals.cacheInfo) console.log('注意：部分响应没有缓存字段，其输入已全部按未命中计价，成本可能偏高。');
  if (totals.peakCalls > 0) {
    console.log(`注意：${totals.peakCalls} 次调用按高峰价计（UTC 周一至周五 01–04、06–10）。中国法定节假日实际为非高峰，脚本无法识别，若在节假日运行则成本可能高估约一倍。`);
  }
}

function metricsLine(metrics: RunMetrics): string {
  return [
    `召回 ${pct(metrics.recall)}`,
    `精确 ${pct(metrics.precision)}`,
    `denied误报 ${metrics.deniedFalseAlarms ?? '未知'}`,
    `例外 ${pct(metrics.exceptionAccuracy)}`,
    `证据 ${pct(metrics.evidenceHitRate)}`,
    usd(metrics.costUsd),
    `${((metrics.elapsedMs ?? 0) / 1000).toFixed(1)}s`,
    `批次 ${metrics.batches}`,
  ].join(' · ');
}

function printSummaryTable(summary: Record<MetricKey, MetricStat>): void {
  const format: Record<MetricKey, (value: number | null) => string> = {
    recall: pct,
    precision: pct,
    deniedFalseAlarms: (value) => (value === null ? '—' : String(Number(value.toFixed(2)))),
    exceptionAccuracy: pct,
    evidenceHitRate: pct,
    costUsd: usd,
    elapsedMs: (value) => (value === null ? '—' : `${(value / 1000).toFixed(1)}s`),
    batches: (value) => (value === null ? '—' : String(Math.round(value))),
  };
  console.log('\n指标                 均值      最小–最大');
  for (const key of Object.keys(summary) as MetricKey[]) {
    const stat = summary[key];
    const fmt = format[key];
    console.log(`${key.padEnd(20)} ${fmt(stat.mean).padStart(8)}  ${fmt(stat.min)}–${fmt(stat.max)}`);
  }
}

function usd(value: number | null): string {
  return value === null ? '未知' : `$${value.toFixed(4)}`;
}

function rate(hit: number | null, miss: number | null): number | null {
  return hit === null || miss === null || hit + miss === 0 ? null : hit / (hit + miss);
}

function printSummary(docs: DocRun[], agg: Aggregate, totals: ReturnType<typeof totalsOf>, classOrder: ClauseClass[]): void {
  console.log('\n类别            TP  FP  FN  TN   精确率  召回率');
  for (const cls of classOrder) {
    const c = agg.perClass[cls];
    console.log(`${cls.padEnd(22)} ${String(c.tp).padStart(3)} ${String(c.fp).padStart(3)} ${String(c.fn).padStart(3)} ${String(c.tn).padStart(3)}   ${pct(c.precision).padStart(6)}  ${pct(c.recall).padStart(6)}`);
  }
  const o = agg.overall;
  console.log(`${'合计'.padEnd(20)} ${String(o.tp).padStart(3)} ${String(o.fp).padStart(3)} ${String(o.fn).padStart(3)} ${String(o.tn).padStart(3)}   ${pct(o.precision).padStart(6)}  ${pct(o.recall).padStart(6)}`);
  console.log(`denied 误报 ${agg.denied.falseAlarms}/${agg.denied.total} · 例外子集准确率 ${agg.exception.correct}/${agg.exception.total} (${pct(agg.exception.accuracy)}) · 证据命中 ${agg.evidence.hits}/${agg.evidence.truePositives} (${pct(agg.evidence.rate)})`);
  const unknown = (value: number | null) => value ?? '未知';
  const firsts = docs.flatMap((doc) => (doc.firstFindingMs === null ? [] : [doc.firstFindingMs]));
  const firstAvg = firsts.length ? Math.round(firsts.reduce((a, b) => a + b, 0) / firsts.length) : '无';
  console.log(`批次 ${totals.batches}（失败 ${totals.failedBatches}）· 调用 ${totals.modelAttempts} · prompt ${unknown(totals.promptTokens)} · completion ${unknown(totals.completionTokens)} · 总耗时 ${(totals.elapsedMs / 1000).toFixed(1)}s · 首条发现均值 ${firstAvg}ms`);
  if (totals.failedBatches > 0 || totals.failedDocs > 0) console.log('注意：存在失败批次/文档，指标可能偏低。');
}

const DRY_KEYWORDS: Array<[ClauseClass, string]> = [
  ['data_sharing', '共享'],
  ['ai_training', '训练'],
  ['content_license', '授权'],
  ['unilateral_change', '修改'],
  ['auto_renewal', '自动续'],
  ['account_termination', '注销'],
  ['retention_unclear', '保存期限'],
  ['cross_border', '境外'],
  ['dispute_arbitration', '仲裁'],
  ['overbroad_permissions', '通讯录'],
];

/** 桩 fetch：解析请求里的协议片段，对第一处命中关键词的那一行取引文，并返回 DeepSeek 形态的 usage。只用来走通评分与成本链路，不代表任何模型表现或真实花费。 */
const dryFetch: typeof fetch = async (_input, init) => {
  const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
  const user = body.messages[1].content;
  const marker = '<协议片段>\n';
  const text = user.slice(user.indexOf(marker) + marker.length, user.lastIndexOf('\n</协议片段>'));
  const lines = text.split('\n');
  const findings = [];
  for (const [cls, keyword] of DRY_KEYWORDS) {
    const line = lines.find((item) => item.includes(keyword));
    if (!line) continue;
    const from = Math.max(0, line.indexOf(keyword) - 6);
    const quote = line.slice(from, from + 60).trim();
    if (quote.length >= 8) findings.push({ class: cls, verdict: 'present', quote, explain: '桩输出' });
  }
  return Response.json({
    choices: [{ message: { content: JSON.stringify({ findings }) }, finish_reason: 'stop' }],
    usage: {
      prompt_tokens: 1000,
      completion_tokens: 400,
      prompt_cache_hit_tokens: 600,
      prompt_cache_miss_tokens: 400,
      completion_tokens_details: { reasoning_tokens: 300 },
    },
  });
};

interface Recorder {
  fetchImpl: typeof fetch;
  /** 开始记录新一份文档的调用；文档顺序执行，所以直接换掉收集数组即可。 */
  begin(): CallRecord[];
}

function createRecorder(base: typeof fetch, tuning: Tuning): Recorder {
  let sink: CallRecord[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const at = new Date();
    const t0 = performance.now();
    let response: Response;
    try {
      response = await base(input, withTuning(init, tuning));
    } catch (error) {
      sink.push({ at, status: 0, ok: false, ms: Math.round(performance.now() - t0), bodySnippet: errorText(error).slice(0, 200), usage: null });
      throw error;
    }
    const ms = Math.round(performance.now() - t0);
    let usage: unknown = null;
    let text = '';
    try {
      text = await response.clone().text();
      usage = ((JSON.parse(text) as { usage?: unknown } | null)?.usage) ?? null;
    } catch {
      // 非 JSON 响应（如网关错误页）：usage 记为未知。
    }
    sink.push({ at, status: response.status, ok: response.ok, ms, ...(response.ok ? {} : { bodySnippet: text.slice(0, 200) }), usage });
    return response;
  };
  return {
    fetchImpl,
    begin() {
      sink = [];
      return sink;
    },
  };
}

function withTuning(init: RequestInit | undefined, tuning: Tuning): RequestInit | undefined {
  if ((!tuning.thinking && !tuning.reasoningEffort) || typeof init?.body !== 'string') return init;
  const body = JSON.parse(init.body) as Record<string, unknown>;
  if (tuning.thinking) body.thinking = { type: tuning.thinking };
  if (tuning.reasoningEffort) body.reasoning_effort = tuning.reasoningEffort;
  return { ...init, body: JSON.stringify(body) };
}

function parseArgs(argv: string[]): Args {
  const value = (flag: string): string | undefined => {
    const index = argv.indexOf(flag);
    if (index < 0) return undefined;
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) throw new Error(`${flag} 需要一个值`);
    return next;
  };
  const choice = <T extends string>(flag: string, allowed: readonly T[]): T | undefined => {
    const raw = value(flag);
    if (raw === undefined) return undefined;
    if (!(allowed as readonly string[]).includes(raw)) throw new Error(`${flag} 只能是 ${allowed.join('|')}`);
    return raw as T;
  };
  const positiveInt = (flag: string): number | undefined => {
    const raw = value(flag);
    if (raw === undefined) return undefined;
    if (!/^[1-9]\d*$/.test(raw)) throw new Error(`${flag} 需要正整数`);
    return Number(raw);
  };
  const list = (text: string | undefined) => (text ? text.split(',').map((item) => item.trim()).filter(Boolean) : []);
  return {
    validate: argv.includes('--validate'),
    dry: argv.includes('--dry'),
    only: list(value('--only')),
    tag: value('--tag'),
    dirs: value('--dirs') ? list(value('--dirs')) : DEFAULT_DIRS,
    budget: positiveInt('--budget'),
    repeat: positiveInt('--repeat') ?? 1,
    thinking: choice('--thinking', ['enabled', 'disabled']),
    reasoningEffort: choice('--reasoning-effort', ['low', 'high', 'max']),
  };
}

function git(args: string[]): string {
  try {
    return execFileSync('git', args, { encoding: 'utf8', cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return 'unknown';
  }
}

function stamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function pct(value: number | null): string {
  return value === null ? '—' : `${(value * 100).toFixed(1)}%`;
}

function needsTsSuffix(specifier: string): boolean {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return false;
  return !/\.[a-zA-Z0-9]+$/.test(specifier);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

void main().catch((error: unknown) => {
  console.error(errorText(error));
  process.exitCode = 1;
});
