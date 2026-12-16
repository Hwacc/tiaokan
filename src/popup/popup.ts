import { pickLegalLinks, type AnchorLike } from '../adapters/legalLinks';
import { CLASS_ORDER } from '../core/taxonomy';
import type { ClauseClass, Result } from '../core/types';
import { createLlmCall } from '../llm/openaiCompat';
import { clearHistory, listHistory, type HistoryEntry } from '../storage/history';
import { resetPillState } from '../storage/pillState';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type Settings } from '../storage/settings';
import { demoHistory, demoPayload } from './demo';
import { escapeHtml } from './format';
import type { LastPayload } from './payload';
import { checkHtml } from './screens/check';
import { detailHtml } from './screens/detail';
import { emptyHtml } from './screens/empty';
import { historyHtml } from './screens/history';
import { loadingHtml } from './screens/loading';
import { onboardHtml } from './screens/onboard';
import { settingsHtml } from './screens/settings';
import { summaryHtml } from './screens/summary';

const HOST_ORIGIN = '*://*/*';
const CLASS_SET = new Set<string>(CLASS_ORDER);

type Screen =
  | 'summary'
  | 'check'
  | 'detail'
  | 'loading'
  | 'empty'
  | 'onboard'
  | 'history'
  | 'settings'
  | 'gate';

interface View {
  screen: Screen;
  settings: Settings;
  payload: LastPayload | null;
  detailCls: ClauseClass | null;
  detailFrom: 'summary' | 'check';
  host: string;
  url: string;
  title: string;
  serviceName: string;
  tabId: number | null;
  linkCount: number;
  history: HistoryEntry[];
  error: string;
  notice: string;
  home: Screen;
}

const state: View = {
  screen: 'loading',
  settings: { ...DEFAULT_SETTINGS, focus: [] },
  payload: null,
  detailCls: null,
  detailFrom: 'summary',
  host: '',
  url: '',
  title: '',
  serviceName: '这页',
  tabId: null,
  linkCount: 0,
  history: [],
  error: '',
  notice: '',
  home: 'gate',
};

let analyzeToken = 0;

function isDemo(): boolean {
  return new URLSearchParams(location.search).get('demo') === '1';
}

function extensionReady(): boolean {
  return typeof chrome !== 'undefined' && typeof chrome.runtime?.sendMessage === 'function';
}

function isClauseClass(value: string | undefined): value is ClauseClass {
  return !!value && CLASS_SET.has(value);
}

function boot(): void {
  document.body.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const actionEl = target.closest('[data-action]');
    if (!(actionEl instanceof HTMLElement)) return;
    void handle(actionEl.dataset.action ?? '', actionEl);
  });

  if (isDemo()) {
    const screen = demoScreen();
    state.settings = { ...DEFAULT_SETTINGS, focus: ['unilateral_change'] };
    state.payload = demoPayload();
    state.history = demoHistory();
    state.serviceName = '淘宝网';
    state.linkCount = 3;
    state.detailCls = 'data_sharing';
    state.screen = screen;
    state.home = 'summary';
    render();
    return;
  }

  void openLive();
}

async function openLive(): Promise<void> {
  state.screen = 'loading';
  render();
  try {
    state.settings = await loadSettings();
    const tab = await activeTab();
    state.tabId = tab?.id ?? null;
    state.url = tab?.url ?? '';
    state.title = tab?.title ?? '';
    state.host = hostOf(state.url);
    state.serviceName = state.host || '这页';

    const last = await getLast(state.host);
    if (last) {
      state.payload = decorate(last);
      state.screen = 'summary';
      state.home = 'summary';
      render();
      return;
    }
    if (!state.settings.apiKey.trim()) {
      state.screen = 'onboard';
      state.home = 'onboard';
      render();
      return;
    }
    if (!(await hasHostPermission())) {
      state.screen = 'gate';
      state.home = 'gate';
      render();
      return;
    }
    await runAnalyzeFromPage();
  } catch (error) {
    console.warn('[tiaokan]', error);
    state.error = error instanceof Error ? error.message : '没有打开成功。';
    state.screen = 'empty';
    state.home = 'empty';
    render();
  }
}

