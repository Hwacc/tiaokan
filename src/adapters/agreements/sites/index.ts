import type { AnchorLike } from '../../legalLinks';
import { baiduRegistration } from './baidu';
import { jdRegistration } from './jd';

interface SiteAgreementCandidate {
  node: HTMLElement;
  text: string;
}

export interface SiteAgreementStrategy {
  exclusive?: boolean;
  matches(page: URL): boolean;
  resolve(candidates: readonly SiteAgreementCandidate[], doc: Document): AnchorLike[];
}

const strategies = new Map<string, SiteAgreementStrategy>([
  ['https://passport.baidu.com', baiduRegistration],
  ['https://reg.jd.com', jdRegistration],
]);

export function resolveSiteAgreements(
  page: URL,
  candidates: readonly SiteAgreementCandidate[],
  doc: Document,
): { links: AnchorLike[]; exclusive?: boolean } {
  const strategy = strategies.get(page.origin);
  if (!strategy?.matches(page)) return { links: [] };
  return { links: strategy.resolve(candidates, doc), exclusive: strategy.exclusive };
}
