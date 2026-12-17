import { resolveSiteAgreements } from './agreements/sites';
import { pickLegalAnchors, type AnchorLike } from './legalLinks';

const LEGACY_TAGS = 'span, div, button, p, label';
const LEGACY_TEXT =
  /用户协议|用户使用协议|服务协议|服务条款|使用协议|隐私政策|隐私保护指引|隐私权政策|隐私协议|个人信息保护|terms of service|privacy policy|terms and conditions|user agreement/i;
const EXTRA_TEXT = /隐私权?保护声明|隐私声明|privacy notice|terms of use/i;
const CONSENT_TOKENS = new Set(['agree', 'agreement', 'consent', 'terms', 'privacy']);
const PROBE_WAIT_MS = 80;
const PROBE_COOLDOWN_MS = 2000;

interface Candidate {
  node: HTMLElement;
  text: string;
  inConsentArea: boolean;
  legacyProbe: boolean;
}

interface ProbeBatch {
  page: string;
  nodes: HTMLElement[];
  task: Promise<Map<HTMLElement, AnchorLike>>;
  expiresAt?: number;
}

function isConsentArea(node: HTMLElement): boolean {
  return `${node.id} ${node.getAttribute('class') ?? ''}`
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((token) => CONSENT_TOKENS.has(token));
}

function findCandidates(doc: Document, isVisible: (node: HTMLElement) => boolean): Candidate[] {
  const candidates: Candidate[] = [];
  for (const node of doc.querySelectorAll<HTMLElement>(`a, ${LEGACY_TAGS}`)) {
    if (node.closest('footer, [role="contentinfo"], [data-clause-eye-pill]')) continue;
    const text = node.textContent?.trim() ?? '';
    const legacyText = LEGACY_TEXT.test(text);
    if (!text || text.length > 60 || (!legacyText && !EXTRA_TEXT.test(text))) continue;
    if (node.querySelector('input, textarea, select')) continue;

    const anchor = node.closest('a');
    if (anchor && (node !== anchor || readHref(anchor))) continue;
    if (!anchor && [...node.children].some((child) =>
      child.matches('a') || LEGACY_TEXT.test(child.textContent ?? '') || EXTRA_TEXT.test(child.textContent ?? ''))) continue;
    if (!isVisible(node)) continue;

    let inConsentArea = false;
    let hasInput = false;
    let hasVisibleInput = false;
    let parent = node.parentElement;
    for (let depth = 0; depth < 6 && parent && parent !== doc.body; depth++, parent = parent.parentElement) {
      inConsentArea ||= isConsentArea(parent);
      hasInput ||= parent.querySelector('input') !== null;
      hasVisibleInput ||= Array.from(parent.querySelectorAll<HTMLInputElement>('input:not([type="hidden"])'))
        .some(isVisible);
    }

    const legacyProbe = !anchor && legacyText && hasInput && !node.querySelector('a');
    const authRegion = node.closest('form, dialog, [role="form"], [role="dialog"]');
    const inAuthRegion = Array.from(authRegion?.querySelectorAll<HTMLInputElement>('input:not([type="hidden"])') ?? [])
      .some(isVisible);
    if (legacyProbe || inAuthRegion || (inConsentArea && hasVisibleInput)) {
      candidates.push({ node, text, inConsentArea, legacyProbe });
    }
  }
  return candidates;
}

function readHref(anchor: HTMLAnchorElement): string {
  const raw = anchor.getAttribute('href')?.trim();
  return raw && !raw.startsWith('#') && /^https?:\/\//i.test(anchor.href) ? anchor.href : '';
}

function collectAnchors(doc: Document, authPage: boolean, isVisible: (node: HTMLElement) => boolean): AnchorLike[] {
  const nearby: AnchorLike[] = [];
  const other: AnchorLike[] = [];
  for (const anchor of doc.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    const href = readHref(anchor);
    if (!href) continue;
    const item = { text: anchor.textContent ?? '', href };
    const form = authPage && anchor.closest('form, dialog, [role="form"], [role="dialog"]');
    const scoped = form && form.querySelector('input:not([type="hidden"])') && isVisible(anchor);
    (scoped ? nearby : other).push(item);
  }
  return pickLegalAnchors([...nearby, ...other]);
}

async function probeWindowOpen(doc: Document, nodes: Candidate[]): Promise<Map<HTMLElement, AnchorLike>> {
  const found = new Map<HTMLElement, AnchorLike>();
  const root = doc.documentElement;
  const view = doc.defaultView;
  if (!view) return found;
  const page = doc.URL;
  for (const { node, text } of nodes) {
    if (doc.URL !== page || !node.isConnected) break;
    delete root.dataset.clauseEyeOpened;
    root.dataset.clauseEyeSuppressOpen = '1';
    try {
      node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view }));
      await new Promise<void>((resolve) => view.setTimeout(resolve, PROBE_WAIT_MS));
      const raw = root.getAttribute('data-clause-eye-opened')?.trim();
      if (!raw || doc.URL !== page || raw.startsWith('#')) continue;
      if (!URL.canParse(raw, page)) continue;
      const url = new URL(raw, page);
      if (url.protocol === 'http:' || url.protocol === 'https:') found.set(node, { href: url.href, text });
    } finally {
      delete root.dataset.clauseEyeSuppressOpen;
      delete root.dataset.clauseEyeOpened;
    }
  }
  return found;
}

export function createAgreementCollector(doc: Document, isVisible: (node: HTMLElement) => boolean) {
  let batch: ProbeBatch | undefined;
  return async (authPage: boolean) => {
    const page = doc.URL;
    const anchored = collectAnchors(doc, authPage, isVisible);
    const candidates = authPage ? findCandidates(doc, isVisible) : [];
    const site = authPage ? resolveSiteAgreements(new URL(page), candidates, doc) : { links: [] };
    const adapted = site.links;
    // Keep synthetic clicks within their old scope; new candidates are read-only.
    const probe = anchored.length === 0 && adapted.length === 0
      ? candidates.filter(({ legacyProbe }) => legacyProbe).slice(0, 4)
      : [];
    let resolved = new Map<HTMLElement, AnchorLike>();
    if (probe.length > 0) {
      const nodes = probe.map(({ node }) => node);
      while (batch && batch.expiresAt === undefined) await batch.task;
      if (doc.URL === page && (!batch || batch.page !== page || Date.now() >= (batch.expiresAt ?? 0) ||
        batch.nodes.length !== nodes.length || batch.nodes.some((node, i) => node !== nodes[i]))) {
        const task = probeWindowOpen(doc, probe).then((links) => {
          current.expiresAt = links.size > 0 ? Infinity : Date.now() + PROBE_COOLDOWN_MS;
          return links;
        }, (error: unknown) => {
          current.expiresAt = 0;
          throw error;
        });
        const current: ProbeBatch = { page, nodes, task };
        batch = current;
      }
      if (batch && doc.URL === page && batch.page === page) resolved = await batch.task;
    }
    const ordinary = site.exclusive && adapted.length > 0 ? [] : anchored;
    const links = [...new Map([...adapted, ...ordinary, ...resolved.values()].map((link) => [link.href, link])).values()];
    return {
      links,
      source: adapted.length > 0 ? 'site-adapter' : probe.length > 0 ? 'js-probe' : 'anchors',
      scan: {
        anchored: anchored.length,
        candidates: candidates.length,
        consentCandidates: candidates.filter(({ inConsentArea }) => inConsentArea).length,
        unresolved: Math.max(0, candidates.length - adapted.length - resolved.size),
      },
    } as const;
  };
}
