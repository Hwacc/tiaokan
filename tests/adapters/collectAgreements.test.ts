// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAgreementCollector } from '../../src/adapters/collectAgreements';

afterEach(() => {
  document.body.replaceChildren();
});

describe('agreement collection', () => {
  it('counts three addressless anchors near consent without clicking them', async () => {
    document.body.innerHTML = `<section><input type="password"><div id="TANGRAM__PSP_4__isAgreeWrapper">
      <a target="_blank"><span>《用户协议》</span></a>
      <a target="_blank">《儿童个人信息保护声明》</a>
      <a target="_blank" href="#">《隐私权保护声明》</a>
    </div></section>`;
    const clicked = vi.fn();
    document.body.addEventListener('click', clicked);
    try {
      const report = await createAgreementCollector(document, () => true)(true);
      expect(report.links).toEqual([]);
      expect(report.scan).toEqual({ anchored: 0, candidates: 3, consentCandidates: 3, unresolved: 3 });
      expect(clicked).not.toHaveBeenCalled();
    } finally {
      document.body.removeEventListener('click', clicked);
    }
  });

  it('keeps real links and reports mixed unresolved candidates without automatic clicks', async () => {
    document.body.innerHTML = `<footer><div class="privacy"><a>隐私政策</a>
      <a href="https://example.test/terms">服务条款</a></div></footer>
    <form><input type="email"><div class="policyConsent">
      <a href="https://example.test/privacy">隐私政策</a><span>用户协议</span>
    </div></form>`;
    const clicked = vi.fn();
    document.querySelector('span')?.addEventListener('click', clicked);
    const collect = createAgreementCollector(document, () => true);
    expect(await collect(true)).toMatchObject({
      links: [
        { href: 'https://example.test/privacy', text: '隐私政策' },
        { href: 'https://example.test/terms', text: '服务条款' },
      ],
      scan: { anchored: 2, candidates: 1, consentCandidates: 1, unresolved: 1 },
    });
    expect((await collect(false)).scan.candidates).toBe(0);
    expect(clicked).not.toHaveBeenCalled();
  });

  it('resolves known Baidu registration links without clicking or matching other sites', async () => {
    document.body.innerHTML = `<form><input type="password"><div id="TANGRAM__PSP_12__isAgreeWrapper">
      <a target="_blank" id="TANGRAM__PSP_12__user-agreement">《百度用户协议》</a>
      <a target="_blank" id="TANGRAM__PSP_12__child-agreement">《儿童个人信息保护声明》</a>
      <a target="_blank" id="TANGRAM__PSP_12__personal-agreement">《百度隐私权保护声明》</a>
      <a target="_blank" id="TANGRAM__PSP_13__personal-agreement">《百度隐私权保护声明》</a>
    </div></form>`;
    const clicked = vi.fn();
    document.querySelector('form')?.addEventListener('click', clicked);
    const url = vi.spyOn(document, 'URL', 'get').mockReturnValue('https://passport.baidu.com/v2/?reg');
    try {
      const collect = createAgreementCollector(document, () => true);
      const report = await collect(true);
      expect(report.links.map(({ href }) => href)).toEqual([
        'https://passport.baidu.com/static/passpc-account/html/protocal.html',
        'https://privacy.baidu.com/policy/children-privacy-policy/index.html',
        'https://privacy.baidu.com/detail?id=288',
      ]);
      expect(report).toMatchObject({ source: 'site-adapter', scan: { candidates: 4, unresolved: 1 } });
      url.mockReturnValue('https://passport.baidu.com.example.test/v2/?reg');
      expect((await collect(true)).links).toEqual([]);
      url.mockReturnValue('https://passport.baidu.com/v2/?login');
      expect((await collect(true)).links).toEqual([]);
      expect(clicked).not.toHaveBeenCalled();
    } finally {
      url.mockRestore();
    }
  });

  it('shares the existing window.open fallback between concurrent scans', async () => {
    document.body.innerHTML = '<div><input type="password"><span>用户协议</span></div>';
    const clicked = vi.fn(() => {
      document.documentElement.dataset.clauseEyeOpened = 'https://example.test/terms';
    });
    document.querySelector('span')?.addEventListener('click', clicked);
    const collect = createAgreementCollector(document, () => true);
    const [pill, panel] = await Promise.all([collect(true), collect(true)]);
    expect(pill).toMatchObject({
      links: [{ href: 'https://example.test/terms', text: '用户协议' }],
      scan: { candidates: 1, unresolved: 0 },
    });
    expect(panel).toEqual(pill);
    expect(clicked).toHaveBeenCalledTimes(1);
  });
});
