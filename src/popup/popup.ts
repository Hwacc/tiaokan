import { html, nothing, render as renderTemplate, type TemplateResult } from 'lit-html';
import { live } from 'lit-html/directives/live.js';
import { pickLegalAnchors, type AnchorLike } from '../adapters/legalLinks';
import { CLASS_ORDER } from '../core/taxonomy';
import type { AnalysisCoverage, ClauseClass, Result } from '../core/types';
import { createLlmCall } from '../llm/openaiCompat';
import { clearHistory, listHistory, type HistoryEntry } from '../storage/history';
import { resetPillState } from '../storage/pillState';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type Settings } from '../storage/settings';
import { demoHistory, demoPayload } from './demo';
import type { LastPayload } from './payload';
import { checkHtml } from './screens/check';
import { detailHtml } from './screens/detail';
import { emptyHtml } from './screens/empty';
import { historyHtml } from './screens/history';
import { loadingHtml } from './screens/loading';
import { noKeyHtml } from './screens/nokey';
import { onboardHtml } from './screens/onboard';
import { settingsHtml } from './screens/settings';
import { summaryHtml } from './screens/summary';
import { welcomeHtml } from './screens/welcome';

const HOST_ORIGIN = '*://*/*';
const CLASS_SET = new Set<string>(CLASS_ORDER);
const DEV_DIAGNOSTICS = import.meta.env.MODE === 'development';

type Screen =
  | 'summary'
  | 'check'
  | 'detail'
  | 'loading'
  | 'empty'
  | 'onboard'
  | 'history'
  | 'settings'
  | 'gate'
  | 'welcome'
  | 'nokey';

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
  agreements: AnchorLike[];
  selectedAgreement: number;
  history: HistoryEntry[];
  error: string;
  notice: string;
  home: Screen;
  hostGranted: boolean;
  onboardSkipped: boolean;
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
  agreements: [],
  selectedAgreement: -1,
  history: [],
  error: '',
  notice: '',
  home: 'gate',
  hostGranted: false,
  onboardSkipped: false,
};

let analyzeToken = 0;
let scanRequest = '';
let scanProgress: (AnalysisCoverage & { quotes: string[] }) | undefined;
let showingPreviousReport = false;
let historyToken = 0;
let historyActive = false;
const archive: Pick<View, 'screen' | 'payload' | 'detailCls' | 'detailFrom' | 'error' | 'notice'> = {
  screen: 'history', payload: null, detailCls: null, detailFrom: 'summary', error: '', notice: '',
};
const diagnostics: string[] = [];
let scanDiagnosticCount = 0;

function isDemo(): boolean {
  return new URLSearchParams(location.search).get('demo') === '1';
}

function isWelcome(): boolean {
  return new URLSearchParams(location.search).get('welcome') === '1';
}

function extensionReady(): boolean {
  return typeof chrome !== 'undefined' && typeof chrome.runtime?.sendMessage === 'function';
}

function isClauseClass(value: string | undefined): value is ClauseClass {
  return !!value && CLASS_SET.has(value);
}

