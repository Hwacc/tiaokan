// 真实站点探测检查：无头 Chrome 加载 dist（测试版 manifest 已授权）→ 依次访问真实 URL →
// 对比「页面实际事实算出的期望 tier」与「页面里是否真的出现 pill」。
// 用法：npm run build && node scripts/cdp-real-pages.mjs [url ...]
// 依赖 Node >= 22（类型剥离 + 全局 WebSocket），无第三方包。
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { detectTier, isAuthUrl } from '../src/adapters/detect.ts';

const DEFAULT_URLS = [
  'https://github.com/login',
  'https://www.zhihu.com/signin',
  'https://passport.bilibili.com/login',
  'https://passport.weibo.com/sso/signin',
  'https://login.taobao.com/member/login.jhtml',
  'https://www.xiaohongshu.com/login',
  'https://www.zhihu.com/term/privacy',
  'https://www.bilibili.com/',
  'https://www.douyin.com/',
];
const urls = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT_URLS;

const repo = path.resolve(import.meta.dirname, '..');
const dist = path.join(repo, 'dist');
if (!fs.existsSync(path.join(dist, 'manifest.json'))) {
  console.error('dist/manifest.json 不存在，先 npm run build');
  process.exit(2);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-real-'));
const testDist = path.join(tmp, 'dist-test');
const profile = path.join(tmp, 'profile');
fs.cpSync(dist, testDist, { recursive: true });
const manifest = JSON.parse(fs.readFileSync(path.join(testDist, 'manifest.json'), 'utf8'));
delete manifest.optional_host_permissions;
manifest.host_permissions = ['*://*/*'];
fs.writeFileSync(path.join(testDist, 'manifest.json'), JSON.stringify(manifest, null, 2));

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  throw new Error('找不到 Chrome / Edge，可用 CHROME_PATH 指定');
}

