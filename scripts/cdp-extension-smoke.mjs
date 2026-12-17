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
document.getElementById('tos').onclick=function(){window.open('/fixture-terms.html','_blank');};
document.getElementById('pp').onclick=function(){window.open('/fixture-policy.html','_blank');};
</script></body></html>`);
const longText = '本隐私政策说明我们如何收集、使用、保存和保护您的个人信息。'.repeat(40);
// Google 登录识别步骤：账号框是 type=text、无 placeholder，字段语义只在 aria-label 里
fs.writeFileSync(path.join(fixtures, 'identifier.html'), `<!doctype html><html><head><meta charset="utf-8"><title>登录 - Google 账号</title></head>
<body><h1>登录</h1>
<form><input type="text" name="identifier" id="identifierId" autocomplete="username" aria-label="邮箱或电话号码"><br>
<input type="password" name="hiddenPassword" aria-hidden="true" tabindex="-1" style="display:none"><br>
<a href="https://accounts.google.com/TOS?privacy=true">隐私权</a> <a href="https://accounts.google.com/TOS">条款</a>
<button>下一步</button></form></body></html>`);
fs.writeFileSync(path.join(fixtures, 'privacy.html'), `<!doctype html><html><head><meta charset="utf-8"><title>隐私政策 - 示例网</title></head>
<body><h1>隐私政策</h1><p>${longText}</p><p>${longText}</p></body></html>`);
fs.writeFileSync(path.join(fixtures, 'article.html'), `<!doctype html><html><head><meta charset="utf-8"><title>一篇普通文章</title></head>
<body><h1>如何煮一杯好咖啡</h1><p>咖啡豆要新鲜研磨。</p></body></html>`);
fs.writeFileSync(path.join(fixtures, 'fixture-policy.html'), `<!doctype html><meta charset="utf-8"><title>隐私政策样例</title><p>${'PRIVACY-FIXTURE '.repeat(20)}</p>`);

fs.cpSync(dist, testDist, { recursive: true });
const manifest = JSON.parse(fs.readFileSync(path.join(testDist, 'manifest.json'), 'utf8'));
delete manifest.optional_host_permissions;
manifest.host_permissions = ['*://*/*'];
fs.writeFileSync(path.join(testDist, 'manifest.json'), JSON.stringify(manifest, null, 2));

const prompts = [];
const requestedDocs = [];
const termsResponse = Promise.withResolvers();
const partialQuote = '我们可能会与第三方共享您的个人数据';
const partialResponse = Promise.withResolvers();
const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://x').pathname;
  if (pathname === '/chat/completions' && req.method === 'POST') {
    let data = '';
    for await (const chunk of req) data += chunk;
    const prompt = JSON.parse(data).messages.find(({ role }) => role === 'user').content;
    prompts.push(prompt);
    if (prompt.includes('TERMS-FIXTURE')) await termsResponse.promise;
    if (prompt.includes('PARTIAL-FAIL')) await partialResponse.promise;
    const result = prompt.includes('PARTIAL-FAIL') ? { finish_reason: 'length' } : {};
    const findings = prompt.includes(partialQuote)
      ? [{ class: 'data_sharing', verdict: 'present', quote: partialQuote }] : [];
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ ...result, message: { content: JSON.stringify({ findings }) } }] }));
    return;
  }
  if (pathname.startsWith('/fixture-')) requestedDocs.push(pathname);
  const file = path.join(fixtures, decodeURIComponent(pathname));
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
  ws.onclose = () => {
    for (const complete of pending.values()) complete({ error: { message: 'CDP connection closed' } });
    pending.clear();
  };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (onEvent) onEvent(m);
  };
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const send = (method, params = {}) => new Promise((resolve) => {
    if (ws.readyState !== WebSocket.OPEN) {
      resolve({ error: { message: 'CDP connection is not open' } });
      return;
    }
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
const PILL = `(() => { const h = document.querySelector('[data-clause-eye-pill]'); return h ? (h.shadowRoot ? h.shadowRoot.textContent : '').replace(/\\s+/g, ' ').trim() : null; })()`;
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
  return t && t.includes('条目') ? t : null;
});
check('login.html 出 pill', Boolean(loginPill), loginPill?.slice(0, 60) ?? 'null');
await nav(`${base}/login.html`);
check('同站重访仍出 pill', Boolean(await waitFor(() => evalJs(PILL))));

// 2) 文章页 → 无 pill
await nav(`${base}/article.html`, 3000);
check('article.html 无 pill', (await evalJs(PILL)) === null);
// aria-label-only 账号框（Google identifier 步骤）：无可见密码框也应识别为 T1/T0 出 pill
await nav(`${base}/identifier.html`, 2200);
const identifierPill = await waitFor(async () => {
  const p = await evalJs(PILL);
  return p && p.includes('条目') ? p : null;
}, 5000);
check('aria-label 账号框（Google 登录样式）出 pill', Boolean(identifierPill), identifierPill?.slice(0, 60) ?? 'null');

// 3) 隐私政策页 → 无 pill、工具栏角标 1
await nav(`${base}/privacy.html`, 3000);
const privacyPill = await evalJs(PILL);
const badge = await readBadge('privacy.html');
check('privacy.html 无 pill', privacyPill === null);
check('privacy.html 角标 = 1', badge === '1', String(badge));

// 4) 弹窗型登录：点之前无、点之后有
await nav(`${base}/modal.html`, 2500);
const before = await evalJs(PILL);
await evalJs(`document.getElementById('open').click()`);
const modalPill = await waitFor(async () => {
  const t = await evalJs(PILL);
  return t && t.includes('条目') ? t : null;
});
check('modal 点击前无 pill', before === null);
check('modal 点击后出 pill（两条 span+window.open 协议）', Boolean(modalPill?.includes('2 份协议')), modalPill?.slice(0, 60) ?? 'null');
check('探测点击没有真的开新标签', (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).filter((t) => t.type === 'page').length === 1);
await evalJs(`document.getElementById('modal').style.display = 'none'`);
check('收起登录弹窗后移除 pill', Boolean(await waitFor(async () => (await evalJs(PILL)) === null)));
await evalJs(`document.getElementById('open').click()`);
check('重开登录弹窗后恢复 pill', Boolean(await waitFor(() => evalJs(PILL))));

const debugTargets = () => fetch(`http://127.0.0.1:${debugPort}/json/list`).then((res) => res.json());
const findLivePopup = () => waitFor(async () => (await debugTargets()).find((target) =>
  target.url === `chrome-extension://${extId}/popup/index.html`));