function demoScreen(): Screen {
  const name = new URLSearchParams(location.search).get('screen');
  const allowed: Screen[] = ['summary', 'check', 'detail', 'loading', 'empty', 'onboard', 'history', 'settings', 'gate'];
  if (name && (allowed as string[]).includes(name)) return name as Screen;
  return 'summary';
}

async function handle(action: string, el: HTMLElement): Promise<void> {
  try {
    absorbFields();
    if (action !== 'test-key' && action !== 'feed' && action !== 'clear-history') state.notice = '';
    switch (action) {
      case 'go-check':
        if (!state.payload) return;
        state.screen = 'check';
        state.error = '';
        render();
        return;
      case 'go-detail':
        if (!isClauseClass(el.dataset.cls) || !state.payload) return;
        state.detailFrom = state.screen === 'check' ? 'check' : 'summary';
        state.detailCls = el.dataset.cls;
        state.screen = 'detail';
        state.error = '';
        render();
        return;
      case 'back':
        state.screen = state.screen === 'detail' && state.detailFrom === 'check' ? 'check' : homeScreen();
        state.error = '';
        render();
        return;
      case 'tab':
        await onTab(el.dataset.tab);
        return;
      case 'start-analyze':
      case 'save-start':
        await beginAnalyze();
        return;
      case 'skip':
        state.screen = 'empty';
        state.home = 'empty';
        state.error = '';
        render();
        return;
      case 'save-settings':
        await persistFields();
        state.notice = '已保存';
        state.screen = 'settings';
        render();
        return;
      case 'test-key':
        await testKey();
        return;
      case 'chip':
        if (!isClauseClass(el.dataset.cls)) return;
        absorbFields();
        state.settings = { ...state.settings, focus: toggleFocus(el.dataset.cls) };
        await persistSettings();
        state.screen = 'settings';
        render();
        return;
      case 'switch':
        absorbFields();
        state.settings = { ...state.settings, autoPill: !state.settings.autoPill };
        await persistSettings();
        state.screen = 'settings';
        render();
        return;
      case 'reset-pill-state':
        if (!isDemo() && extensionReady()) await resetPillState();
        state.notice = '已重置提醒状态';
        state.screen = 'settings';
        render();
        return;
      case 'clear-history':
        if (!isDemo() && extensionReady()) await clearHistory();
        state.history = [];
        state.notice = '已清掉本地档案';
        state.screen = 'history';
        render();
        return;
      case 'paste-focus': {
        const box = document.querySelector<HTMLTextAreaElement>('#paste-box');
        box?.focus();
        return;
      }
      case 'paste-submit':
        await submitPaste();
        return;
      case 'feed':
        await rememberFeedback(el.dataset.cls, el.dataset.vote);
        return;
      case 'open-history':
        await openHistory(el.dataset.host ?? '');
        return;
      default:
        return;
    }
  } catch (error) {
    console.warn('[tiaokan]', error);
    state.error = error instanceof Error ? error.message : '没有完成。';
    if (state.screen === 'loading') state.screen = 'empty';
    render();
  }
}

async function onTab(tab: string | undefined): Promise<void> {
  state.error = '';
  state.notice = '';
  if (tab === 'history') {
    if (!isDemo() && extensionReady()) state.history = await listHistory();
    state.screen = 'history';
    render();
    return;
  }
  if (tab === 'settings') {
    state.screen = 'settings';
    render();
    return;
  }
  state.screen = homeScreen();
  render();
}

function homeScreen(): Screen {
  if (state.payload) return 'summary';
  return state.home;
}

async function beginAnalyze(): Promise<void> {
  absorbFields();
  if (isDemo()) {
    state.payload = demoPayload();
    state.screen = 'summary';
    state.home = 'summary';
    render();
    return;
  }
  if (!state.settings.apiKey.trim()) {
    state.screen = 'onboard';
    state.home = 'onboard';
    state.error = '还没有 API key。填好后再解析。';
    render();
    return;
  }
  // request 必须在这次点击的同步段里发出，不能先等 storage。
  const grantedPromise = requestHostPermission();
  await persistSettings();
  const granted = await grantedPromise;
  if (!granted) {
    state.error = '没有跨站权限。可以把协议正文贴到下面。';
    state.screen = 'empty';
    state.home = 'empty';
    render();
    return;
  }
  await runAnalyzeFromPage();
}

