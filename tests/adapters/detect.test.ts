import { describe, expect, it } from 'vitest';
import { detectTier, isAuthUrl } from '../../src/adapters/detect';
import type { PageFacts } from '../../src/adapters/detect';
import { pickLegalLinks } from '../../src/adapters/legalLinks';

function page(partial: Partial<PageFacts> & Pick<PageFacts, 'url'>): PageFacts {
  return {
    hasPassword: false,
    hasEmailOrPhone: false,
    hasConsent: false,
    ...partial,
  };
}

describe('isAuthUrl', () => {
  it('matches login, register, and Chinese signup paths', () => {
    expect(isAuthUrl('https://x.com/login')).toBe(true);
    expect(isAuthUrl('https://x.com/user/register?from=home')).toBe(true);
    expect(isAuthUrl('https://x.com/用户/注册')).toBe(true);
    expect(isAuthUrl('https://x.com/%E7%94%A8%E6%88%B7/%E7%99%BB%E5%BD%95')).toBe(true);
    expect(isAuthUrl('https://x.com/home?action=signup')).toBe(true);
    expect(isAuthUrl('https://x.com/app#/sign-in')).toBe(true);
    expect(isAuthUrl('https://x.com/?tab=登陆')).toBe(true);
  });

  it('does not treat region, catalog, or ordinary articles as auth', () => {
    expect(isAuthUrl('https://x.com/region/1')).toBe(false);
    expect(isAuthUrl('https://x.com/catalog/9')).toBe(false);
    expect(isAuthUrl('https://x.com/article/123')).toBe(false);
    expect(isAuthUrl('https://login.x.com/article/123')).toBe(false);
  });
});

describe('detectTier', () => {
  it('returns T0 for a login form on an auth URL', () => {
    expect(detectTier(page({
      url: 'https://x.com/login',
      hasPassword: true,
      hasEmailOrPhone: true,
    }))).toBe('T0');
  });

  it('returns T1 when a password field and consent appear off an auth URL', () => {
    expect(detectTier(page({
      url: 'https://x.com/',
      hasPassword: true,
      hasConsent: true,
    }))).toBe('T1');
  });

  it('returns T2 for a long Zhihu privacy page', () => {
    expect(detectTier(page({
      url: 'https://www.zhihu.com/term/privacy',
      title: '隐私保护指引',
      textLength: 5000,
    }))).toBe('T2');
  });

  it('returns null for an ordinary article and for a short legal page', () => {
    expect(detectTier(page({
      url: 'https://x.com/article/123',
      title: '一篇普通文章',
      textLength: 8000,
    }))).toBeNull();
    expect(detectTier(page({
      url: 'https://www.zhihu.com/term/privacy',
      title: '隐私保护指引',
      textLength: 1000,
    }))).toBeNull();
  });
});

describe('pickLegalLinks', () => {
  it('returns the two Zhihu footer legal links, deduped and in order', () => {
    const links = pickLegalLinks([
      { text: '《知乎协议》', href: 'https://www.zhihu.com/term/zhihu-terms' },
      { text: '隐私保护指引', href: 'https://www.zhihu.com/term/privacy' },
      { text: '首页', href: 'https://www.zhihu.com/' },
      { text: '发现', href: 'https://www.zhihu.com/explore' },
      { text: '关于', href: 'mailto:hi@zhihu.com' },
      { text: '《知乎协议》', href: 'javascript:void(0)' },
      { text: '《知乎协议》', href: 'https://www.zhihu.com/term/zhihu-terms' },
      { text: '页内', href: '#' },
      { text: '空', href: '' },
      { text: '相对隐私', href: '/term/privacy' },
    ]);

    expect(links).toEqual([
      'https://www.zhihu.com/term/zhihu-terms',
      'https://www.zhihu.com/term/privacy',
    ]);
  });

  it('keeps an https link whose href matches even when the text does not, and caps at 20', () => {
    const anchors = Array.from({ length: 25 }, (_, index) => ({
      text: '查看',
      href: `https://example.com/privacy/${index}`,
    }));
    const links = pickLegalLinks(anchors);
    expect(links).toHaveLength(20);
    expect(links[0]).toBe('https://example.com/privacy/0');
    expect(links[19]).toBe('https://example.com/privacy/19');
  });
});
