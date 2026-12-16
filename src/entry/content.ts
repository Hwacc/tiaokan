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
/** 协议名文案（弹窗里常见 <span>用户协议</span> 这类无 href 的节点）。 */
const LEGAL_NODE =
  /用户协议|用户使用协议|服务协议|服务条款|使用协议|隐私政策|隐私保护指引|隐私权政策|隐私协议|个人信息保护|terms of service|privacy policy|terms and conditions|user agreement/i;
const PROBE_WAIT_MS = 80;
const PROBE_COOLDOWN_MS = 2000;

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
const probeCache: { href: string; links: string[]; at: number } = { href: '', links: [], at: 0 };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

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
  activeHost = null;
}

/** 统一收口：context invalidated 就收摊，其余才打 console.warn。 */
function reportError(error: unknown): void {
  if (isInvalidated(error) || !extensionAlive()) {
    teardown();
    return;
  }
  console.warn('[tiaokan]', error);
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
  activeHost = null;
  removePill();
  void dismissHost(host).catch((error) => {
    reportError(error);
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
    reportError(error);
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

/**
 * 找「像协议名、但没有 href」的可点节点：只认认证表单容器里（往上 6 层内有 input）的可见节点，
 * 取最内层的那个，避免点到整块协议说明容器。
 */
function findLegalTextNodes(): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const node of document.querySelectorAll<HTMLElement>('span, div, button, p, label')) {
    if (node.closest('[data-tiaokan-pill]')) continue;
    if (node.querySelector('input, textarea, select')) continue;
    const text = (node.textContent ?? '').trim();
    if (!text || text.length > 60 || !LEGAL_NODE.test(text)) continue;
    if (!isVisible(node)) continue;
    const hasMatchingChild = Array.from(node.children).some((child) => LEGAL_NODE.test((child.textContent ?? '').trim()));
    if (hasMatchingChild) continue;
    let ancestor: HTMLElement | null = node.parentElement;
    let insideForm = false;
    for (let depth = 0; depth < 6 && ancestor; depth++) {
      if (ancestor.querySelector('input')) {
        insideForm = true;
        break;
      }
      ancestor = ancestor.parentElement;
    }
    if (!insideForm) continue;
    out.push(node);
    if (out.length >= 6) break;
  }
  return out;
}

/**
 * 探测无 href 的协议节点：MAIN 世界的 content-main.ts 钩住了 window.open，会把地址写进
 * documentElement.dataset.tiaokanOpened。这里设 dataset.tiaokanSuppressOpen='1' 后派发一次 click，
 * 读回地址再清掉标记（所以真实浏览器里不会弹新窗口；页面若用 location 跳转则拦不住，见 README 已知限制）。
 */
async function probeOpenLinks(): Promise<string[]> {
  const href = location.href;
  if (probeCache.href === href) {
    if (probeCache.links.length > 0) return probeCache.links;
    if (probeCache.at > 0 && Date.now() - probeCache.at < PROBE_COOLDOWN_MS) return [];
  }
  const nodes = findLegalTextNodes();
  if (nodes.length === 0) {
    probeCache.href = href;
    probeCache.links = [];
    probeCache.at = 0;
    return [];
  }
  const found: string[] = [];
  const root = document.documentElement;
  for (const node of nodes.slice(0, 4)) {
    delete root.dataset.tiaokanOpened;
    root.dataset.tiaokanSuppressOpen = '1';
    try {
      node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    } catch {
      /* ignore */
    }
    await sleep(PROBE_WAIT_MS);
    const raw = root.dataset.tiaokanOpened;
    delete root.dataset.tiaokanSuppressOpen;
    delete root.dataset.tiaokanOpened;
    if (!raw) continue;
    try {
      const abs = new URL(raw, location.href).href;
      if (/^https?:/.test(abs) && !found.includes(abs)) found.push(abs);
    } catch {
      /* ignore */
    }
  }
  probeCache.href = href;
  probeCache.links = found;
  probeCache.at = Date.now();
  return found;
}

/** 先看页面锚点；一条都没有时再探测弹窗里「span + JS」型协议节点。 */
async function resolveLinks(): Promise<string[]> {
  const anchored = pickLegalLinks(collectAnchors());
  if (anchored.length > 0) return anchored;
  return probeOpenLinks();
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

  const links = await resolveLinks();
  if (!stillAuth()) {
    if (token === epoch) leavePill();
    return;
  }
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

  const count = links.length;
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
    reportError(error);
  }
}

function onMessage(message: unknown, _sender: chrome.runtime.MessageSender, sendResponse: (response?: unknown) => void): boolean | undefined {
  if (dead || !extensionAlive()) {
    teardown();
    return;
  }
  if (!message || typeof message !== 'object') return;
  if ((message as { type?: unknown }).type !== 'COLLECT_LINKS') return;
  void (async () => {
    try {
      const links = await resolveLinks();
      sendResponse({
        ok: true,
        links,
        title: document.title,
        url: location.href,
        tier: detectTier(collectFacts()),
      } satisfies CollectResponse);
    } catch (error) {
      reportError(error);
      try {
        sendResponse({ ok: false } as unknown as CollectResponse);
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
    attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'open'],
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
