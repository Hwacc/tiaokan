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
