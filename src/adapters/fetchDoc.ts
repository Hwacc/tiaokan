import { htmlToText } from './htmlToText';

export interface FetchDocResult {
  ok: boolean;
  text?: string;
  title?: string;
  status?: number;
  reason?: string;
}

const ALLOWED_TYPES = new Set(['text/html', 'text/plain', 'application/xhtml+xml']);

/** 拉取文档并抽成纯文本。超时和网络错误返回 reason，不抛出。 */
export async function fetchDoc(
  url: string,
  fetchImpl: typeof fetch = fetch,
  opts?: { timeoutMs?: number },
): Promise<FetchDocResult> {
  const timeoutMs = opts?.timeoutMs ?? 15000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      headers: { Accept: 'text/html,application/xhtml+xml' },
    });

    if (!response.ok) {
      return { ok: false, status: response.status, reason: `http-${response.status}` };
    }

    const mediaType = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_TYPES.has(mediaType)) {
      return { ok: false, reason: 'non-html' };
    }

    const { title, text } = htmlToText(await response.text());
    if (text.length < 200) {
      return { ok: false, reason: 'too-short' };
    }
    return title ? { ok: true, text, title } : { ok: true, text };
  } catch (error) {
    if (isTimeout(error)) return { ok: false, reason: 'timeout' };
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: `network:${message}` };
  } finally {
    clearTimeout(timer);
  }
}

function isTimeout(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const name = (error as { name?: unknown }).name;
  return name === 'AbortError' || name === 'TimeoutError';
}
