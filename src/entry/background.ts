import { pickLegalLinks } from '../adapters/legalLinks';
import { hasHostPermission, injectIntoOpenTabs, syncContentScript } from '../adapters/permissions';
import { renderDocInTab } from '../adapters/renderDoc';
import {
  analyzeLinks,
  analyzeText,
  buildContexts,
  type AnalyzeLinkOutcome,
  type AnalyzeLinksDeps,
} from '../adapters/runAnalyze';
import type { Result } from '../core/types';
import { createLlmCall } from '../llm/openaiCompat';
import type { LastPayload } from '../popup/payload';
import { addHistory, type HistoryEntry } from '../storage/history';
import { loadSettings, type Settings } from '../storage/settings';

const MENU_ID = 'clause-eye-read';
const BADGE_COLOR = '#24406B';

interface PageAnchors {
  anchors: { text: string; href: string }[];
  title: string;
  url: string;
}

type AnalyzeResponse =
  | { ok: true; payload: LastPayload }
  | Extract<AnalyzeLinkOutcome, { ok: false }>
  | { ok: false; error: 'no-key' };

type PageAnalysisResponse = AnalyzeResponse | { ok: true; payload: unknown; cached: true };
const pendingAnalyses = new Map<string, Promise<PageAnalysisResponse>>();

chrome.runtime.onInstalled.addListener((details) => {
  chrome.contextMenus.create(
    { id: MENU_ID, contexts: ['page'], title: '用条目读这页' },
    () => {
      void chrome.runtime.lastError;
    },
  );
  keepScripts();
  if (details.reason === 'install') void openWelcome();
});

chrome.runtime.onStartup.addListener(() => {
  keepScripts();
  void syncPermissionBadge();
});

chrome.permissions.onAdded.addListener(() => {
  keepScripts();
  void syncPermissionBadge();
});

chrome.permissions.onRemoved.addListener(() => {
  keepScripts();
  void syncPermissionBadge();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || tab?.id == null) return;
  void readThisPage(tab.id);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  void onMessage(message, sender)
    .then(sendResponse)
    .catch((error: unknown) => {
      console.warn('[clause-eye]', error);
      sendResponse({ ok: false, error: 'no-llm' });
    });
  return true;
});

function keepScripts(): void {
  void (async () => {
    await syncContentScript();
    await injectIntoOpenTabs();
  })().catch((error: unknown) => {
    console.warn('[clause-eye]', error);
  });
}

/** 首次安装：未授权时自动打开欢迎页（说明权限用途 + 填 key + 一键授权），并在工具栏挂角标。 */
async function openWelcome(): Promise<void> {
  await syncPermissionBadge();
  if (await hasHostPermission()) return;
  try {
    await chrome.tabs.create({ url: chrome.runtime.getURL('popup/index.html?welcome=1') });
  } catch (error) {
    console.warn('[clause-eye]', error);
  }
}

/** 未授权时全局角标提醒；授权后清掉全局角标（单标签的协议角标仍由 content script 管）。 */
async function syncPermissionBadge(): Promise<void> {
  try {
    if (await hasHostPermission()) {
      await chrome.action.setBadgeText({ text: '' });
      await chrome.action.setTitle({ title: '条目' });
      return;
    }
    await chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
    await chrome.action.setBadgeText({ text: '1' });
    await chrome.action.setTitle({ title: '条目 · 点开完成设置' });
  } catch (error) {
    console.warn('[clause-eye]', error);
  }
}

/**
 * 注入到页面里收集锚点。executeScript 会把函数体序列化过去，
 * 这里不能引用本模块的任何绑定。
 */
function collectLinksInPage(): PageAnchors {
  const anchors = [...document.querySelectorAll('a')].map((anchor) => ({
    text: (anchor.innerText || '').trim(),
    href: anchor.href,
  }));
  return { anchors, title: document.title, url: location.href };
}

async function readThisPage(tabId: number): Promise<void> {
  let collected: PageAnchors | null = null;
  try {
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId },
      func: collectLinksInPage,
    });
    collected = readCollected(injected?.result);
  } catch (error) {
    console.warn('[clause-eye]', error);
  }

  const docUrl = collected && pickLegalLinks(collected.anchors)[0];
  if (!collected || !docUrl) {
    await markNoAgreement(tabId);
    return;
  }

  const outcome = await analyzePage(docUrl, { url: collected.url, title: collected.title });
  if (!outcome.ok) console.warn('[clause-eye]', outcome.error);
}