const chrome = spawn(findChrome(), [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--window-size=1366,900', '--lang=zh-CN',
  `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--remote-allow-origins=*', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const portFile = path.join(profile, 'DevToolsActivePort');
for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(200);
if (!fs.existsSync(portFile)) throw new Error('Chrome 没有启动调试端口');
const [debugPort, browserPath] = fs.readFileSync(portFile, 'utf8').trim().split('\n');

async function connect(url) {
  const ws = new WebSocket(url);
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const send = (method, params = {}) => new Promise((resolve) => {
    const id = ++seq;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
  return { ws, send };
}

const browser = await connect(`ws://127.0.0.1:${debugPort}${browserPath}`);
const loaded = await browser.send('Extensions.loadUnpacked', { path: testDist });
const extId = loaded.result?.id;
if (!extId) throw new Error('Extensions.loadUnpacked 失败: ' + JSON.stringify(loaded.error ?? loaded));
await sleep(3000);

const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
const page = await connect(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await page.send('Page.enable');
await page.send('Runtime.enable');
await page.send('Network.enable');
await page.send('Network.setUserAgentOverride', {
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36',
  acceptLanguage: 'zh-CN,zh;q=0.9,en;q=0.8',
  platform: 'Win32',
});
const evalJs = async (expression) => (await page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }))
  .result?.result?.value;

// 与 content.ts 同口径的事实采集（改 content.ts 的判定时同步改这里）
const FACTS_JS = `(() => {
  const vis = (el) => {
    if (el.hidden) return false;
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const EMAIL_OR_PHONE = /phone|mobile|tel|手机|邮箱|email/i;
  const CONSENT = /(同意|已阅读|已同意).{0,20}(协议|条款|隐私|规则|声明|政策)|(agree|accept).{0,24}(terms|privacy|policy|agreement)|i\\s+(have\\s+)?read/i;
  const AUTH_WORDS = /登录|登陆|注册|创建账号|立即注册|sign\\s*in|log\\s*in|sign\\s*up|signup|register|create\\s+account|join\\s+(now|us)/i;
  const inputs = Array.from(document.querySelectorAll('input'));
  const hasPassword = Array.from(document.querySelectorAll('input[type="password"]')).some((i) => vis(i));
  const hasEmailOrPhone = inputs.some((i) => {
    if (i.type === 'hidden' || !vis(i)) return false;
    if (i.type === 'email') return true;
    const labels = i.labels ? Array.from(i.labels, (l) => l.textContent || '') : [];
    return EMAIL_OR_PHONE.test([i.type, i.name, i.id, i.placeholder || '',
      i.getAttribute('aria-label') || '', i.autocomplete || '', ...labels].join(' '));
  });
  const near = (box) => {
    const p = [];
    if (box.getAttribute('aria-label')) p.push(box.getAttribute('aria-label'));
    if (box.labels) for (const l of box.labels) p.push(l.innerText);
    for (const s of [box.previousElementSibling, box.nextElementSibling]) { const t = (s && s.textContent || '').trim(); if (t && t.length <= 300) p.push(t); }
    let n = box.parentElement;
    while (n && n !== document.body) { const t = (n.innerText || '').trim(); if (t.length > 300) break; if (t) { p.push(t); break; } n = n.parentElement; }
    return p.join('\\n');
  };
  const hasConsent = Array.from(document.querySelectorAll('input[type="checkbox"]')).some((c) => vis(c) && CONSENT.test(near(c)));
  const heading = (document.title || '') + ' ' + ((document.querySelector('h1') || {}).textContent || '');
  const bodyText = (document.body && document.body.innerText) || '';
  const hasAuthWords = AUTH_WORDS.test(heading) || AUTH_WORDS.test(bodyText.slice(0, 4000));
  const pillHost = document.querySelector('[data-clause-eye-pill]');
  return {
    title: document.title, url: location.href,
    hasPassword, hasEmailOrPhone, hasConsent, hasAuthWords,
    h1: ((document.querySelector('h1') || {}).textContent || '').trim().slice(0, 40),
    textLength: bodyText.length,
    iframes: document.querySelectorAll('iframe').length,
    pill: pillHost ? ((pillHost.shadowRoot || {}).textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 40) : null,
  };
})()`;

const rows = [];
for (const url of urls) {
  let loadError = null;
  await page.send('Page.navigate', { url });
  for (let i = 0; i < 60; i++) {
    await sleep(400);
    const ready = await evalJs(`document.readyState`).catch(() => null);
    if (ready === 'complete') break;
  }
  await sleep(3000);
  const facts = await evalJs(FACTS_JS).catch((e) => { loadError = String(e); return null; });
  if (!facts) { rows.push({ url, status: 'LOAD_FAIL', detail: loadError }); console.log(`${url}  LOAD_FAIL`); continue; }
  const tier = detectTier({ ...facts });
  const authUrl = isAuthUrl(facts.url);
  const expectPill = tier === 'T0' || tier === 'T1';
  const gotPill = Boolean(facts.pill && facts.pill.includes('条目'));
  const ok = expectPill === gotPill;
  rows.push({ url, tier, authUrl, expectPill, gotPill, ok, facts });
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  tier=${tier ?? '-'} authUrl=${authUrl ? 'Y' : 'N'} pill=${gotPill ? 'Y' : 'N'} ` +
    `pwd=${+facts.hasPassword} id=${+facts.hasEmailOrPhone} consent=${+facts.hasConsent} words=${+facts.hasAuthWords} ` +
    `len=${facts.textLength} iframes=${facts.iframes} | ${url}`,
  );
  if (!ok) console.log(`      facts: title=${JSON.stringify(facts.title)} h1=${JSON.stringify(facts.h1)} pill=${JSON.stringify(facts.pill)}`);

  // 真实站点的弹窗型登录：没 pill 时，试着点一次页面上的「登录」再判
  if (!gotPill && !tier) {
    const clicked = await evalJs(String.raw`(() => {
      const all = Array.from(document.querySelectorAll('button,a,div,span,li,p'));
      const hit = all.find((el) => el.offsetParent && el.children.length === 0 && /^(登录|登录\/注册|注册|Sign in|Log in|Sign up)$/.test((el.textContent || '').trim()));
      if (!hit) return null;
      hit.click();
      return (hit.textContent || '').trim();
    })()`);
    if (clicked) {
      await sleep(3000);
      const f2 = await evalJs(FACTS_JS).catch(() => null);
      if (f2) {
        const t2 = detectTier({ ...f2 });
        const p2 = Boolean(f2.pill && f2.pill.includes('条目'));
        const expected2 = t2 === 'T0' || t2 === 'T1';
        const ok2 = expected2 === p2;
        rows.push({ url: url + ' [click ' + clicked + ']', tier: t2, expectPill: expected2, gotPill: p2, ok: ok2, facts: f2 });
        console.log(`  ${ok2 ? 'PASS' : 'FAIL'} (点击「${clicked}」后) tier=${t2 ?? '-'} pill=${p2 ? 'Y' : 'N'} ` +
          `pwd=${+f2.hasPassword} id=${+f2.hasEmailOrPhone} consent=${+f2.hasConsent} words=${+f2.hasAuthWords} len=${f2.textLength} | ${url}`);
      }
    }
  }
}

const bad = rows.filter((r) => r.ok === false || r.status === 'LOAD_FAIL');
console.log(`\n${rows.length - bad.length}/${rows.length} 符合预期`);
fs.writeFileSync(path.join(os.tmpdir(), 'clause-eye-real-pages.json'), JSON.stringify(rows, null, 2));

await new Promise((resolve) => execFile('taskkill', ['/PID', String(chrome.pid), '/T', '/F'], () => resolve()));
page.ws.close(); browser.ws.close();
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
process.exit(bad.length ? 1 : 0);
