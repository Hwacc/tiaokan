import { html, render } from 'lit-html';
import { createAgreementCollector } from '../adapters/collectAgreements';
import { isJdInlineAgreement, jdAgreementText, readJdSections } from '../adapters/agreements/sites/jd';
import { batchChunks } from '../core/chunk';
import { normalizeText } from '../core/normalize';
import { buildUserPrompt, SYSTEM_PROMPT } from '../llm/prompts';
import { detectTier, type PageFacts, type Tier } from '../adapters/detect';
import { PILL_CSS, pillHtml } from '../adapters/pill';
import { loadSettings } from '../storage/settings';
import { dismissHost, shouldShowPill } from '../storage/pillState';

/**
 * Content script。消息契约（background 在 Task 12 实现）：
 * - {type:'SET_BADGE', n}：T2 为 1，离开协议页为 0
 * - {type:'PILL_CLICKED', host}：失败回 {ok:false} 时，pill 上方提示 3 秒
 * - {type:'PILL_DISMISSED', host}
 * - 收到 {type:'COLLECT_LINKS'} → {ok:true, links, title, url, tier}
 *
 * history 劫持要在页面保存 pushState 引用之前才稳，注入用 document_start。
 */

const RESCAN_MS = 400;
const HINT_MS = 3000;
const HINT_TEXT = '点工具栏的「条」图标查看';
const EMAIL_OR_PHONE = /phone|mobile|tel|手机|邮箱|email/i;
const CONSENT =
  /(同意|已阅读|已同意).{0,20}(协议|条款|隐私|规则|声明|政策)|(agree|accept).{0,24}(terms|privacy|policy|agreement)|i\s+(have\s+)?read/i;
const AUTH_WORDS =
  /登录|登陆|注册|创建账号|立即注册|sign\s*in|log\s*in|sign\s*up|signup|register|create\s+account|join\s+(now|us)/i;
const MARK = '__clauseEyeContentV1';
type CollectResponse = Awaited<ReturnType<typeof resolveLinks>> & {
  ok: true;
  title: string;
  url: string;
  tier: Tier | null;
};

let epoch = 0;
let badgeOn = false;
let pillRoot: HTMLElement | null = null;
let hintTimer = 0;
let rescanTimer = 0;
const suppressed = new Set<string>();
const resolveLinks = createAgreementCollector(document, isVisible);

function pageHost(): string {
  return location.hostname;
}