const workerTarget = (await debugTargets()).find((target) => target.type === 'service_worker' && target.url.includes(extId));
if (workerTarget) {
  const worker = await connect(workerTarget.webSocketDebuggerUrl);
  const opened = await worker.send('Runtime.evaluate', {
    expression: `(async () => {
      await chrome.storage.local.set({settings: {apiKey: 'fixture', baseUrl: ${JSON.stringify(base)}}});
      await chrome.action.openPopup();
    })()`,
    awaitPromise: true,
  });
  worker.ws.close();
  let liveTarget = await findLivePopup();
  if (liveTarget) {
    let livePopup = await connect(liveTarget.webSocketDebuggerUrl);
    const evalPopup = async (expression, awaitPromise = false) => (await livePopup.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise,
    })).result?.result?.value;
    const diagnostics = await waitFor(async () => {
      const state = await evalPopup(`({heading: document.querySelector('#body h3')?.textContent,
        details: document.querySelector('.diagnostics pre')?.textContent})`);
      return state?.heading ? state : null;
    }, 14000);
    check('面板默认只读取首份协议，失败时仍提供切换', Boolean(
      diagnostics?.heading === '协议未能解析' &&
      diagnostics.details?.includes('页面脚本探测 JS 协议：2 条链接') &&
      diagnostics.details.includes('http-404') &&
      !requestedDocs.includes('/fixture-policy.html') &&
      await evalPopup(`document.querySelectorAll('#agreement-select option').length === 2`)
    ), diagnostics?.details?.replaceAll('\n', ' | '));
    const select = (index) => evalPopup(`(() => {
      const select = document.querySelector('#agreement-select');
      select.value = ${JSON.stringify(String(index))};
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    const showsDoc = (title) => waitFor(() => evalPopup(
      `Boolean(document.querySelector('.verdict') && document.querySelector('.docs').textContent.includes(${JSON.stringify(title)}))`,
    ));
    await select(1);
    check('切换后独立解析隐私政策', Boolean(await showsDoc('隐私政策样例')) &&
      prompts.length === 1 && prompts[0].includes('PRIVACY-FIXTURE'));
    fs.writeFileSync(path.join(fixtures, 'fixture-terms.html'), `<!doctype html><meta charset="utf-8"><title>用户协议样例</title><p>${'TERMS-FIXTURE '.repeat(20)}</p>`);
    await select(0);
    const started = await waitFor(() => prompts[1]?.includes('TERMS-FIXTURE'));
    try {
      livePopup.ws.close();
      await browser.send('Target.closeTarget', { targetId: liveTarget.id });
      const { result } = await browser.send('Target.createTarget', {
        url: `chrome-extension://${extId}/popup/index.html`, background: true,
      });
      liveTarget = await waitFor(async () => (await debugTargets()).find((target) => target.id === result?.targetId));
      if (liveTarget) {
        livePopup = await connect(liveTarget.webSocketDebuggerUrl);
        const loading = await waitFor(() => evalPopup(`Boolean(document.querySelector('#agreement-select:disabled') && document.querySelector('.prog')?.textContent.includes('0/1'))`));
        const duplicate = await waitFor(() => prompts.length > 2, 900, 100);
        check('解析未完成时关闭并重开面板，不重复发模型请求', Boolean(started && loading && !duplicate));
      } else {
        check('重开真实工具栏面板', false);
      }
    } finally {
      termsResponse.resolve();
    }
    if (liveTarget) {
      check('重开后收到同一份用户协议报告', Boolean(await showsDoc('用户协议样例')) &&
        prompts.length === 2 && !prompts[1].includes('PRIVACY-FIXTURE'));
      await select(1);
      check('切回已解析协议复用本地缓存', Boolean(await showsDoc('隐私政策样例')) && prompts.length === 2);
      await evalPopup(`document.querySelector('.nav-item[data-tab="history"]').click()`);
      const historyRow = `Array.from(document.querySelectorAll('.hitem')).find(row => row.textContent.includes('用户协议样例'))`;
      const foundHistory = await waitFor(() => evalPopup(`Boolean(${historyRow})`));
      if (foundHistory) {
        await evalPopup(`(${historyRow}).click()`);
        check('打开档案时仍停留在「我签过的」', Boolean(await showsDoc('用户协议样例')) &&
          await evalPopup(`Boolean(document.querySelector('[data-tab="history"].on') && !document.querySelector('#agreement-select'))`));
        await evalPopup(`document.querySelector('[data-action="go-check"]').click()`);
        check('历史报告支持查看全部检查和返回档案列表', await evalPopup(`(() => {
          if (document.querySelectorAll('.ck').length !== 10 || !document.querySelector('[data-tab="history"].on')) return false;
          document.querySelector('[data-action="back"]').click();
          document.querySelector('[data-action="history-list"]').click();
          return Boolean(document.querySelector('.hitem'));
        })()`));
        await evalPopup(`(${historyRow}).click()`);
        await showsDoc('用户协议样例');
        await evalPopup(`document.querySelector('.nav-item[data-tab="summary"]').click()`);
        check('切回「本次」恢复原报告和选中的协议，不重新解析', Boolean(await showsDoc('隐私政策样例')) &&
          await evalPopup(`document.querySelector('#agreement-select')?.value === '1'`) && prompts.length === 2);
      } else {
        check('历史档案列表展示已解析的协议', false);
      }
      const refresh = () => evalPopup(`document.querySelector('[data-action="refresh-report"]').click()`);
      const policyReads = () => requestedDocs.filter((url) => url === '/fixture-policy.html').length;
      const readsBefore = policyReads();
      await refresh();
      check('重新读取后，正文未变则不再调用模型', Boolean(await waitFor(() => evalPopup(
        `document.querySelector('.diagnostics pre')?.textContent.includes('使用当前协议的缓存报告') && !document.querySelector('[data-action="refresh-report"]')`,
      ))) && policyReads() > readsBefore && prompts.length === 2);
      fs.writeFileSync(path.join(fixtures, 'fixture-policy.html'), `<!doctype html><meta charset="utf-8"><title>隐私政策样例</title><p>${'PRIVACY-FIXTURE-REVISED '.repeat(20)}</p>`);
      await select(0);
      await showsDoc('用户协议样例');
      await select(1);
      await showsDoc('隐私政策样例');
      await refresh();
      check('同一 URL 的正文变化后不复用旧报告', Boolean(await waitFor(() => prompts[2]?.includes('PRIVACY-FIXTURE-REVISED'))) &&
        Boolean(await showsDoc('隐私政策样例')) && prompts.length === 3);
      const reportKey = JSON.stringify(`report:127.0.0.1:${base}/fixture-policy.html`);
      const readHash = () => evalPopup(`chrome.storage.local.get(${reportKey}).then(data => data[${reportKey}].result.docHash)`, true);
      const previousHash = await readHash();
      fs.writeFileSync(path.join(fixtures, 'fixture-policy.html'), `<!doctype html><meta charset="utf-8"><title>隐私政策样例</title>
        <p>第一条 ${partialQuote}。${'数据使用补充说明。'.repeat(160)}</p>
        <p>第二条 PARTIAL-FAIL。${'数据保存补充说明。'.repeat(160)}</p>`);
      await select(0);
      await showsDoc('用户协议样例');
      await select(1);
      await showsDoc('隐私政策样例');
      await refresh();
      try {
        check('扫描期间显示已核验原文，不提前下结论', Boolean(await waitFor(() => evalPopup(
          `document.querySelector('.prog')?.textContent.includes('1/2') &&
           document.body.textContent.includes(${JSON.stringify(partialQuote)}) && !document.querySelector('.verdict')`,
        ))));
      } finally {
        partialResponse.resolve();
      }
      check('扫描不完整不覆盖旧缓存，也不把未确认显示为未提及', Boolean(await waitFor(() => evalPopup(
        `document.querySelector('.verdict')?.textContent === '扫描不完整' && document.querySelector('.verdict-sub')?.textContent.includes('未确认')`,
      ))) && Boolean(previousHash) && await readHash() === previousHash);
      livePopup.ws.close();
      await browser.send('Target.closeTarget', { targetId: liveTarget.id });
    }

    // 未配置 API key：仍能扫描页面并用本地缓存出报告；缓存未命中才提示配置
    const swNow = (await debugTargets()).find((target) => target.type === 'service_worker' && target.url.includes(extId));
    if (swNow) {
      const w = await connect(swNow.webSocketDebuggerUrl);
      await w.send('Runtime.evaluate', {
        expression: `(async () => {
          const { settings } = await chrome.storage.local.get(['settings']);
          await chrome.storage.local.set({settings: {...(settings || {}), apiKey: ''}});
          await chrome.action.openPopup();
        })()`,
        awaitPromise: true,
      });
      w.ws.close();
      const noKeyTarget = await findLivePopup();
      if (noKeyTarget) {
        const noKeyPopup = await connect(noKeyTarget.webSocketDebuggerUrl);
        const evalNoKey = async (expression) => (await noKeyPopup.send('Runtime.evaluate', { expression, returnByValue: true })).result?.result?.value;
        const popupState = () => evalNoKey(`({reported: Boolean(document.querySelector('.verdict')), docs: document.querySelector('.docs')?.textContent || '', diag: document.querySelector('.diagnostics pre')?.textContent || '', banner: document.querySelector('.banner')?.textContent || '', onboard: document.body.innerText.includes('自带 API key')})`);
        const cachedState = await waitFor(async () => {
          const s = await popupState();
          return s?.reported ? s : null;
        }, 14000);
        check('未配置 API key 仍用本地缓存出报告', Boolean(
          cachedState && cachedState.docs.includes('用户协议样例') &&
          cachedState.diag.includes('使用当前协议的缓存报告') &&
          !cachedState.diag.includes('未配置 API key') &&
          prompts.length === 6
        ), cachedState?.diag.replaceAll('\n', ' | ').slice(0, 140));
        await evalNoKey(`(() => {
          const s = document.querySelector('#agreement-select');
          if (!s) return;
          chrome.storage.local.remove(${JSON.stringify(`report:127.0.0.1:${base}/fixture-policy.html`)}).then(() => {
            s.value = '1';
            s.dispatchEvent(new Event('change', {bubbles: true}));
          });
        })()`);
        const missState = await waitFor(async () => {
          const s = await popupState();
          return s?.banner.includes('API key') && s.onboard ? s : null;
        }, 12000);
        check('未配置 API key 且无缓存时回退到填写页', Boolean(missState) && prompts.length === 6, missState?.banner);
        // 点「先看看」后切换协议：不再被弹回 onboard；已缓存协议仍可看，未缓存协议停在缺少 key 状态
        await evalNoKey(`document.querySelector('[data-action="skip"]').click()`);
        const skipped = await waitFor(async () => {
          const s = await popupState();
          return !s.banner && !s.onboard && await evalNoKey(`document.body.innerText.includes('还没有 API key')`) ? s : null;
        }, 3000);
        const selectNoKey = (index) => evalNoKey(`(() => {
          const s = document.querySelector('#agreement-select');
          if (!s) return false;
          s.value = ${JSON.stringify(String(index))};
          s.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        })()`);
        await selectNoKey(1);
        const stayedNoKey = await waitFor(() => evalNoKey(
          `document.body.innerText.includes('还没有 API key') && !document.body.innerText.includes('自带 API key') && Boolean(document.querySelector('#agreement-select'))`,
        ), 4000);
        check('跳过 onboard 后切换协议停在缺少 key 状态而非弹回 onboard', Boolean(skipped && stayedNoKey), skipped ? 'no-key screen' : 'skip failed');
        await selectNoKey(0);
        const cachedAfterSkip = await waitFor(() => evalNoKey(
          `Boolean(document.querySelector('.verdict') && document.querySelector('.docs')?.textContent.includes('用户协议样例'))`,
        ), 5000);
        check('跳过 onboard 后切换协议仍可查看已缓存报告', Boolean(cachedAfterSkip) && prompts.length === 6);
        noKeyPopup.ws.close();
        await browser.send('Target.closeTarget', { targetId: noKeyTarget.id });
      } else {
        check('未配置 API key 仍用本地缓存出报告', false, '未打开面板');
      }
    } else {
      check('未配置 API key 仍用本地缓存出报告', false, '未找到扩展 service worker');
    }
  } else {
    check('打开真实工具栏面板', false, opened.result?.exceptionDetails?.exception?.description);
  }
} else {
  check('打开真实工具栏面板', false, '未找到扩展 service worker');
}

