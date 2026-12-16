import { resolveArea, type StorageLike } from './area';

const DISMISSED_KEY = 'dismissed';
const LAST_PILL_AT_KEY = 'lastPillAt';
const DAY_MS = 24 * 60 * 60 * 1000;

function readMap(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return { ...(raw as Record<string, unknown>) };
}

function shownAt(map: Record<string, unknown>, host: string): number | undefined {
  const value = map[host];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** host 已关闭则不再出现；距上次出现不足 24 小时也不出现。 */
export async function shouldShowPill(
  host: string,
  now: number = Date.now(),
  area?: StorageLike,
): Promise<boolean> {
  const store = resolveArea(area);
  const data = await store.get([DISMISSED_KEY, LAST_PILL_AT_KEY]);
  const dismissed = readMap(data[DISMISSED_KEY]);
  if (dismissed[host] === true) return false;
  const at = shownAt(readMap(data[LAST_PILL_AT_KEY]), host);
  if (at !== undefined && now - at < DAY_MS) return false;
  return true;
}

export async function markPillShown(
  host: string,
  now: number = Date.now(),
  area?: StorageLike,
): Promise<void> {
  const store = resolveArea(area);
  const data = await store.get([LAST_PILL_AT_KEY]);
  const map = readMap(data[LAST_PILL_AT_KEY]);
  map[host] = now;
  await store.set({ [LAST_PILL_AT_KEY]: map });
}

/** 该 host 之后不再自动出 pill。 */
export async function dismissHost(host: string, area?: StorageLike): Promise<void> {
  const store = resolveArea(area);
  const data = await store.get([DISMISSED_KEY]);
  const map = readMap(data[DISMISSED_KEY]);
  map[host] = true;
  await store.set({ [DISMISSED_KEY]: map });
}

/** 重测/开发用：清掉所有 host 的「已关闭 / 上次出现」记录。 */
export async function resetPillState(area?: StorageLike): Promise<void> {
  await resolveArea(area).remove([DISMISSED_KEY, LAST_PILL_AT_KEY]);
}
