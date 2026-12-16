import { resolveArea, type StorageLike } from './area';

const DISMISSED_KEY = 'dismissed';

function readMap(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return { ...(raw as Record<string, unknown>) };
}

export async function shouldShowPill(host: string, area?: StorageLike): Promise<boolean> {
  const data = await resolveArea(area).get([DISMISSED_KEY]);
  return readMap(data[DISMISSED_KEY])[host] !== true;
}

/** 该 host 之后不再自动出 pill。 */
export async function dismissHost(host: string, area?: StorageLike): Promise<void> {
  const store = resolveArea(area);
  const data = await store.get([DISMISSED_KEY]);
  const map = readMap(data[DISMISSED_KEY]);
  map[host] = true;
  await store.set({ [DISMISSED_KEY]: map });
}

/** 清掉所有 host 的「已关闭」记录。 */
export async function resetPillState(area?: StorageLike): Promise<void> {
  await resolveArea(area).remove([DISMISSED_KEY]);
}