function isVisible(el: HTMLElement): boolean {
  if (el.hidden) return false;
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function hasVisiblePassword(): boolean {
  for (const node of document.querySelectorAll('input[type="password"]')) {
    if (node instanceof HTMLInputElement && isVisible(node)) return true;
  }
  return false;
}

function hasEmailOrPhone(): boolean {
  for (const node of document.querySelectorAll('input')) {
    if (!(node instanceof HTMLInputElement)) continue;
    if (node.type === 'hidden' || !isVisible(node)) continue;
    if (node.type === 'email') return true;
    // 现代登录页常把字段语义放在 aria-label / label / autocomplete 里（如 Google 的
    // input[type=text][name=identifier][aria-label=邮箱或电话号码]），不能只看 placeholder。
    const labels = node.labels ? Array.from(node.labels, (label) => label.textContent ?? '') : [];
    const blob = [
      node.type, node.name, node.id, node.placeholder,
      node.getAttribute('aria-label') ?? '', node.autocomplete, ...labels,
    ].join(' ');
    if (EMAIL_OR_PHONE.test(blob)) return true;
  }
  return false;
}

function nearbyText(box: HTMLInputElement): string {
  const parts: string[] = [];
  const aria = box.getAttribute('aria-label');
  if (aria) parts.push(aria);
  const labelledBy = box.getAttribute('aria-labelledby');
  if (labelledBy) {
    for (const id of labelledBy.split(/\s+/)) {
      if (!id) continue;
      const node = document.getElementById(id);
      if (node?.textContent) parts.push(node.textContent);
    }
  }
  const labels = box.labels;
  if (labels) {
    for (const label of labels) parts.push(label.innerText);
  }
  for (const sib of [box.previousElementSibling, box.nextElementSibling]) {
    const text = sib?.textContent?.trim() ?? '';
    if (text && text.length <= 300) parts.push(text);
  }
  let node: HTMLElement | null = box.parentElement;
  while (node && node !== document.body) {
    const text = node.innerText.trim();
    if (text.length > 300) break;
    if (text) {
      parts.push(text);
      break;
    }
    node = node.parentElement;
  }
  return parts.join('\n');
}

function hasConsent(): boolean {
  for (const node of document.querySelectorAll('input[type="checkbox"]')) {
    if (!(node instanceof HTMLInputElement)) continue;
    if (!isVisible(node)) continue;
    if (CONSENT.test(nearbyText(node))) return true;
  }
  return false;
}

/** 标题 / h1 / 正文前 4000 字里出现登录、注册等字样。 */
function hasAuthWords(): boolean {
  const heading = `${document.title} ${document.querySelector('h1')?.textContent ?? ''}`;
  if (AUTH_WORDS.test(heading)) return true;
  const body = document.body?.innerText ?? '';
  return AUTH_WORDS.test(body.slice(0, 4000));
}

function collectFacts(): PageFacts {
  const h1 = document.querySelector('h1')?.textContent?.trim();
  return {
    url: location.href,
    hasPassword: hasVisiblePassword(),
    hasEmailOrPhone: hasEmailOrPhone(),
    hasConsent: hasConsent(),
    hasAuthWords: hasAuthWords(),
    title: document.title,
    h1: h1 || undefined,
    textLength: document.body?.innerText.length ?? 0,
  };
}

let domObserver: MutationObserver | null = null;
let dead = false;

/**
 * 扩展被重载 / 更新 / 卸载后，已打开标签里的旧 content script 会变成孤儿：
 * chrome.runtime.id 变 undefined，之后任何 chrome.* 调用都抛「Extension context invalidated.」。
 * 这是每个扩展都会遇到的正常生命周期，不是 bug —— 发现后静默收摊、不再刷 console。
 */
function extensionAlive(): boolean {
  try {
    return Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

function isInvalidated(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /context invalidated/i.test(message);
}

function teardown(): void {
  if (dead) return;
  dead = true;
  domObserver?.disconnect();
  domObserver = null;
  window.clearTimeout(rescanTimer);
  window.clearTimeout(hintTimer);
  removePill();
  badgeOn = false;
}

/** 统一收口：context invalidated 就收摊，其余才打 console.warn。 */
function reportError(error: unknown): void {
  if (isInvalidated(error) || !extensionAlive()) {
    teardown();
    return;
  }
  console.warn('[clause-eye]', error);
}

function post(message: object): void {
  if (dead || !extensionAlive()) {
    teardown();
    return;
  }
  try {
    chrome.runtime.sendMessage(message, () => {
      try {
        void chrome.runtime.lastError;
      } catch {
        teardown();
      }
    });
  } catch (error) {
    reportError(error);
  }
}

function syncBadge(tier: Tier | null): void {
  const on = tier === 'T2';
  if (on === badgeOn) return;
  badgeOn = on;
  post({ type: 'SET_BADGE', n: on ? 1 : 0 });
}

function clearBadge(): void {
  if (!badgeOn) return;
  badgeOn = false;
  post({ type: 'SET_BADGE', n: 0 });
}

function removePill(): void {
  window.clearTimeout(hintTimer);
  pillRoot?.remove();
  pillRoot = null;
}

function setCount(count: number): void {
  const stack = pillRoot?.shadowRoot?.querySelector('.stack');
  if (stack instanceof HTMLElement) renderPill(stack, count);
}

function renderPill(stack: HTMLElement, count: number): void {
  render(html`${pillHtml(count)}<p class="hint" role="status" hidden>${HINT_TEXT}</p>`, stack);
}

function showHint(): void {
  const hint = pillRoot?.shadowRoot?.querySelector('.hint');
  if (!(hint instanceof HTMLElement)) return;
  hint.hidden = false;
  window.clearTimeout(hintTimer);
  hintTimer = window.setTimeout(() => {
    hint.hidden = true;
  }, HINT_MS);
}

function onPillClick(host: string): void {
  try {
    chrome.runtime.sendMessage({ type: 'PILL_CLICKED', host }, (response: { ok?: boolean } | undefined) => {
      try {
        const failed = chrome.runtime.lastError != null || response?.ok === false;
        if (failed && extensionAlive()) showHint();
      } catch {
        teardown();
      }
    });
  } catch (error) {
    reportError(error);
    showHint();
  }
}

function onDismiss(host: string): void {
  suppressed.add(host);
  epoch += 1;
  removePill();
  void dismissHost(host).catch((error) => {
    reportError(error);
  });
  post({ type: 'PILL_DISMISSED', host });
}

function placeHost(host: HTMLElement): void {
  host.setAttribute('data-clause-eye-pill', '');
  host.style.setProperty('all', 'initial', 'important');
  host.style.setProperty('position', 'fixed', 'important');
  host.style.setProperty('right', '16px', 'important');
  host.style.setProperty('bottom', '16px', 'important');
  host.style.setProperty('z-index', '2147483647', 'important');
  host.style.setProperty('display', 'inline-block', 'important');
  host.style.setProperty('width', 'max-content', 'important');
  host.style.setProperty('height', 'max-content', 'important');
}

function mountPill(host: string, count: number): void {
  removePill();
  document.querySelectorAll('[data-clause-eye-pill]').forEach((node) => node.remove());

  const root = document.createElement('div');
  placeHost(root);
  const shadow = root.attachShadow({ mode: 'open' });
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(PILL_CSS);
    shadow.adoptedStyleSheets = [sheet];
  } catch (error) {
    reportError(error);
    const style = document.createElement('style');
    style.textContent = PILL_CSS;
    shadow.append(style);
  }

  const stack = document.createElement('div');
  stack.className = 'stack';
  renderPill(stack, count);
  shadow.append(stack);

  const pill = stack.querySelector('.pill');
  const close = stack.querySelector('.close');
  pill?.addEventListener('click', (event) => {
    const target = event.target;
    if (target instanceof Element && target.closest('.close')) return;
    onPillClick(host);
  });
  pill?.addEventListener('keydown', (event) => {
    if (!(event instanceof KeyboardEvent)) return;
    const target = event.target;
    if (target instanceof Element && target.closest('.close')) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    onPillClick(host);
  });
  close?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    onDismiss(host);
  });

  document.documentElement.append(root);
  pillRoot = root;
}

