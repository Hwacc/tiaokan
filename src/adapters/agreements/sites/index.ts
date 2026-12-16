import type { AnchorLike } from '../../legalLinks';
import { baiduRegistration } from './baidu';

interface SiteAgreementCandidate {
  node: HTMLElement;
  text: string;
}

export interface SiteAgreementStrategy {
  matches(page: URL): boolean;
  resolve(candidates: readonly SiteAgreementCandidate[]): AnchorLike[];
}

const strategies = new Map<string, SiteAgreementStrategy>([
  ['https://passport.baidu.com', baiduRegistration],
]);

export function resolveSiteAgreements(
  page: URL,
  candidates: readonly SiteAgreementCandidate[],
): AnchorLike[] {
  if (candidates.length === 0) return [];
  const strategy = strategies.get(page.origin);
  return strategy?.matches(page) ? strategy.resolve(candidates) : [];
}
