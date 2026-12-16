import { resolveArea, type StorageLike } from './area';

const HISTORY_KEY = 'history';
const MAX_HISTORY = 200;

export interface HistoryEntry {
  host: string;
  title: string;
  url: string;
  docUrl?: string;
  docTitle?: string;
  docHash: string;
  headline: string;
  lampCounts: { red: number; amber: number; green: number };
  at: string;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function readEntry(value: unknown): HistoryEntry | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const lamp = raw.lampCounts;
  if (!lamp || typeof lamp !== 'object' || Array.isArray(lamp)) return null;
  const counts = lamp as Record<string, unknown>;
  if (
    typeof raw.host !== 'string' ||
    typeof raw.title !== 'string' ||
    typeof raw.url !== 'string' ||
    typeof raw.docHash !== 'string' ||
    typeof raw.headline !== 'string' ||
    typeof raw.at !== 'string' ||
    !isCount(counts.red) ||
    !isCount(counts.amber) ||
    !isCount(counts.green)
  ) {
    return null;
  }
  return {
    host: raw.host,
    title: raw.title,
    url: raw.url,
    ...(typeof raw.docUrl === 'string' && raw.docUrl ? { docUrl: raw.docUrl } : {}),
    ...(typeof raw.docTitle === 'string' && raw.docTitle ? { docTitle: raw.docTitle } : {}),
    docHash: raw.docHash,
    headline: raw.headline,
    lampCounts: { red: counts.red, amber: counts.amber, green: counts.green },
    at: raw.at,
  };
}

function readHistory(raw: unknown): HistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const entry = readEntry(item);
    return entry ? [entry] : [];
  });
}

function cloneEntry(entry: HistoryEntry): HistoryEntry {
  return {
    host: entry.host,
    title: entry.title,
    url: entry.url,
    ...(entry.docUrl ? { docUrl: entry.docUrl } : {}),
    ...(entry.docTitle ? { docTitle: entry.docTitle } : {}),
    docHash: entry.docHash,
    headline: entry.headline,
    lampCounts: { ...entry.lampCounts },
    at: entry.at,
  };
}

/** 新的在前。 */
export async function listHistory(area?: StorageLike): Promise<HistoryEntry[]> {
  const store = resolveArea(area);
  const data = await store.get([HISTORY_KEY]);
  return readHistory(data[HISTORY_KEY]);
}

/**
 * 同站同协议更新到最前；无协议地址时用正文哈希去重。
 * 超过 200 条时丢掉最旧的。
 */
export async function addHistory(entry: HistoryEntry, area?: StorageLike): Promise<HistoryEntry[]> {
  const store = resolveArea(area);
  const current = await listHistory(store);
  const rest = current.filter((item) => item.host !== entry.host ||
    (item.docUrl && entry.docUrl ? item.docUrl !== entry.docUrl : item.docHash !== entry.docHash));
  const next = [cloneEntry(entry), ...rest].slice(0, MAX_HISTORY);
  await store.set({ [HISTORY_KEY]: next });
  return next.map(cloneEntry);
}

export async function clearHistory(area?: StorageLike): Promise<void> {
  const store = resolveArea(area);
  await store.remove([HISTORY_KEY]);
}
