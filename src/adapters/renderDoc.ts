import type { FetchDocResult } from './fetchDoc';

const LOAD_TIMEOUT_MS = 15000;
const POLL_MS = 400;
const SETTLE_TIMEOUT_MS = 8000;
const MIN_TEXT = 200;
const STABLE_ROUNDS = 2;

interface TabDoc {
  url: string;
  title: string;
  text: string;
}

/** 注入到标签页里读正文。executeScript 会序列化函数体，里面不能引用模块里的任何绑定。 */
function readTabDoc(): TabDoc {
  return {
    url: location.href,
    title: document.title,
    text: document.body?.innerText ?? '',
  };
}

/**
 * 用后台标签页真正渲染一页再读 innerText。
 * 有些协议页是 JS 注入 / SPA 壳（百度：`#mod-agreement-text` 由 agreement_pc.js 灌入，
 * `privacy.baidu.com/policy/PrivacyPolicy` 整页是前端渲染），plain fetch 只能拿到几十字的壳 →
 * fetchDoc 判 too-short。这时开一个 inactive 标签页等它渲染，读完就关。
 */
export async function renderDocInTab(url: string): Promise<FetchDocResult> {
  let tabId: number | undefined;
  try {
    const tab = await chrome.tabs.create({ url, active: false });
    tabId = tab.id;
    if (tabId == null) return { ok: false, reason: 'no-tab' };

    const loadDeadline = Date.now() + LOAD_TIMEOUT_MS;
    for (;;) {
      const current = await chrome.tabs.get(tabId);
      if (current.status === 'complete') break;
      if (Date.now() > loadDeadline) return { ok: false, reason: 'timeout' };
      await sleep(250);
    }

    let best: TabDoc | null = null;
    let lastLen = -1;
    let stable = 0;
    const settleDeadline = Date.now() + SETTLE_TIMEOUT_MS;
    for (;;) {
      let doc: TabDoc | null = null;
      try {
        const [injected] = await chrome.scripting.executeScript({ target: { tabId }, func: readTabDoc });
        doc = (injected?.result as TabDoc | undefined) ?? null;
      } catch {
        // 页面还在跳转 / 被重定向时 executeScript 会抛错，下一轮再试
      }
      if (doc) {
        if (!best || doc.text.length > best.text.length) best = doc;
        if (doc.text.length === lastLen) stable += 1;
        else stable = 0;
        lastLen = doc.text.length;
        if (doc.text.length >= MIN_TEXT && stable >= STABLE_ROUNDS) break;
      }
      if (Date.now() > settleDeadline) break;
      await sleep(POLL_MS);
    }

    if (!best || best.text.length < MIN_TEXT) return { ok: false, reason: 'too-short' };
    return best.title ? { ok: true, text: best.text, title: best.title } : { ok: true, text: best.text };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: `render:${message}` };
  } finally {
    if (tabId != null) {
      try {
        await chrome.tabs.remove(tabId);
      } catch {
        // 标签可能已被用户关掉
      }
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
