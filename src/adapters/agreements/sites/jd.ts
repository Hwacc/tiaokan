import { htmlToText } from '../../htmlToText';
import type { SiteAgreementStrategy } from './index';

const documents = new Map([
  ['#clause-eye-jd-terms', '京东用户服务协议'],
  ['#clause-eye-jd-privacy', '京东基本功能隐私政策'],
]);

export function isJdRegistration(page: URL): boolean {
  return page.origin === 'https://reg.jd.com' && page.pathname === '/reg/person';
}

export function isJdInlineAgreement(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const page = new URL(url);
  return isJdRegistration(page) && documents.has(page.hash);
}

// Also serialized by chrome.scripting.executeScript; keep it independent of module bindings.
export function readJdSections(doc: Document = document): { page: string; sections: Record<string, string> } {
  const sections: Record<string, string> = {};
  const page = new URL(doc.URL);
  page.hash = '';
  const body = page.origin === 'https://reg.jd.com' && page.pathname === '/reg/person'
    ? doc.querySelector('#privacyProtocolNew > .protocol-con') : null;
  if (!body) return { page: page.href, sections };

  const headings = [...body.querySelectorAll('p, h1, h2, h3, h4')];
  const standaloneTitle = (node: Element) => (node.textContent ?? '').replace(/\s/g, '').replace(/^《|》$/g, '');
  const terms = headings.find((node) =>
    standaloneTitle(node) === '京东用户服务协议' && !node.querySelector('a[href]'));
  const privacy = headings.find((node) => standaloneTitle(node) === '京东基本功能隐私政策');
  if (!terms || !privacy || !(terms.compareDocumentPosition(privacy) & Node.DOCUMENT_POSITION_FOLLOWING)) {
    return { page: page.href, sections };
  }
  for (const [key, start, end] of [
    ['#clause-eye-jd-terms', terms, privacy],
    ['#clause-eye-jd-privacy', privacy, null],
  ] as const) {
    const range = doc.createRange();
    range.setStartBefore(start);
    if (end) range.setEndBefore(end);
    else range.setEnd(body, body.childNodes.length);
    const holder = doc.createElement('div');
    holder.append(range.cloneContents());
    sections[key] = holder.innerHTML;
  }
  return { page: page.href, sections };
}

export function jdAgreementLinks({ page, sections }: ReturnType<typeof readJdSections>) {
  return [...documents].flatMap(([hash, text]) => sections[hash] ? [{ href: `${page}${hash}`, text }] : []);
}

export function jdAgreementText(result: ReturnType<typeof readJdSections>, url: string) {
  const requested = new URL(url);
  const { hash } = requested;
  requested.hash = '';
  const title = documents.get(hash);
  const html = result.sections[hash];
  if (requested.href !== result.page || !title || !html) return undefined;
  const { text } = htmlToText(html);
  return text ? { title, text } : undefined;
}

export const jdRegistration: SiteAgreementStrategy = {
  exclusive: true,
  matches: isJdRegistration,
  resolve(_candidates, doc) {
    return jdAgreementLinks(readJdSections(doc));
  },
};