function isAuthTier(tier: Tier | null): boolean {
  return tier === 'T0' || tier === 'T1';
}

async function syncPill(token: number): Promise<void> {
  const host = pageHost();
  // await 期间可能已经切页；过期的这一轮不能按旧 tier 把 pill 挂上去。
  const stillAuth = () => token === epoch && isAuthTier(detectTier(collectFacts()));

  if (!isAuthTier(detectTier(collectFacts()))) {
    removePill();
    return;
  }

  const settings = await loadSettings();
  if (!stillAuth()) {
    if (token === epoch) removePill();
    return;
  }
  if (!settings.autoPill || suppressed.has(host)) {
    removePill();
    return;
  }

  const { links } = await resolveLinks(true);
  if (!stillAuth()) {
    if (token === epoch) removePill();
    return;
  }
  if (links.length === 0) {
    removePill();
    return;
  }
  if (pillRoot?.isConnected) {
    setCount(links.length);
    return;
  }

  const allowed = await shouldShowPill(host);
  if (!stillAuth()) {
    if (token === epoch) removePill();
    return;
  }
  if (!allowed) return;
  mountPill(host, links.length);
}

function onMessage(message: unknown, _sender: chrome.runtime.MessageSender, sendResponse: (response?: unknown) => void): boolean | undefined {
  if (dead || !extensionAlive()) {
    teardown();
    return;
  }
  if (!message || typeof message !== 'object') return;
  const request = message as { type?: unknown; diagnose?: unknown };
  if (request.type !== 'COLLECT_LINKS') return;
  void (async () => {
    try {
      const tier = detectTier(collectFacts());
      const collected = await resolveLinks(isAuthTier(tier));
      if (import.meta.env.MODE === 'development' && request.diagnose === true) {
        const links = collected.links.filter(({ href }) => isJdInlineAgreement(href));
        if (links.length > 0) {
          const extracted = readJdSections();
          for (const { href } of links) {
            const agreement = jdAgreementText(extracted, href);
            if (!agreement) continue;
            const normalized = normalizeText(agreement.text);
            const batches = batchChunks(normalized);
            console.groupCollapsed(`[clause-eye] ${agreement.title} · ${normalized.length} 字符 · ${batches.length} 批`);
            console.log('提取正文', agreement.text);
            console.log('系统提示词（每批相同）', SYSTEM_PROMPT);
            batches.forEach((batch, index) => {
              console.log(`请求 ${index + 1}/${batches.length} [${batch.start}, ${batch.end})`, buildUserPrompt(batch.text, batch.heading));
            });
            console.groupEnd();
          }
        }
      }
      sendResponse({
        ...collected,
        ok: true,
        title: document.title,
        url: location.href,
        tier,
      } satisfies CollectResponse);
    } catch (error) {
      reportError(error);
      try {
        sendResponse({ ok: false });
      } catch {
        /* 端口已断，忽略 */
      }
    }
  })();
  return true;
}