async function runAnalyzeFromPage(): Promise<void> {
  const token = ++analyzeToken;
  state.screen = 'loading';
  state.error = '';
  state.notice = '';
  render();

  let links: string[] = [];
  try {
    links = await collectFromTab();
  } catch (error) {
    console.warn('[tiaokan]', error);
    if (token !== analyzeToken) return;
    state.error = '读不到这页的链接。可以改用粘贴文本。';
    state.screen = 'empty';
    state.home = 'empty';
    render();
    return;
  }
  if (token !== analyzeToken) return;
  state.linkCount = links.length;
  if (links.length === 0) {
    state.screen = 'empty';
    state.home = 'empty';
    render();
    return;
  }

  const response = await send({ type: 'ANALYZE', links, url: state.url, title: state.title });
  if (token !== analyzeToken) return;
  await applyAnalyze(response, links.length);
}

async function submitPaste(): Promise<void> {
  const text = document.querySelector<HTMLTextAreaElement>('#paste-box')?.value.trim() ?? '';
  if (!text) {
    state.error = '先粘贴协议正文。';
    state.screen = 'empty';
    render();
    return;
  }
  if (isDemo()) {
    state.payload = demoPayload();
    state.screen = 'summary';
    render();
    return;
  }
  if (!state.settings.apiKey.trim()) {
    state.error = '还没有 API key。填好后再解析。';
    state.screen = 'onboard';
    render();
    return;
  }
  const token = ++analyzeToken;
  state.screen = 'loading';
  state.error = '';
  render();
  const response = await send({
    type: 'ANALYZE_TEXT',
    text,
    url: state.url,
    title: state.title || '粘贴文本',
  });
  if (token !== analyzeToken) return;
  await applyAnalyze(response, state.linkCount);
}

async function applyAnalyze(response: unknown, linkCount: number): Promise<void> {
  const body = readRecord(response);
  if (body.ok !== true) {
    const code = typeof body.error === 'string' ? body.error : '';
    state.error = analyzeError(code);
    state.screen = code === 'no-key' ? 'onboard' : 'empty';
    state.home = state.screen;
    render();
    return;
  }

  const stored = await getLast(state.host);
  const result = stored?.result ?? readResult(body.result);
  if (!result) {
    state.error = '结果没有写下来。可以再试一次。';
    state.screen = 'empty';
    render();
    return;
  }
  state.linkCount = linkCount || state.linkCount;
  state.payload = decorate(
    stored ?? {
      result,
      docUrl: state.url,
      docTitle: state.title,
      contexts: {},
    },
  );
  state.screen = 'summary';
  state.home = 'summary';
  state.error = '';
  render();
}

function decorate(payload: LastPayload): LastPayload {
  return {
    ...payload,
    serviceName: payload.serviceName || state.serviceName || payload.docTitle || '这页',
    linkCount: payload.linkCount ?? (state.linkCount > 0 ? state.linkCount : undefined),
    contexts: payload.contexts ?? {},
  };
}

async function testKey(): Promise<void> {
  absorbFields();
  state.screen = 'settings';
  if (!state.settings.apiKey.trim()) {
    state.notice = '先填写 API key。';
    render();
    return;
  }
  if (isDemo() || !extensionReady()) {
    state.notice = '演示模式不连网。';
    render();
    return;
  }
  state.notice = '正在连接…';
  render();
  try {
    const call = createLlmCall({
      baseUrl: state.settings.baseUrl,
      model: state.settings.model,
      apiKey: state.settings.apiKey,
    });
    await call({ system: '只输出 JSON：{"ok":true}', user: 'ok' });
    state.notice = '✓ 连接正常';
  } catch (error) {
    const message = error instanceof Error ? error.message : '连接失败';
    state.notice = message.replace(/\s+/g, ' ').slice(0, 160);
  }
  state.screen = 'settings';
  render();
}