function boot(): void {
  if (extensionReady()) {
    chrome.runtime.onMessage.addListener((message: unknown, sender) => {
      const body = readRecord(message);
      if (sender.id !== chrome.runtime.id || body.type !== 'ANALYZE_PROGRESS' || body.requestId !== scanRequest || !scanRequest) return;
      const { total, completed, failed, findings } = readRecord(body.progress);
      if (typeof total !== 'number' || typeof completed !== 'number' || typeof failed !== 'number' || !Array.isArray(findings)) return;
      if (scanProgress && completed + failed < scanProgress.completed + scanProgress.failed) return;
      scanProgress = {
        total, completed, failed,
        quotes: findings.map((item) => readRecord(item).quote).filter((quote): quote is string => typeof quote === 'string'),
      };
      if (!historyActive && state.screen === 'loading') render();
    });
  }
  document.body.addEventListener('change', (event) => {
    const target = event.target;
    if (target instanceof HTMLSelectElement && target.id === 'agreement-select' && target.value !== '') {
      void selectAgreement(Number(target.value)).catch((error: unknown) => {
        console.warn('[clause-eye]', error);
        showAnalysisError('无法读取解析结果。');
      });
    }
  });
  document.body.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const actionEl = target.closest('[data-action]');
    if (!(actionEl instanceof HTMLElement)) return;
    void handle(actionEl.dataset.action ?? '', actionEl);
  });

  if (extensionReady() && chrome.permissions?.onAdded && chrome.permissions?.onRemoved) {
    chrome.permissions.onAdded.addListener(() => void refreshPermission());
    chrome.permissions.onRemoved.addListener(() => void refreshPermission());
  }

  if (isWelcome()) {
    document.documentElement.classList.add('welcome-mode');
    if (isDemo()) {
      state.settings = { ...DEFAULT_SETTINGS };
      state.screen = 'welcome';
      state.home = 'welcome';
      render();
      return;
    }
    void openWelcome();
    return;
  }

  if (isDemo()) {
    const screen = demoScreen();
    if (screen === 'welcome') document.documentElement.classList.add('welcome-mode');
    state.settings = { ...DEFAULT_SETTINGS, focus: ['unilateral_change'] };
    state.payload = demoPayload();
    state.history = demoHistory();
    state.serviceName = '淘宝网';
    state.detailCls = 'data_sharing';
    state.screen = screen;
    state.home = 'summary';
    historyActive = screen === 'history';
    render();
    return;
  }

  void openLive();
}

/** 安装后打开的欢迎页（独立标签页）：说明权限用途 + 填 key + 一键授权。 */
async function openWelcome(): Promise<void> {
  state.screen = 'welcome';
  state.home = 'welcome';
  render();
  try {
    state.settings = await loadSettings();
    state.hostGranted = await hasHostPermission();
  } catch (error) {
    console.warn('[clause-eye]', error);
  }
  state.screen = 'welcome';
  render();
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

    state.hostGranted = await hasHostPermission();
    if (!state.hostGranted) {
      if (DEV_DIAGNOSTICS) diagnostics.push('未授予站点访问权限，未开始扫描。');
      state.screen = 'gate';
      state.home = 'gate';
      render();
      return;
    }
    await runAnalyzeFromPage();
  } catch (error) {
    console.warn('[clause-eye]', error);
    state.error = error instanceof Error ? error.message : '没有打开成功。';
    state.screen = 'empty';
    state.home = 'empty';
    render();
  }
}

function demoScreen(): Screen {
  const name = new URLSearchParams(location.search).get('screen');
  const allowed: Screen[] = ['summary', 'check', 'detail', 'loading', 'empty', 'onboard', 'history', 'settings', 'gate', 'welcome', 'nokey'];
  if (name && (allowed as string[]).includes(name)) return name as Screen;
  return 'summary';
}

