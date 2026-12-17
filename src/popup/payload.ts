import type { Result } from '../core/types';

export interface LastPayload {
  result: Result;
  docUrl: string;
  docTitle: string;
  contexts: Record<string, string>;
  serviceName?: string;
  analysisSource?: string;
}
