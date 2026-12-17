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
      cache: 'no-cache',
      headers: { Accept: 'text/html,application/xhtml+xml' },
    });

    if (!response.ok) {
      return { ok: false, status: response.status, reason: `http-${response.status}` };
    }

    const contentType = response.headers.get('content-type') ?? '';
    const mediaType = contentType.split(';')[0].trim().toLowerCase();
    if (!ALLOWED_TYPES.has(mediaType)) {
      return { ok: false, reason: 'non-html' };
    }

    const bytes = await response.arrayBuffer();
    const charset = /\bcharset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1] ??
      /<meta\b[^>]*\bcharset\s*=\s*["']?([\w-]+)/i.exec(new TextDecoder().decode(bytes.slice(0, 1024)))?.[1] ??
      'utf-8';
    let decoder: TextDecoder;
    try {
      decoder = new TextDecoder(charset);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      return { ok: false, reason: 'unsupported-charset' };
    }
    const { title, text } = htmlToText(decoder.decode(bytes));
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
