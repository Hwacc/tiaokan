/** 可注入的 chrome.storage.local 最小表面。单测传入内存实现，生产默认走扩展存储。 */
export interface StorageLike {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string[]): Promise<void>;
}

function chromeArea(): StorageLike {
  const local = chrome.storage.local;
  return {
    get(keys) {
      return local.get(keys);
    },
    set(items) {
      return local.set(items);
    },
    remove(keys) {
      return local.remove(keys);
    },
  };
}

export function resolveArea(area?: StorageLike): StorageLike {
  return area ?? chromeArea();
}