async function onMessage(message: unknown, sender: chrome.runtime.MessageSender): Promise<unknown> {
  if (!message || typeof message !== 'object') return { ok: false };
  const body = message as Record<string, unknown>;
  const tabId = sender.tab?.id;

  switch (body.type) {
    case 'SET_BADGE':
      await setBadge(typeof body.n === 'number' ? body.n : 0, tabId);
      return { ok: true };
    case 'PILL_CLICKED':
      return openPopup();
    case 'PILL_DISMISSED':
      return { ok: true };
    case 'ANALYZE': {
      const docUrl = readString(body.docUrl);
      if (!/^https?:\/\//i.test(docUrl)) return { ok: false, error: 'no-docs' };
      return reusePageAnalysis(docUrl, {
        url: readString(body.url),
        title: readString(body.title),
      }, import.meta.env.MODE === 'development' && body.diagnose === true);
    }
    case 'ANALYZE_TEXT':
      return analyzePasted(readString(body.text), {
        url: readString(body.url),
        title: readString(body.title),
      });
    case 'GET_LAST':
      return readLast(readString(body.host), readString(body.docUrl));
    default:
      return { ok: false };
  }
}

async function setBadge(n: number, tabId: number | undefined): Promise<void> {
  if (tabId == null) return;
  const shown = Number.isFinite(n) && n > 0;
  if (shown) await chrome.action.setBadgeBackgroundColor({ tabId, color: BADGE_COLOR });
  await chrome.action.setBadgeText({ tabId, text: shown ? String(n) : '' });
  await chrome.action.setTitle({
    tabId,
    title: shown ? `条目 · 这页有 ${n} 份协议 · 点开看` : '条目',
  });
}

async function openPopup(): Promise<{ ok: boolean }> {
  try {
    await chrome.action.openPopup();
    return { ok: true };
  } catch (error) {
    console.warn('[clause-eye]', error);
    return { ok: false };
  }
}

async function analyzePage(
  docUrl: string,
  page: { url: string; title: string },
  diagnose = false,
): Promise<AnalyzeResponse> {
  const ready = await readyDeps();
  if (!ready.ok) return ready;
  const outcome = await analyzeLinks([docUrl], { ...ready.deps, diagnose });
  return storeOutcome(page, outcome, docUrl);
}

function reusePageAnalysis(
  docUrl: string,
  page: { url: string; title: string },
  diagnose: boolean,
): Promise<PageAnalysisResponse> {
  const host = hostOf(page.url);
  const key = reportKey(host, docUrl);
  const pending = pendingAnalyses.get(key);
  if (pending) return pending;

  const task = (async (): Promise<PageAnalysisResponse> => {
    const cached = await readLast(host, docUrl);
    if (cached.ok) return { ...cached, cached: true };
    return analyzePage(docUrl, page, diagnose);
  })().finally(() => pendingAnalyses.delete(key));
  pendingAnalyses.set(key, task);
  return task;
}

async function analyzePasted(
  text: string,
  page: { url: string; title: string },
): Promise<AnalyzeResponse> {
  const ready = await readyDeps();
  if (!ready.ok) return ready;
  return storeOutcome(page, await analyzeText(text, page.url, page.title, ready.deps));
}

async function readyDeps(): Promise<{ ok: true; deps: AnalyzeLinksDeps } | { ok: false; error: 'no-key' }> {
  const settings = await loadSettings();
  if (!settings.apiKey.trim()) return { ok: false, error: 'no-key' };
  return { ok: true, deps: depsFrom(settings) };
}

function depsFrom(settings: Settings): AnalyzeLinksDeps {
  return {
    llm: createLlmCall({
      baseUrl: settings.baseUrl,
      apiKey: settings.apiKey,
      model: settings.model,
    }),
    focus: settings.focus,
    model: settings.model,
    renderImpl: renderDocInTab,
  };
}

async function storeOutcome(
  page: { url: string; title: string },
  outcome: AnalyzeLinkOutcome,
  docUrl?: string,
): Promise<AnalyzeResponse> {
  if (!outcome.ok) return outcome;
  const host = hostOf(page.url);
  const payload: LastPayload = {
    result: outcome.result,
    docUrl: outcome.docUrl,
    docTitle: outcome.docTitle,
    contexts: buildContexts(outcome.result, outcome.text),
  };
  await chrome.storage.local.set(docUrl
    ? { [reportKey(host, docUrl)]: payload, [`last:${host}`]: payload }
    : { [`last:${host}`]: payload });
  await addHistory({ ...historyEntry(host, page, outcome.result), docUrl, docTitle: outcome.docTitle });
  return { ok: true, payload };
}

function reportKey(host: string, docUrl: string): string {
  return `report:${host}:${docUrl}`;
}

async function readLast(host: string, docUrl: string): Promise<{ ok: true; payload: unknown } | { ok: false }> {
  if (!host) return { ok: false };
  const key = `last:${host}`;
  const report = docUrl ? reportKey(host, docUrl) : key;
  const data = await chrome.storage.local.get([report]);
  const payload = data[report];
  if (payload == null) return { ok: false };
  return { ok: true, payload };
}

async function markNoAgreement(tabId: number): Promise<void> {
  await chrome.action.setBadgeBackgroundColor({ tabId, color: BADGE_COLOR });
  await chrome.action.setBadgeText({ tabId, text: '!' });
  await chrome.action.setTitle({ tabId, title: '这页没找到协议' });
}

function historyEntry(
  host: string,
  page: { url: string; title: string },
  result: Result,
): HistoryEntry {
  return {
    host,
    title: page.title,
    url: page.url,
    docHash: result.docHash,
    headline: result.headline,
    lampCounts: lampCountsOf(result),
    at: new Date().toISOString(),
  };
}

function lampCountsOf(result: Result): HistoryEntry['lampCounts'] {
  const counts = { red: 0, amber: 0, green: 0 };
  for (const finding of result.findings) {
    if (finding.verdict !== 'present') continue;
    if (finding.lamp === 'red' || finding.lamp === 'amber' || finding.lamp === 'green') {
      counts[finding.lamp] += 1;
    }
  }
  return counts;
}

function hostOf(url: string): string {
  try {
    const host = new URL(url).hostname;
    if (host) return host;
  } catch {
    // 不是绝对地址时用原文做 key。
  }
  return url || 'unknown';
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function readCollected(value: unknown): PageAnchors | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.anchors)) return null;
  const anchors = raw.anchors.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const anchor = item as Record<string, unknown>;
    if (typeof anchor.href !== 'string') return [];
    return [{ text: typeof anchor.text === 'string' ? anchor.text : '', href: anchor.href }];
  });
  return {
    anchors,
    title: typeof raw.title === 'string' ? raw.title : '',
    url: typeof raw.url === 'string' ? raw.url : '',
  };
}