async function handle(action: string, el: HTMLElement): Promise<void> {
  const view = historyActive ? archive : state;
  try {
    absorbFields();
    if (action !== 'test-key' && action !== 'feed' && action !== 'clear-history') view.notice = '';
    switch (action) {
      case 'go-check':
        if (!view.payload) return;
        view.screen = 'check';
        view.error = '';
        render();
        return;
      case 'go-detail':
        if (!isClauseClass(el.dataset.cls) || !view.payload) return;
        view.detailFrom = view.screen === 'check' ? 'check' : 'summary';
        view.detailCls = el.dataset.cls;
        view.screen = 'detail';
        view.error = '';
        render();
        return;
      case 'back':
        view.screen = view.screen === 'detail' && view.detailFrom === 'check'
          ? 'check'
          : historyActive ? 'summary' : homeScreen();
        view.error = '';
        render();
        return;
      case 'history-list':
        await onTab('history');
        return;
      case 'tab':
        await onTab(el.dataset.tab);
        return;
      case 'start-analyze':
        await beginAnalyze();
        return;
      case 'refresh-report':
        await selectAgreement(state.selectedAgreement, true);
        return;
      case 'save-start':
        await saveStart();
        return;
      case 'open-onboard':
        state.screen = 'onboard';
        state.home = 'onboard';
        state.error = '';
        state.notice = '';
        render();
        return;
      case 'welcome-start':
        await welcomeStart();
        return;
      case 'grant-permission':
        await grantPermission();
        return;
      case 'skip':
        state.onboardSkipped = true;
        state.error = '';
        state.notice = '';
        state.screen = state.settings.apiKey.trim() ? 'empty' : 'nokey';
        state.home = state.screen;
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
        await onTab('history');
        archive.notice = '已清掉本地档案';
        render();
        return;
      case 'paste-focus': {
        const box = document.querySelector<HTMLTextAreaElement>('#paste-box');
        box?.focus();
        return;
      }
      case 'retry-agreement':
        await selectAgreement(state.selectedAgreement);
        return;
      case 'paste-submit':
        await submitPaste();
        return;
      case 'feed':
        await rememberFeedback(el.dataset.cls, el.dataset.vote);
        return;
      case 'open-history':
        await openHistory(el.dataset.host ?? '', el.dataset.docUrl ?? '');
        return;
      default:
        return;
    }
  } catch (error) {
    console.warn('[clause-eye]', error);
    view.error = error instanceof Error ? error.message : '没有完成。';
    if (view.screen === 'loading') view.screen = 'empty';
    render();
  }
}

