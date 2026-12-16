export const ALL_HOSTS = '*://*/*';

const SCRIPT_ID = 'tiaokan';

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
  const exists = registered.some((script) => script.id === SCRIPT_ID);

  if (await hasHostPermission()) {
    if (exists) return;
    await chrome.scripting.registerContentScripts([
      {
        id: SCRIPT_ID,
        matches: [ALL_HOSTS],
        js: ['content.js'],
        runAt: 'document_start',
        persistAcrossSessions: true,
      },
    ]);
    return;
  }

  if (exists) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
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
    console.warn('[tiaokan]', error);
    return;
  }
  await Promise.all(
    tabs.map(async (tab) => {
      if (tab.id == null) return;
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
      } catch {
        // chrome:// 、扩展页、已崩溃的标签会抛错，忽略
      }
    }),
  );
}