async function rememberFeedback(cls: string | undefined, vote: string | undefined): Promise<void> {
  if (!isClauseClass(cls)) return;
  if (vote !== 'up' && vote !== 'down') return;
  const id = `${state.payload?.result.docHash ?? 'none'}:${cls}`;
  if (!isDemo() && extensionReady()) {
    const data = await chrome.storage.local.get(['feedback']);
    const map = readRecord(data.feedback);
    const current = readRecord(map[id]);
    const up = typeof current.up === 'number' ? current.up : 0;
    const down = typeof current.down === 'number' ? current.down : 0;
    map[id] = vote === 'up' ? { up: up + 1, down } : { up, down: down + 1 };
    await chrome.storage.local.set({ feedback: map });
  }
  state.notice = vote === 'up' ? '已记下：有用' : '已记下：判错了';
  state.screen = 'detail';
  render();
}

async function openHistory(host: string): Promise<void> {
  if (!host) return;
  state.linkCount = 0;
  if (isDemo()) {
    state.payload = { ...demoPayload(), serviceName: host, linkCount: undefined };
    state.serviceName = host;
    state.screen = 'summary';
    render();
    return;
  }
  const payload = await getLast(host);
  if (!payload) {
    state.notice = '这份档案没有留下结果。';
    state.screen = 'history';
    render();
    return;
  }
  state.host = host;
  state.serviceName = host;
  state.payload = decorate({ ...payload, linkCount: undefined });
  state.screen = 'summary';
  state.home = 'summary';
  render();
}

function absorbFields(): void {
  const root = document.getElementById('body');
  if (!root) return;
  const baseUrl = root.querySelector<HTMLInputElement>('input[name="baseUrl"]');
  const model = root.querySelector<HTMLInputElement>('input[name="model"]');
  const apiKey = root.querySelector<HTMLInputElement>('input[name="apiKey"]');
  state.settings = {
    ...state.settings,
    baseUrl: baseUrl?.value.trim() || state.settings.baseUrl,
    model: model?.value.trim() || state.settings.model,
    apiKey: apiKey ? apiKey.value.trim() : state.settings.apiKey,
    focus: [...state.settings.focus],
  };
}

async function persistFields(): Promise<void> {
  absorbFields();
  await persistSettings();
}

async function persistSettings(): Promise<void> {
  if (isDemo() || !extensionReady()) return;
  state.settings = await saveSettings(state.settings);
}

function toggleFocus(cls: ClauseClass): ClauseClass[] {
  const next = new Set(state.settings.focus);
  if (next.has(cls)) next.delete(cls);
  else next.add(cls);
  return CLASS_ORDER.filter((item) => next.has(item));
}

function render(): void {
  const body = document.getElementById('body');
  const foot = document.getElementById('foot');
  if (!body || !foot) return;
  body.innerHTML = shellHtml();
  const showFoot = state.screen === 'summary' || state.screen === 'check';
  foot.hidden = !showFoot;
  foot.innerHTML = showFoot ? footHtml() : '';
  const tab = state.screen === 'history' ? 'history' : state.screen === 'settings' ? 'settings' : 'summary';
  for (const node of document.querySelectorAll<HTMLElement>('.nav-item')) {
    node.classList.toggle('on', node.dataset.tab === tab);
  }
  body.scrollTop = 0;
}

function shellHtml(): string {
  const bits: string[] = [];
  if (state.error) bits.push(`<p class="banner" role="alert">${escapeHtml(state.error)}</p>`);
  if (state.notice) bits.push(`<p class="${noticeClass(state.notice)}" role="status">${escapeHtml(state.notice)}</p>`);
  bits.push(screenHtml());
  return bits.join('');
}

function screenHtml(): string {
  switch (state.screen) {
    case 'summary':
      return state.payload ? summaryHtml(state.payload, state.settings) : gateHtml();
    case 'check':
      return state.payload ? checkHtml(state.payload.result) : gateHtml();
    case 'detail':
      return state.payload && state.detailCls
        ? detailHtml(state.payload.result, state.detailCls, state.payload.contexts)
        : gateHtml();
    case 'loading':
      return loadingHtml();
    case 'empty':
      return emptyHtml();
    case 'onboard':
      return onboardHtml(state.settings);
    case 'history':
      return historyHtml(state.history);
    case 'settings':
      return settingsHtml(state.settings);
    case 'gate':
      return gateHtml();
    default:
      return gateHtml();
  }
}