async function onTab(tab: string | undefined): Promise<void> {
  const token = ++historyToken;
  historyActive = tab === 'history';
  if (tab === 'history') {
    archive.payload = null;
    archive.screen = 'history';
    archive.error = '';
    archive.notice = '';
    render();
    if (!isDemo() && extensionReady()) {
      try {
        const history = await listHistory();
        if (token !== historyToken) return;
        state.history = history;
      } catch (error) {
        if (token !== historyToken) return;
        console.warn('[clause-eye]', error);
        archive.error = '无法读取本地档案。';
      }
      render();
    }
    return;
  }
  if (tab === 'settings') {
    state.screen = 'settings';
    render();
    return;
  }
  if (state.home === 'nokey' && state.settings.apiKey.trim() && state.agreements.length > 0) {
    await selectAgreement(state.selectedAgreement >= 0 ? state.selectedAgreement : 0);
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
  // request 必须在这次点击的同步段里发出，不能先等 storage。
  const grantedPromise = requestHostPermission();
  await persistSettings();
  const granted = await grantedPromise;
  state.hostGranted = granted;
  if (!granted) {
    state.error = '未授权站点访问。可以再点一次授权，或把协议正文贴到下面。';
    state.screen = 'empty';
    state.home = 'empty';
    render();
    return;
  }
  await runAnalyzeFromPage();
}

/** onboard 页「保存并开始」：保存 key 后继续解析当前所选协议，不重扫、不丢选择。 */
async function saveStart(): Promise<void> {
  absorbFields();
  if (isDemo()) {
    state.payload = demoPayload();
    state.screen = 'summary';
    state.home = 'summary';
    render();
    return;
  }
  // request 必须在这次点击的同步段里发出，不能先等 storage。
  const request = state.hostGranted ? Promise.resolve(true) : requestHostPermission();
  await persistSettings();
  const granted = await request;
  state.hostGranted = await hasHostPermission();
  if (!granted) {
    state.error = '未授权站点访问。可以再点一次授权，或把协议正文贴到下面。';
    state.screen = 'empty';
    state.home = 'empty';
    render();
    return;
  }
  state.onboardSkipped = false;
  if (state.agreements.length > 0) {
    await selectAgreement(state.selectedAgreement >= 0 ? state.selectedAgreement : 0);
  } else {
    await runAnalyzeFromPage();
  }
}

/** 欢迎页按钮：同一手势里同步发出权限请求，再保存 key。 */
async function welcomeStart(): Promise<void> {
  absorbFields();
  if (isDemo()) {
    state.notice = '✓ 已保存（演示模式）';
    state.screen = 'welcome';
    render();
    return;
  }
  const request = state.hostGranted ? Promise.resolve(true) : requestHostPermission();
  await persistSettings();
  const granted = await request;
  state.hostGranted = await hasHostPermission();
  state.error = '';
  state.notice = granted
    ? '✓ 已开启。打开任意注册 / 登录页，右下角会出现条目提醒。'
    : '未授权站点访问。之后可在条目设置里重新授权，或把协议正文贴进面板解析。';
  state.screen = 'welcome';
  render();
}

/** 设置页「去授权」：同一手势里同步发出权限请求。 */
async function grantPermission(): Promise<void> {
  absorbFields();
  if (isDemo()) {
    state.notice = '演示模式不连网。';
    state.screen = 'settings';
    render();
    return;
  }
  const request = state.hostGranted ? Promise.resolve(true) : requestHostPermission();
  await persistSettings();
  const granted = await request;
  state.hostGranted = await hasHostPermission();
  state.error = '';
  state.notice = granted ? '✓ 已授权站点访问' : '未授权站点访问';
  state.screen = 'settings';
  render();
}

async function refreshPermission(): Promise<void> {
  const granted = await hasHostPermission();
  if (granted === state.hostGranted) return;
  state.hostGranted = granted;
  if (state.screen === 'settings' || state.screen === 'welcome') render();
}

async function runAnalyzeFromPage(): Promise<void> {
  const token = ++analyzeToken;
  scanRequest = '';
  scanProgress = undefined;
  showingPreviousReport = false;
  state.screen = 'loading';
  state.error = '';
  state.notice = '';
  state.agreements = [];
  state.selectedAgreement = -1;
  diagnostics.length = 0;
  render();

  let links: AnchorLike[];
  try {
    links = await collectFromTab();
  } catch (error) {
    console.warn('[clause-eye]', error);
    if (token !== analyzeToken) return;
    if (DEV_DIAGNOSTICS) diagnostics.push('备用链接扫描失败。');
    state.error = '读不到这页的链接。可以改用粘贴文本。';
    state.screen = 'empty';
    state.home = 'empty';
    render();
    return;
  }
  if (token !== analyzeToken) return;
  state.agreements = links;
  scanDiagnosticCount = diagnostics.length;
  if (links.length === 0) {
    state.screen = 'empty';
    state.home = 'empty';
    render();
    return;
  }

  await selectAgreement(0);
}

async function selectAgreement(index: number, refresh = false): Promise<void> {
  const agreement = state.agreements[index];
  if (!agreement) return;
  const token = ++analyzeToken;
  scanRequest = '';
  scanProgress = undefined;
  showingPreviousReport = false;
  state.selectedAgreement = index;
  state.payload = null;
  state.error = '';
  state.screen = 'loading';
  state.home = 'loading';
  diagnostics.length = scanDiagnosticCount;
  render();

  let response: unknown;
  try {
    if (!refresh) {
      const previous = await getLast(state.host, agreement.href);
      if (token !== analyzeToken) return;
      if (previous) {
        showingPreviousReport = true;
        if (DEV_DIAGNOSTICS) diagnostics.push('使用当前协议的缓存报告（上次分析，未重新核对正文）。');
        applyAnalyze({ ok: true, payload: previous });
        return;
      }
    }
    scanRequest = crypto.randomUUID();
    response = await send({
      type: 'ANALYZE', docUrl: agreement.href, url: state.url, title: state.title, diagnose: DEV_DIAGNOSTICS,
      requestId: scanRequest, tabId: state.tabId,
    });
  } catch (error) {
    console.warn('[clause-eye]', error);
    if (token !== analyzeToken) return;
    if (DEV_DIAGNOSTICS) diagnostics.push('分析服务没有响应。');
    showAnalysisError('无法连接解析服务。');
    return;
  }
  if (token !== analyzeToken) return;
  scanRequest = '';
  applyAnalyze(response);
}

function showAnalysisError(message: string): void {
  scanRequest = '';
  state.error = message;
  state.screen = 'empty';
  state.home = 'empty';
  render();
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
  const token = ++analyzeToken;
  scanRequest = crypto.randomUUID();
  scanProgress = undefined;
  showingPreviousReport = false;
  state.selectedAgreement = -1;
  diagnostics.length = scanDiagnosticCount;
  state.screen = 'loading';
  state.error = '';
  render();
  const response = await send({
    type: 'ANALYZE_TEXT',
    text,
    url: state.url,
    title: state.title || '粘贴文本',
    requestId: scanRequest,
  });
  if (token !== analyzeToken) return;
  scanRequest = '';
  applyAnalyze(response);
}

function applyAnalyze(response: unknown): void {
  const body = readRecord(response);
  if (DEV_DIAGNOSTICS && body.cached === true) diagnostics.push('使用当前协议的缓存报告。');
  if (body.ok !== true) {
    const code = typeof body.error === 'string' ? body.error : '';
    if (DEV_DIAGNOSTICS) {
      diagnostics.push(`解析结果：${code || 'unknown'}`);
      if (Array.isArray(body.attempts)) {
        body.attempts.forEach((attempt) => {
          const { fetch, render } = readRecord(attempt);
          if (typeof fetch !== 'string') return;
          diagnostics.push(`所选协议：直接读取 ${fetch}${typeof render === 'string' ? `；浏览器渲染 ${render}` : ''}`);
        });
      }
    }
    if (code === 'no-key' && state.onboardSkipped) {
      // 用户已经看过「开始之前」并跳过：missing key 是状态而不是页面跳转，
      // 切换协议时不再把用户弹回 onboard，保留 picker 继续看缓存或去填 key。
      state.error = '';
      state.screen = 'nokey';
      state.home = 'nokey';
      render();
      return;
    }
    state.error = analyzeError(code);
    state.screen = code === 'no-key' ? 'onboard' : 'empty';
    state.home = state.screen;
    render();
    return;
  }

  const payload = readPayload(body.payload);
  if (!payload) {
    showAnalysisError('结果没有写下来。可以再试一次。');
    return;
  }
  state.payload = decorate(payload);
  state.screen = 'summary';
  state.home = 'summary';
  state.error = '';
  render();
}

function decorate(payload: LastPayload): LastPayload {
  return {
    ...payload,
    serviceName: payload.serviceName || state.serviceName || payload.docTitle || '这页',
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
  const view = historyActive ? archive : state;
  const id = `${view.payload?.result.docHash ?? 'none'}:${cls}`;
  if (!isDemo() && extensionReady()) {
    const data = await chrome.storage.local.get(['feedback']);
    const map = readRecord(data.feedback);
    const current = readRecord(map[id]);
    const up = typeof current.up === 'number' ? current.up : 0;
    const down = typeof current.down === 'number' ? current.down : 0;
    map[id] = vote === 'up' ? { up: up + 1, down } : { up, down: down + 1 };
    await chrome.storage.local.set({ feedback: map });
  }
  view.notice = vote === 'up' ? '已记下：有用' : '已记下：判错了';
  render();
}

async function openHistory(host: string, docUrl: string): Promise<void> {
  if (!host || !historyActive) return;
  const token = ++historyToken;
  let payload: LastPayload | null;
  try {
    payload = isDemo() ? demoPayload() : await getLast(host, docUrl);
  } catch (error) {
    if (token !== historyToken) return;
    console.warn('[clause-eye]', error);
    archive.error = '无法读取这份档案。';
    render();
    return;
  }
  if (token !== historyToken) return;
  if (!payload) {
    archive.notice = '这份档案没有留下结果。';
    render();
    return;
  }
  archive.payload = { ...payload, serviceName: host };
  archive.screen = 'summary';
  archive.error = '';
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
  renderTemplate(shellHtml(), body);
  const view = historyActive ? archive : state;
  const showFoot = view.screen === 'summary' || view.screen === 'check';
  foot.hidden = !showFoot;
  renderTemplate(showFoot ? footHtml(view.payload) : nothing, foot);
  const tab = historyActive ? 'history' : state.screen === 'settings' ? 'settings' : 'summary';
  document.querySelectorAll<HTMLElement>('.nav-item').forEach((node) => {
    node.classList.toggle('on', node.dataset.tab === tab);
  });
  body.scrollTop = 0;
}

function shellHtml(): TemplateResult {
  const view = historyActive ? archive : state;
  const showPicker = !historyActive && state.agreements.length > 0 && ['summary', 'check', 'detail', 'loading', 'empty', 'nokey'].includes(state.screen);
  return html`
    ${view.error ? html`<p class="banner" role="alert">${view.error}</p>` : nothing}
    ${view.notice ? html`<p class="${noticeClass(view.notice)}" role="status">${view.notice}</p>` : nothing}
    ${!historyActive && DEV_DIAGNOSTICS && diagnostics.length > 0
      ? html`<details class="diagnostics"><summary>开发诊断</summary><pre>${diagnostics.join('\n')}</pre></details>`
      : nothing}
    ${showPicker ? agreementPicker() : nothing}
    ${!historyActive && view.screen === 'summary' && showingPreviousReport
      ? html`<p class="empty-note">这是上次分析，未核对当前正文。</p>
        <button class="back" type="button" data-action="refresh-report">分析当前版本</button>` : nothing}
    ${!historyActive && view.screen === 'summary' && view.payload?.result.coverage?.failed && state.selectedAgreement >= 0
      ? html`<button class="back" type="button" data-action="refresh-report">重新分析</button>` : nothing}
    ${historyActive && view.screen === 'summary'
      ? html`<button class="back" type="button" data-action="history-list">← 返回档案列表</button>`
      : nothing}
    ${screenHtml(view)}`;
}

function agreementPicker(): TemplateResult {
  return html`<label class="agreement-picker" for="agreement-select">切换协议<select id="agreement-select" ?disabled=${state.screen === 'loading'}>
    ${state.selectedAgreement < 0 ? html`<option value="" selected disabled>请选择</option>` : nothing}
    ${state.agreements.map(({ text }, index) =>
      html`<option value=${index} .selected=${live(index === state.selectedAgreement)}>${text.slice(0, 100) || `协议 ${index + 1}`}</option>`)}
  </select></label>`;
}

function screenHtml(view: typeof archive): TemplateResult {
  switch (view.screen) {
    case 'summary':
      return view.payload ? summaryHtml(view.payload, state.settings) : gateHtml();
    case 'check':
      return view.payload ? checkHtml(view.payload.result) : gateHtml();
    case 'detail':
      return view.payload && view.detailCls
        ? detailHtml(view.payload.result, view.detailCls, view.payload.contexts)
        : gateHtml();
    case 'loading':
      return loadingHtml(scanProgress);
    case 'empty':
      return emptyHtml(state.error ? (state.selectedAgreement >= 0 ? '协议未能解析' : '未能完成解析') : undefined,
        state.selectedAgreement >= 0);
    case 'onboard':
      return onboardHtml(state.settings);
    case 'history':
      return historyHtml(state.history);
    case 'settings':
      return settingsHtml(state.settings, state.hostGranted);
    case 'gate':
      return gateHtml();
    case 'welcome':
      return welcomeHtml(state.settings, state.hostGranted);
    case 'nokey':
      return noKeyHtml(state.agreements.length > 0);
    default:
      return gateHtml();
  }
}

function gateHtml(): TemplateResult {
  const name = state.serviceName || '这页';
  return html`<div class="center">
  <h3>开始读这页的协议</h3>
  <p class="gate-note"><b>${name}</b> · 注册页</p>
  <p>条目需要读取网站内容的权限，才能识别登录页的协议链接并读取协议正文。</p>
  <p>点击后 Chrome 会提示「读取和更改您在所有网站上的所有数据」——这是所有站点权限的统一措辞。条目只读取你选择解析的协议，不记录浏览历史。</p>
  <button class="btn primary" type="button" data-action="start-analyze">授权并开始解析 →</button>
  <p>拒绝的话仍可把协议正文粘贴到面板里解析。</p>
</div>`;
}

function footHtml(payload: LastPayload | null): TemplateResult {
  const at = payload?.result.createdAt?.slice(0, 10) ?? '';
  const label = [historyActive || showingPreviousReport ? '历史解析' : '本次解析', at].filter(Boolean).join(' · ');
  return html`<span>${label}</span><span class="r">非法律意见</span>`;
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
    console.warn('[clause-eye]', error);
    return false;
  }
}

async function collectFromTab(): Promise<AnchorLike[]> {
  const tabId = state.tabId;
  if (tabId == null || !extensionReady()) throw new Error('No active extension tab');
  try {
    const response = readRecord(await chrome.tabs.sendMessage(tabId, { type: 'COLLECT_LINKS', diagnose: DEV_DIAGNOSTICS }, { frameId: 0 }));
    if (response.ok === true && Array.isArray(response.links)) {
      const links = readAnchors(response.links).filter(({ href }) => /^https?:\/\//i.test(href));
      if (DEV_DIAGNOSTICS) {
        const tier = response.tier === 'T0' || response.tier === 'T1' || response.tier === 'T2' ? response.tier : '无';
        const source = response.source === 'site-adapter' ? '站点适配识别协议'
          : response.source === 'js-probe' ? '页面脚本探测 JS 协议' : '页面脚本扫描普通链接';
        diagnostics.push(`识别层级：${tier}`, `${source}：${links.length} 条链接`);
        const scan = readRecord(response.scan);
        if (typeof scan.candidates === 'number' && typeof scan.unresolved === 'number' &&
          typeof scan.consentCandidates === 'number') {
          diagnostics.push(`无地址候选：${scan.candidates} 个（同意区命名命中 ${scan.consentCandidates} 个）；未解析地址：${scan.unresolved} 个`);
          if (links.length === 0) {
            diagnostics.push(scan.candidates > 0 ? '找到了协议入口，但未解析出地址。' : '未找到协议链接或候选入口。');
          }
        }
      }
      return links;
    }
    if (DEV_DIAGNOSTICS) diagnostics.push('页面脚本未能收集链接，改用备用扫描。');
  } catch (error) {
    console.warn('[clause-eye] COLLECT_LINKS', error);
    if (DEV_DIAGNOSTICS) diagnostics.push('页面脚本未响应，改用备用扫描。');
  }
  const [injected] = await chrome.scripting.executeScript({
    target: { tabId },
    func: collectAnchorsInPage,
  });
  const links = pickLegalAnchors(readAnchors(injected?.result));
  if (DEV_DIAGNOSTICS) diagnostics.push(`备用扫描（仅普通链接）：${links.length} 条链接`);
  return links;
}

async function getLast(host: string, docUrl: string): Promise<LastPayload | null> {
  if (!host || !extensionReady()) return null;
  const response = await send({ type: 'GET_LAST', host, docUrl });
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
  return Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]'), (anchor) => {
    const raw = anchor.getAttribute('href')?.trim();
    return { text: anchor.textContent?.trim() ?? '', href: raw && !raw.startsWith('#') ? anchor.href : '' };
  });
}

boot();