// 5) popup（demo 模式）真扩展上下文渲染
await nav(`chrome-extension://${extId}/popup/index.html?demo=1`, 2000);
const popupText = await evalJs(`document.body ? document.body.innerText : ''`);
check('popup demo 渲染', typeof popupText === 'string' && popupText.length > 80 && popupText.includes('条目'), `${(popupText || '').length} chars`);

// 5b) 安装欢迎页（标签页模式）：说明全网权限用途；测试版已预授权限 → 显示已授权
await nav(`chrome-extension://${extId}/popup/index.html?welcome=1`, 1500);
const welcomeText = await evalJs(`document.body ? document.body.innerText : ''`);
check('欢迎页渲染并说明权限用途', typeof welcomeText === 'string' &&
  welcomeText.includes('欢迎使用条目') &&
  welcomeText.includes('读取和更改您在所有网站上的所有数据') &&
  welcomeText.includes('已授权') &&
  !welcomeText.includes('注册 / 登录页出现'), `${(welcomeText || '').length} chars`);

// 6) 扩展重载后：已开标签里的旧 content script 应静默收摊，不再报 Extension context invalidated
// 先确认 console 采集真的工作（否则下面的断言会空转）
await evalJs(`console.warn('[clause-eye] capture-probe')`);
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
const invalidationNoise = pageEvents.filter((line) => /clause-eye|context invalidated/i.test(line));
check('扩展重载后不报 Extension context invalidated', invalidationNoise.length === 0, invalidationNoise.join(' | ').slice(0, 160));

const failed = checks.filter((c) => !c.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} passed`);

// 清理：只杀自己的 Chrome 进程树
const pid = chrome.pid;
if (process.platform === 'win32') {
  await new Promise((resolve) => execFile('taskkill', ['/PID', String(pid), '/T', '/F'], () => resolve()));
} else {
  try { chrome.kill('SIGKILL'); } catch { /* 已退出 */ }
}
page.ws.close(); browser.ws.close(); server.close();
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows 文件句柄偶尔还占着 */ }
process.exit(failed.length ? 1 : 0);
