import { CLASS_ORDER } from '../core/taxonomy';
import type { ClauseClass } from '../core/types';
import { resolveArea, type StorageLike } from './area';

export type { StorageLike } from './area';

const SETTINGS_KEY = 'settings';

const CLASS_SET = new Set<string>(CLASS_ORDER);

export interface Settings {
  baseUrl: string;
  model: string;
  apiKey: string;
  focus: ClauseClass[];
  autoPill: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  apiKey: '',
  focus: [],
  autoPill: true,
};

function isClauseClass(value: unknown): value is ClauseClass {
  return typeof value === 'string' && CLASS_SET.has(value);
}

function readFocus(value: unknown, fallback: ClauseClass[]): ClauseClass[] {
  if (!Array.isArray(value)) return [...fallback];
  return value.filter(isClauseClass);
}

function readSettings(raw: unknown): Settings {
  const stored =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Partial<Record<keyof Settings, unknown>>)
      : {};
  return {
    baseUrl: typeof stored.baseUrl === 'string' ? stored.baseUrl : DEFAULT_SETTINGS.baseUrl,
    model: typeof stored.model === 'string' ? stored.model : DEFAULT_SETTINGS.model,
    apiKey: typeof stored.apiKey === 'string' ? stored.apiKey : DEFAULT_SETTINGS.apiKey,
    focus: readFocus(stored.focus, DEFAULT_SETTINGS.focus),
    autoPill: typeof stored.autoPill === 'boolean' ? stored.autoPill : DEFAULT_SETTINGS.autoPill,
  };
}

/** 缺字段用默认值补齐；focus 中不属于 ClauseClass 的项丢掉。 */
export async function loadSettings(area?: StorageLike): Promise<Settings> {
  const store = resolveArea(area);
  const data = await store.get([SETTINGS_KEY]);
  return readSettings(data[SETTINGS_KEY]);
}

/** 读出当前设置，叠上 patch，写回并返回完整结果。非法 focus 值会被滤掉。 */
export async function saveSettings(patch: Partial<Settings>, area?: StorageLike): Promise<Settings> {
  const store = resolveArea(area);
  const current = await loadSettings(store);
  const next: Settings = {
    baseUrl: typeof patch.baseUrl === 'string' ? patch.baseUrl : current.baseUrl,
    model: typeof patch.model === 'string' ? patch.model : current.model,
    apiKey: typeof patch.apiKey === 'string' ? patch.apiKey : current.apiKey,
    focus: Array.isArray(patch.focus) ? patch.focus.filter(isClauseClass) : [...current.focus],
    autoPill: typeof patch.autoPill === 'boolean' ? patch.autoPill : current.autoPill,
  };
  await store.set({ [SETTINGS_KEY]: next });
  return next;
}
