import type { SiteAgreementStrategy } from './index';

const URLS = new Map([
  ['user-agreement', 'https://passport.baidu.com/static/passpc-account/html/protocal.html'],
  ['child-agreement', 'https://privacy.baidu.com/policy/children-privacy-policy/index.html'],
  ['personal-agreement', 'https://privacy.baidu.com/detail?id=288'],
]);

export const baiduRegistration: SiteAgreementStrategy = {
  matches(page) {
    return page.pathname === '/v2/' && page.searchParams.has('reg');
  },
  resolve(candidates) {
    return candidates.flatMap(({ node, text }) => {
      if (!node.matches('a[target="_blank"]:not([href])')) return [];
      const match = /^TANGRAM__PSP_(\d+)__(user-agreement|child-agreement|personal-agreement)$/.exec(node.id);
      if (!match || !node.closest(`#TANGRAM__PSP_${match[1]}__isAgreeWrapper`)) return [];
      const href = URLS.get(match[2]);
      return href ? [{ href, text }] : [];
    });
  },
};

