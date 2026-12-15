/** 正则抽取正文，不依赖 DOM。 */
export function htmlToText(html: string): { title?: string; text: string } {
  const withoutNoise = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '')
    .replace(/<svg[\s\S]*?<\/svg>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const titleMatch = withoutNoise.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? normalizeTitle(titleMatch[1]) : undefined;

  const broken = withoutNoise
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(
      /<\/?(?:p|div|li|tr|h[1-6]|section|article|header|footer|ul|ol|table)\b[^>]*>/gi,
      '\n',
    );

  const text = tidy(decodeEntities(broken.replace(/<[^>]+>/g, '')));
  return title ? { title, text } : { text };
}

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function normalizeTitle(raw: string): string | undefined {
  const title = decodeEntities(raw).replace(/\s+/g, ' ').trim();
  return title || undefined;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (raw, hex: string) => fromCodePoint(raw, Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (raw, dec: string) => fromCodePoint(raw, Number.parseInt(dec, 10)))
    .replace(/&(nbsp|amp|lt|gt|quot|apos);/gi, (raw, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? raw);
}

function fromCodePoint(raw: string, codePoint: number): string {
  if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) return raw;
  if (codePoint >= 0xd800 && codePoint <= 0xdfff) return raw;
  return String.fromCodePoint(codePoint);
}

function tidy(value: string): string {
  return value
    .split('\n')
    .map((line) => line.replace(/[^\S\n]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
