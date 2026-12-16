// 真浏览器 e2e：加载 dist（测试版 manifest 已授权 host_permissions），跑 fixture 页面断言 pill / badge / 弹窗 / popup。
// 用法：npm run build && node scripts/cdp-extension-smoke.mjs
// 依赖 Node >= 22（全局 WebSocket / fetch），无第三方包。
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const repo = path.resolve(import.meta.dirname, '..');
const dist = path.join(repo, 'dist');
if (!fs.existsSync(path.join(dist, 'manifest.json'))) {
  console.error('dist/manifest.json 不存在，先 npm run build');
  process.exit(2);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-e2e-'));
const fixtures = path.join(tmp, 'fixtures');
const testDist = path.join(tmp, 'dist-test');
const profile = path.join(tmp, 'profile');
fs.mkdirSync(fixtures, { recursive: true });

fs.writeFileSync(path.join(fixtures, 'login.html'), `<!doctype html><html><head><meta charset="utf-8"><title>登录 - 示例网</title></head>
<body><h1>账号登录</h1>
<form><input type="text" name="phone" placeholder="请输入手机号"><br>
<input type="password" name="password" placeholder="密码"><br>
<label><input type="checkbox"> 我已阅读并同意《用户协议》和《隐私政策》</label><br>
<a href="/privacy.html">《用户协议》</a> <a href="/privacy.html">《隐私政策》</a>
<button>登录</button></form></body></html>`);
fs.writeFileSync(path.join(fixtures, 'modal.html'), `<!doctype html><html><head><meta charset="utf-8"><title>示例网 - 首页</title></head>
<body><header><button id="open">登录</button></header><main><h1>欢迎来到示例网</h1><p>普通内容。</p></main>
<div id="modal" style="display:none"><h2>登录/注册</h2>
<input name="phone" placeholder="手机号"><input type="password" name="password" placeholder="密码">
<p>登录即代表同意 <span id="tos">用户协议</span> 和 <span id="pp">隐私政策</span></p>
<button>登录</button></div>
<script>
document.getElementById('open').onclick=function(){document.getElementById('modal').style.display='block';};
document.getElementById('tos').onclick=function(){window.open('/privacy.html','_blank');};
document.getElementById('pp').onclick=function(){window.open('/privacy.html','_blank');};
</script></body></html>`);
const longText = '本隐私政策说明我们如何收集、使用、保存和保护您的个人信息。'.repeat(40);
fs.writeFileSync(path.join(fixtures, 'privacy.html'), `<!doctype html><html><head><meta charset="utf-8"><title>隐私政策 - 示例网</title></head>
<body><h1>隐私政策</h1><p>${longText}</p><p>${longText}</p></body></html>`);
fs.writeFileSync(path.join(fixtures, 'article.html'), `<!doctype html><html><head><meta charset="utf-8"><title>一篇普通文章</title></head>
<body><h1>如何煮一杯好咖啡</h1><p>咖啡豆要新鲜研磨。</p></body></html>`);

fs.cpSync(dist, testDist, { recursive: true });
const manifest = JSON.parse(fs.readFileSync(path.join(testDist, 'manifest.json'), 'utf8'));
delete manifest.optional_host_permissions;
manifest.host_permissions = ['*://*/*'];
fs.writeFileSync(path.join(testDist, 'manifest.json'), JSON.stringify(manifest, null, 2));

const server = http.createServer((req, res) => {
  const file = path.join(fixtures, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(data);
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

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
  `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--remote-allow-origins=*', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const devtoolsPortFile = path.join(profile, 'DevToolsActivePort');
for (let i = 0; i < 100 && !fs.existsSync(devtoolsPortFile); i++) await sleep(200);
if (!fs.existsSync(devtoolsPortFile)) throw new Error('Chrome 没有启动调试端口');
const [debugPort, browserPath] = fs.readFileSync(devtoolsPortFile, 'utf8').trim().split('\n');

async function connect(url, onEvent) {
  const ws = new WebSocket(url);
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (onEvent) onEvent(m);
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
await sleep(3000); // 等 onInstalled → 注册 content script

const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
const pageEvents = [];
const pageTarget = targets.find((t) => t.type === 'page');
const page = await connect(pageTarget.webSocketDebuggerUrl, (m) => {
  if (m.method === 'Runtime.consoleAPICalled') {
    const text = (m.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
    pageEvents.push(`console.${m.params.type}: ${text}`.slice(0, 200));
  }
  if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params.exceptionDetails;
    pageEvents.push(`exception: ${(d.exception?.description || d.text || '').slice(0, 200)}`);
  }
});
await page.send('Page.enable');
await page.send('Runtime.enable');
const evalJs = async (expression) => (await page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }))
  .result?.result?.value;
const nav = async (url, ms = 2500) => { await page.send('Page.navigate', { url }); await sleep(ms); };
const PILL = `(() => { const h = document.querySelector('[data-tiaokan-pill]'); return h ? (h.shadowRoot ? h.shadowRoot.textContent : '').replace(/\\s+/g, ' ').trim() : null; })()`;
const waitFor = async (fn, timeoutMs = 4000, step = 250) => {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(step);
  }
};

async function readBadge(suffix) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const list = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
    const sw = list.find((t) => t.type === 'service_worker' && t.url.includes(extId));
    if (sw) {
      try {
        const c = await connect(sw.webSocketDebuggerUrl);
        const r = await c.send('Runtime.evaluate', {
          expression: `(async () => { const tabs = await chrome.tabs.query({}); const hit = tabs.find(t => (t.url || '').endsWith(${JSON.stringify(suffix)})); return hit ? await chrome.action.getBadgeText({ tabId: hit.id }) : 'no-tab'; })()`,
          awaitPromise: true, returnByValue: true,
        });
        c.ws.close();
        const v = r.result?.result?.value;
        if (v !== undefined) return v;
      } catch { /* SW 正在退出，重试 */ }
    }
    await sleep(400);
  }
  return '__no_sw__';
}

const base = `http://127.0.0.1:${port}`;
const checks = [];
const check = (name, ok, detail) => { checks.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

// 1) 登录页 → pill
await nav(`${base}/login.html`);
const loginPill = await waitFor(async () => {
  const t = await evalJs(PILL);
  return t && t.includes('条看') ? t : null;
});
check('login.html 出 pill', Boolean(loginPill), loginPill?.slice(0, 60) ?? 'null');

// 2) 文章页 → 无 pill
await nav(`${base}/article.html`, 3000);
check('article.html 无 pill', (await evalJs(PILL)) === null);

// 3) 隐私政策页 → 无 pill、工具栏角标 1
await nav(`${base}/privacy.html`, 3000);
const privacyPill = await evalJs(PILL);
const badge = await readBadge('privacy.html');
check('privacy.html 无 pill', privacyPill === null);
check('privacy.html 角标 = 1', badge === '1', String(badge));

// 4) 弹窗型登录：点之前无、点之后有（换 hostname 避开同站 24h 频控）
await nav(`http://localhost:${port}/modal.html`, 2500);
const before = await evalJs(PILL);
await evalJs(`document.getElementById('open').click()`);
const modalPill = await waitFor(async () => {
  const t = await evalJs(PILL);
  return t && t.includes('条看') ? t : null;
});
check('modal 点击前无 pill', before === null);
check('modal 点击后出 pill（span+window.open 协议节点，探测点击得出链接）', Boolean(modalPill), modalPill?.slice(0, 60) ?? 'null');
check('探测点击没有真的开新标签', (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).filter((t) => t.type === 'page').length === 1);

// 5) popup（demo 模式）真扩展上下文渲染
await nav(`chrome-extension://${extId}/popup/index.html?demo=1`, 2000);
const popupText = await evalJs(`document.body ? document.body.innerText : ''`);
check('popup demo 渲染', typeof popupText === 'string' && popupText.length > 80 && popupText.includes('条看'), `${(popupText || '').length} chars`);

// 6) 扩展重载后：已开标签里的旧 content script 应静默收摊，不再报 Extension context invalidated
// 先确认 console 采集真的工作（否则下面的断言会空转）
await evalJs(`console.warn('[tiaokan] capture-probe')`);
await sleep(200);
check('console 事件采集有效', pageEvents.some((line) => line.includes('capture-probe')));

await nav(`${base}/login.html`, 1800); // 认证页才会走到 chrome.storage 那一步（旧代码在这里报 invalidated）
pageEvents.length = 0;
// 从扩展自己的页面调 chrome.runtime.reload()（最可靠的重载方式）
await browser.send('Target.createTarget', { url: `chrome-extension://${extId}/popup/index.html` });
await sleep(1200);
const tlist = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
const popupT = tlist.find((t) => t.url.includes(`chrome-extension://${extId}/popup`));
if (popupT) {
  const pc = await connect(popupT.webSocketDebuggerUrl);
  await pc.send('Runtime.evaluate', { expression: 'chrome.runtime.reload()' });
  pc.ws.close();
}
await sleep(1500);
await evalJs(`document.body.appendChild(document.createElement('div'))`); // 触发旧 observer → schedule/runDetect
await sleep(1500);
const invalidationNoise = pageEvents.filter((line) => /tiaokan|context invalidated/i.test(line));
check('扩展重载后不报 Extension context invalidated', invalidationNoise.length === 0, invalidationNoise.join(' | ').slice(0, 160));

const failed = checks.filter((c) => !c.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} passed`);

// 清理：只杀自己的 Chrome 进程树
const pid = chrome.pid;
await new Promise((resolve) => execFile('taskkill', ['/PID', String(pid), '/T', '/F'], () => resolve()));
page.ws.close(); browser.ws.close(); server.close();
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows 文件句柄偶尔还占着 */ }
process.exit(failed.length ? 1 : 0);
