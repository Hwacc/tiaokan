import { detectTier, type PageFacts, type Tier } from '../adapters/detect';
import { pickLegalLinks, type AnchorLike } from '../adapters/legalLinks';
import { PILL_CSS, pillHtml } from '../adapters/pill';
import { loadSettings } from '../storage/settings';
import { dismissHost, markPillShown, shouldShowPill } from '../storage/pillState';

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
const MARK = '__tiaokanContentV1';

interface CollectResponse {
  ok: true;
  links: string[];
  title: string;
  url: string;
  tier: Tier | null;
}

let epoch = 0;
let badgeOn = false;
let activeHost: string | null = null;
let pillRoot: HTMLElement | null = null;
let hintTimer = 0;
let rescanTimer = 0;
const suppressed = new Set<string>();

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
    const blob = `${node.type} ${node.name} ${node.id} ${node.placeholder}`;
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

function collectAnchors(): AnchorLike[] {
  const links: AnchorLike[] = [];
  for (const node of document.querySelectorAll('a[href]')) {
    if (!(node instanceof HTMLAnchorElement)) continue;
    links.push({ text: node.textContent ?? '', href: node.href });
  }
  return links;
}

function post(message: object): void {
  try {
    chrome.runtime.sendMessage(message, () => {
      void chrome.runtime.lastError;
    });
  } catch (error) {
    console.warn('[tiaokan]', error);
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
  const node = pillRoot?.shadowRoot?.querySelector('[data-count]');
  if (node) node.textContent = `· ${count} 份协议`;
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
      const failed = chrome.runtime.lastError != null || response?.ok === false;
      if (failed) showHint();
    });
  } catch (error) {
    console.warn('[tiaokan]', error);
    showHint();
  }
}

function onDismiss(host: string): void {
  suppressed.add(host);
  epoch += 1;
  activeHost = null;
  removePill();
  void dismissHost(host).catch((error) => {
    console.warn('[tiaokan]', error);
  });
  post({ type: 'PILL_DISMISSED', host });
}

function placeHost(host: HTMLElement): void {
  host.setAttribute('data-tiaokan-pill', '');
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
  document.querySelectorAll('[data-tiaokan-pill]').forEach((node) => node.remove());

  const root = document.createElement('div');
  placeHost(root);
  const shadow = root.attachShadow({ mode: 'open' });
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(PILL_CSS);
    shadow.adoptedStyleSheets = [sheet];
  } catch (error) {
    console.warn('[tiaokan]', error);
    const style = document.createElement('style');
    style.textContent = PILL_CSS;
    shadow.append(style);
  }

  const stack = document.createElement('div');
  stack.className = 'stack';
  stack.innerHTML = `${pillHtml(count)}<p class="hint" role="status" hidden>${HINT_TEXT}</p>`;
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

function leavePill(): void {
  activeHost = null;
  removePill();
}

async function syncPill(token: number): Promise<void> {
  const host = pageHost();
  // await 期间可能已经切页；过期的这一轮不能按旧 tier 把 pill 挂上去。
  const stillAuth = () => token === epoch && isAuthTier(detectTier(collectFacts()));

  if (!isAuthTier(detectTier(collectFacts()))) {
    leavePill();
    return;
  }

  const settings = await loadSettings();
  if (!stillAuth()) {
    if (token === epoch) leavePill();
    return;
  }
  if (!settings.autoPill || suppressed.has(host)) {
    leavePill();
    return;
  }

  const links = pickLegalLinks(collectAnchors());
  if (links.length === 0) {
    leavePill();
    return;
  }
  if (activeHost === host && pillRoot?.isConnected) {
    setCount(links.length);
    return;
  }

  const resume = activeHost === host;
  if (!resume) {
    const allowed = await shouldShowPill(host);
    if (!stillAuth()) {
      if (token === epoch) leavePill();
      return;
    }
    if (suppressed.has(host) || !allowed) return;
  }

  const count = pickLegalLinks(collectAnchors()).length;
  if (!stillAuth() || count === 0) {
    if (token === epoch) leavePill();
    return;
  }

  mountPill(host, count);
  activeHost = host;
  if (resume) return;
  try {
    await markPillShown(host);
  } catch (error) {
    console.warn('[tiaokan]', error);
  }
}

function collectResponse(): CollectResponse {
  return {
    ok: true,
    links: pickLegalLinks(collectAnchors()),
    title: document.title,
    url: location.href,
    tier: detectTier(collectFacts()),
  };
}

function onMessage(message: unknown, _sender: chrome.runtime.MessageSender, sendResponse: (response?: unknown) => void): boolean | undefined {
  if (!message || typeof message !== 'object') return;
  if ((message as { type?: unknown }).type !== 'COLLECT_LINKS') return;
  sendResponse(collectResponse());
  return true;
}

function schedule(): void {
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
    console.warn('[tiaokan]', error);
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
    attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'open'],
  });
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
