import { describe, expect, it } from 'vitest';
import { fetchDoc } from '../../src/adapters/fetchDoc';

const SENTENCE = '本协议适用于全部用户。'.repeat(20);

function page(body: string, status = 200, contentType = 'text/html; charset=utf-8'): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': contentType },
  });
}

function install(response: Response | (() => Promise<Response>)): {
  fetchImpl: typeof fetch;
  calls: { url: string; init: RequestInit | undefined }[];
} {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    return typeof response === 'function' ? response() : response;
  };
  return { fetchImpl, calls };
}

describe('fetchDoc', () => {
  it('returns title and text for a 200 html document', async () => {
    const html = `<title>知乎协议</title><script>if (a < b) bad();</script><p>${SENTENCE}</p>`;
    const { fetchImpl, calls } = install(page(html));

    const result = await fetchDoc('https://example.com/terms', fetchImpl, { timeoutMs: 1000 });

    expect(result.ok).toBe(true);
    expect(result.title).toBe('知乎协议');
    expect(result.text).toContain(SENTENCE);
    expect(result.text!.length).toBeGreaterThanOrEqual(200);
    expect(result.text).not.toContain('<');
    expect(result.text).not.toContain('bad()');
    expect(result.reason).toBeUndefined();
    expect(calls[0]?.url).toBe('https://example.com/terms');
    expect(calls[0]?.init?.headers).toEqual({ Accept: 'text/html,application/xhtml+xml' });
    expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('returns http status when the response is not 2xx', async () => {
    const { fetchImpl } = install(page(`<p>${SENTENCE}</p>`, 404));
    await expect(fetchDoc('https://example.com/missing', fetchImpl, { timeoutMs: 1000 })).resolves.toEqual({
      ok: false,
      status: 404,
      reason: 'http-404',
    });
  });

  it('decodes GBK bytes using the server charset instead of interpreting them as UTF-8', async () => {
    const gbk = Uint8Array.from(Array.from({ length: 110 }, () => [0xce, 0xd2, 0xc3, 0xc7]).flat());
    const { fetchImpl } = install(new Response(gbk, { headers: { 'content-type': 'text/html;charset=GBK' } }));
    await expect(fetchDoc('https://example.com/terms', fetchImpl)).resolves.toEqual({
      ok: true,
      text: '我们'.repeat(110),
    });
  });

  it('rejects non-html content types', async () => {
    const { fetchImpl } = install(page(`%PDF-1.7\n${'甲'.repeat(300)}`, 200, 'application/pdf'));
    await expect(fetchDoc('https://example.com/file.pdf', fetchImpl, { timeoutMs: 1000 })).resolves.toEqual({
      ok: false,
      reason: 'non-html',
    });
  });

  it('rejects html that extracts to fewer than 200 characters', async () => {
    const { fetchImpl } = install(page('<title>短</title><p>只有几个字</p>'));
    await expect(fetchDoc('https://example.com/short', fetchImpl, { timeoutMs: 1000 })).resolves.toEqual({
      ok: false,
      reason: 'too-short',
    });
  });

  it('maps a thrown AbortError to timeout', async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new DOMException('The operation was aborted', 'AbortError');
    };
    await expect(fetchDoc('https://example.com/abort', fetchImpl, { timeoutMs: 1000 })).resolves.toEqual({
      ok: false,
      reason: 'timeout',
    });
  });

  it('maps an aborted request to timeout', async () => {
    const fetchImpl: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) {
          reject(new Error('missing signal'));
          return;
        }
        const abort = () => reject(new DOMException('The operation was aborted', 'AbortError'));
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
      });

    await expect(fetchDoc('https://example.com/slow', fetchImpl, { timeoutMs: 30 })).resolves.toEqual({
      ok: false,
      reason: 'timeout',
    });
  });

  it('maps a thrown error to a network reason', async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new Error('ECONNRESET');
    };
    await expect(fetchDoc('https://example.com/down', fetchImpl, { timeoutMs: 1000 })).resolves.toEqual({
      ok: false,
      reason: 'network:ECONNRESET',
    });
  });
});
