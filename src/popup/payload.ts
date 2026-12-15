import type { Result } from '../core/types';

/** `last:${host}` 里 background 写下的结果，加上 popup 补的展示字段。 */
export interface LastPayload {
  result: Result;
  docUrl: string;
  docTitle: string;
  contexts: Record<string, string>;
  serviceName?: string;
  linkCount?: number;
}
