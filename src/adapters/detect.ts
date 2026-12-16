/** T3 是用户主动触发（工具栏点击 / 右键）。detectTier 只判页面事实，永不返回 T3。 */
export type Tier = 'T0' | 'T1' | 'T2' | 'T3';

export interface PageFacts {
  url: string;
  /** 可见的密码输入框 */
  hasPassword: boolean;
  /** 可见的邮箱 / 手机 / 账号输入框 */
  hasEmailOrPhone: boolean;
  /** 可见的「同意协议 / 已阅读」勾选 */
  hasConsent: boolean;
  /** 标题 / 正文 / 按钮里出现登录、注册等字样 */
  hasAuthWords: boolean;
  title?: string;
  h1?: string;
  textLength?: number;
}

const AUTH_EN = /\b(?:login|signin|sign-in|signup|sign-up|register|join|reg)\b/;
const AUTH_ZH = /注册|登录|登陆/;

/** 认证子域：login.taobao.com / passport.x.com / account.x.com / auth.x.com … */
const AUTH_HOST_TOKENS = new Set([
  'login', 'signin', 'sign-in', 'signup', 'sign-up', 'register', 'auth', 'sso',
  'passport', 'account', 'accounts', 'oauth', 'id', 'member', 'uc', 'usercenter', 'ucenter',
]);

const LEGAL_HEADING =
  /隐私政策|隐私保护|隐私权政策|个人信息保护|用户协议|服务条款|服务协议|使用条款|使用协议|隐私协议|terms of service|privacy policy|terms and conditions|user agreement/i;

/** 协议正文页的最短字数（原 1500 太严，不少简短隐私政策只有几百字） */
const MIN_LEGAL_CHARS = 800;

/** 主机名里带认证子域。 */
export function isAuthHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.split('.').some((token) => AUTH_HOST_TOKENS.has(token));
  } catch {
    return false;
  }
}

/** 认证子域，或 pathname + search + hash 里出现登录/注册词。 */
export function isAuthUrl(url: string): boolean {
  if (isAuthHost(url)) return true;
  const surface = authSurface(url);
  return AUTH_EN.test(surface) || AUTH_ZH.test(surface);
}

/** 标题或 h1 像协议正文，且可见正文不少于 MIN_LEGAL_CHARS。 */
export function isLegalDocPage(facts: PageFacts): boolean {
  const heading = `${facts.title ?? ''} ${facts.h1 ?? ''}`;
  return (facts.textLength ?? 0) >= MIN_LEGAL_CHARS && LEGAL_HEADING.test(heading);
}

/**
 * 0. 页面有「认证表单」= 可见密码框，或「可见账号框 + 登录/注册字样」：
 *    - URL（含认证子域）像登录/注册页 → T0
 *    - 否则（同页弹窗）且有登录/注册字样或同意勾选 → T1
 * 1. 否则协议正文页 → T2
 * 2. 否则 null。T3 不在此返回。
 */
export function detectTier(facts: PageFacts): Tier | null {
  const hasAuthForm = facts.hasPassword || (facts.hasEmailOrPhone && facts.hasAuthWords);
  if (hasAuthForm) {
    if (isAuthUrl(facts.url)) return 'T0';
    if (facts.hasAuthWords || facts.hasConsent) return 'T1';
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
