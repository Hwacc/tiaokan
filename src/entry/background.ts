import { pickLegalLinks } from '../adapters/legalLinks';
import { injectIntoOpenTabs, syncContentScript } from '../adapters/permissions';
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
import { addHistory, type HistoryEntry } from '../storage/history';
import { loadSettings, type Settings } from '../storage/settings';

const MENU_ID = 'tiaokan-read';
const BADGE_COLOR = '#24406B';

interface PageAnchors {
  anchors: { text: string; href: string }[];
  title: string;
  url: string;
}

type AnalyzeResponse =
  | { ok: true; result: Result }
  | { ok: false; error: 'no-key' | 'no-docs' | 'no-llm' };

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create(
    { id: MENU_ID, contexts: ['page'], title: '用条看读这页' },
    () => {
      void chrome.runtime.lastError;
    },
  );
  keepScripts();
});

chrome.runtime.onStartup.addListener(() => {
  keepScripts();
});

chrome.permissions.onAdded.addListener(() => {
  keepScripts();
});

chrome.permissions.onRemoved.addListener(() => {
  keepScripts();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || tab?.id == null) return;
  void readThisPage(tab.id);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  void onMessage(message, sender)
    .then(sendResponse)
    .catch((error: unknown) => {
      console.warn('[tiaokan]', error);
      sendResponse({ ok: false, error: 'no-llm' });
    });
  return true;
});

function keepScripts(): void {
  void (async () => {
    await syncContentScript();
    await injectIntoOpenTabs();
  })().catch((error: unknown) => {
    console.warn('[tiaokan]', error);
  });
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
    console.warn('[tiaokan]', error);
  }

  const links = collected ? pickLegalLinks(collected.anchors) : [];
  if (!collected || links.length === 0) {
    await markNoAgreement(tabId);
    return;
  }

  const outcome = await analyzePage(links, { url: collected.url, title: collected.title });
  if (!outcome.ok) console.warn('[tiaokan]', outcome.error);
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
    case 'ANALYZE':
      return analyzePage(readLinks(body.links), {
        url: readString(body.url),
        title: readString(body.title),
      });
    case 'ANALYZE_TEXT':
      return analyzePasted(readString(body.text), {
        url: readString(body.url),
        title: readString(body.title),
      });
    case 'GET_LAST':
      return readLast(readString(body.host));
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
    title: shown ? `条看 · 这页有 ${n} 份协议 · 点开看` : '条看',
  });
}

async function openPopup(): Promise<{ ok: boolean }> {
  try {
    await chrome.action.openPopup();
    return { ok: true };
  } catch (error) {
    console.warn('[tiaokan]', error);
    return { ok: false };
  }
}

async function analyzePage(
  links: string[],
  page: { url: string; title: string },
): Promise<AnalyzeResponse> {
  const ready = await readyDeps();
  if (!ready.ok) return ready;
  return storeOutcome(page, await analyzeLinks(links, ready.deps));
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
): Promise<AnalyzeResponse> {
  if (!outcome.ok) return outcome;
  const host = hostOf(page.url);
  const contexts = buildContexts(outcome.result, outcome.text);
  await chrome.storage.local.set({
    [`last:${host}`]: {
      result: outcome.result,
      docUrl: outcome.docUrl,
      docTitle: outcome.docTitle,
      contexts,
    },
  });
  await addHistory(historyEntry(host, page, outcome.result));
  return { ok: true, result: outcome.result };
}

async function readLast(host: string): Promise<{ ok: true; payload: unknown } | { ok: false }> {
  if (!host) return { ok: false };
  const key = `last:${host}`;
  const data = await chrome.storage.local.get([key]);
  const payload = data[key];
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

function readLinks(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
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
