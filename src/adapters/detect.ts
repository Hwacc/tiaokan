/** T3 是用户主动触发（工具栏点击 / 右键）。detectTier 只判页面事实，永不返回 T3。 */
export type Tier = 'T0' | 'T1' | 'T2' | 'T3';

export interface PageFacts {
  url: string;
  hasPassword: boolean;
  hasEmailOrPhone: boolean;
  hasConsent: boolean;
  title?: string;
  h1?: string;
  textLength?: number;
}

const AUTH_EN = /\b(?:login|signin|sign-in|signup|sign-up|register|join|reg)\b/;
const AUTH_ZH = /注册|登录|登陆/;

const LEGAL_HEADING =
  /隐私政策|隐私保护|隐私权政策|个人信息保护|用户协议|服务条款|服务协议|使用条款|使用协议|隐私协议|terms of service|privacy policy|terms and conditions|user agreement/i;

/** pathname + search + hash（小写、解码）是否像注册/登录地址。不看主机名。 */
export function isAuthUrl(url: string): boolean {
  const surface = authSurface(url);
  return AUTH_EN.test(surface) || AUTH_ZH.test(surface);
}

/** 标题或 h1 像协议正文，且可见正文不少于 1500 字。 */
export function isLegalDocPage(facts: PageFacts): boolean {
  const heading = `${facts.title ?? ''} ${facts.h1 ?? ''}`;
  return (facts.textLength ?? 0) >= 1500 && LEGAL_HEADING.test(heading);
}

/**
 * 1. 密码框，且有邮箱/手机或同意文案 → auth URL 为 T0，否则 T1（弹窗型注册）。
 * 2. 否则协议正文页 → T2。
 * 3. 否则 null。T3 不在此返回。
 */
export function detectTier(facts: PageFacts): Tier | null {
  if (facts.hasPassword && (facts.hasEmailOrPhone || facts.hasConsent)) {
    return isAuthUrl(facts.url) ? 'T0' : 'T1';
  }
  if (isLegalDocPage(facts)) return 'T2';
  return null;
}

function authSurface(url: string): string {
  try {
    const parsed = new URL(url);
    return decodeLoose(parsed.pathname + parsed.search + parsed.hash).toLowerCase();
  } catch {
    return decodeLoose(url).toLowerCase();
  }
}

function decodeLoose(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value.replace(/(?:%[0-9A-Fa-f]{2})+|[^%]+/g, (chunk) => {
      if (!chunk.startsWith('%')) return chunk;
      try {
        return decodeURIComponent(chunk);
      } catch {
        return chunk;
      }
    });
  }
}
