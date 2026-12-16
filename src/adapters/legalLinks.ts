export interface AnchorLike {
  text: string;
  href: string;
}

const LEGAL_LINK = /隐私|协议|条款|privacy|terms|agreement|policy|eula/i;
const MAX_LINKS = 20;

/** 从锚点里挑协议链接：只要 http(s) 绝对地址，按 href 去重，最多 20 条，保持原顺序。 */
export function pickLegalLinks(anchors: AnchorLike[]): string[] {
  return pickLegalAnchors(anchors).map(({ href }) => href);
}

export function pickLegalAnchors(anchors: AnchorLike[]): AnchorLike[] {
  const seen = new Set<string>();
  const links: AnchorLike[] = [];

  for (const anchor of anchors) {
    if (links.length >= MAX_LINKS) break;
    const href = anchor.href.trim();
    if (!isHttpUrl(href)) continue;
    if (!LEGAL_LINK.test(anchor.text) && !LEGAL_LINK.test(href)) continue;
    if (seen.has(href)) continue;
    seen.add(href);
    links.push({ href, text: anchor.text.trim() });
  }

  return links;
}

function isHttpUrl(href: string): boolean {
  if (!href) return false;
  try {
    const protocol = new URL(href).protocol;
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}
