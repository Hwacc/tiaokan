export const ALL_HOSTS = '*://*/*';

const SCRIPT_ID = 'clause-eye';
const MAIN_SCRIPT_ID = 'clause-eye-main';

/** 是否已经拿到全部站点的可选主机权限。 */
export async function hasHostPermission(): Promise<boolean> {
  return chrome.permissions.contains({ origins: [ALL_HOSTS] });
}

/**
 * 有主机权限就注册 content script；没有就把已注册的卸掉。
 * 已经注册过则不动（更新留给下次安装）。
 */
export async function syncContentScript(): Promise<void> {
  const registered = await chrome.scripting.getRegisteredContentScripts();
  const ids = new Set(registered.map((script) => script.id));

  if (await hasHostPermission()) {
    const missing: chrome.scripting.RegisteredContentScript[] = [];
    if (!ids.has(SCRIPT_ID)) {
      missing.push({
        id: SCRIPT_ID,
        matches: [ALL_HOSTS],
        js: ['content.js'],
        runAt: 'document_start',
        persistAcrossSessions: true,
      });
    }
    if (!ids.has(MAIN_SCRIPT_ID)) {
      missing.push({
        id: MAIN_SCRIPT_ID,
        matches: [ALL_HOSTS],
        js: ['content-main.js'],
        runAt: 'document_start',
        persistAcrossSessions: true,
        world: 'MAIN',
      });
    }
    if (missing.length > 0) await chrome.scripting.registerContentScripts(missing);
    return;
  }

  const stale = [SCRIPT_ID, MAIN_SCRIPT_ID].filter((id) => ids.has(id));
  if (stale.length > 0) await chrome.scripting.unregisterContentScripts({ ids: stale });
}

/**
 * 刚拿到主机权限时，已经打开的标签不会自动跑新注册的 content script（要等下一次导航）。
 * 这里对当前所有 http(s) 标签补注入一次；content 里有 claim() 守卫，重复注入无害。
 */
export async function injectIntoOpenTabs(): Promise<void> {
  if (!(await hasHostPermission())) return;
  let tabs: chrome.tabs.Tab[] = [];
  try {
    tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
  } catch (error) {
    console.warn('[clause-eye]', error);
    return;
  }
  await Promise.all(
    tabs.map(async (tab) => {
      if (tab.id == null) return;
      // 先 MAIN 世界的 window.open 钩子，再隔离世界的 content script
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content-main.js'], world: 'MAIN' });
      } catch {
        // chrome:// 、扩展页、已崩溃的标签会抛错，忽略
      }
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
      } catch {
        // 同上
      }
    }),
  );
}