function schedule(): void {
  if (dead || !extensionAlive()) {
    teardown();
    return;
  }
  window.clearTimeout(rescanTimer);
  rescanTimer = window.setTimeout(() => {
    void runDetect();
  }, RESCAN_MS);
}

function hookHistory(): void {
  const originalPush = history.pushState.bind(history);
  const originalReplace = history.replaceState.bind(history);
  history.pushState = function (data: unknown, unused: string, url?: string | URL | null): void {
    originalPush(data, unused, url);
    schedule();
  };
  history.replaceState = function (data: unknown, unused: string, url?: string | URL | null): void {
    originalReplace(data, unused, url);
    schedule();
  };
}

async function runDetect(): Promise<void> {
  const token = ++epoch;
  try {
    syncBadge(detectTier(collectFacts()));
    await syncPill(token);
    if (token === epoch) syncBadge(detectTier(collectFacts()));
  } catch (error) {
    reportError(error);
  }
}

/**
 * 登录/注册弹窗（T1）大多不在 URL 上体现：点击「登录」后 DOM 才插进一个密码框，
 * 或者把一个隐藏的弹窗切成可见（改 class/style）。所以既要看子节点，也要看少量属性。
 */
function observeDom(): void {
  if (typeof MutationObserver === 'undefined' || !document.documentElement) return;
  let timer = 0;
  const observer = new MutationObserver(() => {
    if (timer) return;
    timer = window.setTimeout(() => {
      timer = 0;
      if (!document.hidden) schedule();
    }, RESCAN_MS);
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['id', 'class', 'href', 'style', 'hidden', 'aria-hidden', 'open'],
  });
  domObserver = observer;
}

function start(): void {
  hookHistory();
  window.addEventListener('popstate', schedule);
  window.addEventListener('hashchange', schedule);
  window.addEventListener('load', schedule);
  window.addEventListener('pagehide', clearBadge);
  window.setTimeout(schedule, 1500); // SPA / 懒渲染：首屏之后再复查一次
  observeDom();
  chrome.runtime.onMessage.addListener(onMessage);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      void runDetect();
    }, { once: true });
  } else {
    void runDetect();
  }
}

function claim(): boolean {
  const scope = globalThis as typeof globalThis & { [MARK]?: boolean };
  if (scope[MARK]) return false;
  scope[MARK] = true;
  return true;
}

if (claim()) start();