function gateHtml(): string {
  const name = escapeHtml(state.serviceName || '这页');
  return `<div class="center">
  <h3>开始读这页的协议</h3>
  <p class="gate-note"><b>${name}</b> · 注册页</p>
  <p>第一次解析会请求访问协议页面。拒绝的话可以改粘贴文本。</p>
  <button class="btn primary" type="button" data-action="start-analyze">开始解析这页 →</button>
</div>`;
}

function footHtml(): string {
  const at = state.payload?.result.createdAt?.slice(0, 10) ?? '';
  const label = at ? `本次解析 · ${at}` : '本次解析';
  return `<span>${escapeHtml(label)}</span><span class="r">非法律意见</span>`;
}

function noticeClass(text: string): string {
  if (text.startsWith('✓') || text.startsWith('已')) return 'status ok';
  if (text.startsWith('正在')) return 'status';
  return 'status bad';
}

function analyzeError(code: string): string {
  if (code === 'no-key') return '还没有 API key。填好后再解析。';
  if (code === 'no-docs') return '协议页面没有打开。可以改用粘贴文本。';
  if (code === 'no-llm') return '模型没有返回结果。检查网络和 key。';
  return '解析没有完成。';
}

async function activeTab(): Promise<chrome.tabs.Tab | null> {
  if (!extensionReady() || !chrome.tabs?.query) return null;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab ?? null;
}

async function hasHostPermission(): Promise<boolean> {
  if (!extensionReady() || !chrome.permissions?.contains) return false;
  return chrome.permissions.contains({ origins: [HOST_ORIGIN] });
}

async function requestHostPermission(): Promise<boolean> {
  if (!extensionReady() || !chrome.permissions?.request) return false;
  try {
    return await chrome.permissions.request({ origins: [HOST_ORIGIN] });
  } catch (error) {
    console.warn('[tiaokan]', error);
    return false;
  }
}

async function collectFromTab(): Promise<string[]> {
  if (state.tabId == null || !extensionReady()) return [];
  const [injected] = await chrome.scripting.executeScript({
    target: { tabId: state.tabId },
    func: collectAnchorsInPage,
  });
  return pickLegalLinks(readAnchors(injected?.result));
}

async function getLast(host: string): Promise<LastPayload | null> {
  if (!host || !extensionReady()) return null;
  const response = await send({ type: 'GET_LAST', host });
  const body = readRecord(response);
  if (body.ok !== true) return null;
  return readPayload(body.payload);
}

async function send(message: object): Promise<unknown> {
  return chrome.runtime.sendMessage(message);
}

function readPayload(value: unknown): LastPayload | null {
  const raw = readRecord(value);
  const result = readResult(raw.result);
  if (!result) return null;
  return {
    result,
    docUrl: typeof raw.docUrl === 'string' ? raw.docUrl : '',
    docTitle: typeof raw.docTitle === 'string' ? raw.docTitle : '',
    contexts: readContexts(raw.contexts),
    serviceName: typeof raw.serviceName === 'string' ? raw.serviceName : undefined,
    linkCount: typeof raw.linkCount === 'number' ? raw.linkCount : undefined,
  };
}

function readResult(value: unknown): Result | null {
  const raw = readRecord(value);
  if (raw.schemaVersion !== 1 || typeof raw.headline !== 'string' || !Array.isArray(raw.findings)) return null;
  return raw as unknown as Result;
}

function readContexts(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string') out[key] = item;
  }
  return out;
}

function readAnchors(value: unknown): AnchorLike[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const raw = readRecord(item);
    if (typeof raw.href !== 'string') return [];
    return [{ text: typeof raw.text === 'string' ? raw.text : '', href: raw.href }];
  });
}

function readRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function hostOf(url: string): string {
  try {
    const host = new URL(url).hostname;
    if (host) return host;
  } catch {
    // 和 background 一样：不是绝对地址时用原文做存储 key。
  }
  return url || 'unknown';
}

/** executeScript 会把函数体序列化进页面，不能引用本模块的绑定。 */
function collectAnchorsInPage(): { text: string; href: string }[] {
  return [...document.querySelectorAll('a')].map((anchor) => ({
    text: (anchor.textContent || '').trim(),
    href: anchor instanceof HTMLAnchorElement ? anchor.href : '',
  }));
}

boot();
