# 条看

> 注册/登录时，把《用户协议》《隐私政策》里没人看的小字，读成「一句话结论 + 3–5 条红黄绿灯要点」。
> 每条要点都能点回原文引文。

**状态**：v1 MVP · Chrome / Edge（Manifest V3）· 侧载（未上架）· 仅 BYOK（自带 API key，无后端）。

---

## 安装（侧载）

```bash
npm install
npm run build
```

1. 打开 `chrome://extensions`
2. 右上角打开 **开发者模式**
3. 点 **加载已解压的扩展程序**，选本仓库的 `dist/` 目录

## 首次使用

1. 点工具栏的「**条**」图标 → 进 **设置**，填 BYOK：`baseUrl` / `model` / `apiKey`
   （默认占位：`https://api.deepseek.com/v1` + `deepseek-chat`；换成任何 OpenAI-compatible 端点都行）
2. 点 **测试连接**，看到「✓ 连接正常」即通
3. 打开任意注册/登录页 → 右下角会出现 pill「条看 · N 份协议」
4. 打开协议正文页（如 `/privacy`）→ 只在工具栏图标上亮角标数字
5. 任意页面：右键 →「**用条看读这页**」

## 权限说明

| 权限 | 干什么用 |
|---|---|
| `storage` | 保存设置（baseUrl/model/apiKey）、关注点、本地档案、pill 频控状态 |
| `scripting` | 在你授权后注入 content script；右键手动读页时取页面链接 |
| `activeTab` | 你点工具栏图标时，才能读当前标签 |
| `contextMenus` | 右键菜单「用条看读这页」 |
| `optional_host_permissions: *://*/*` | **安装时不申请**。首次点「开始解析」时在弹窗里请求一次；拒绝了就退回手动粘贴文本 |

## 怎么保证不瞎编

固定 **10 类** taxonomy → LLM 只回 JSON → **每条 `quote` 必须能在原文里 substring 命中，否则整条丢弃** → 通过的存下在规范化文本里的 `span`，详情页靠它高亮原文上下文。
结果里带 `taxonomyVersion` / `promptVersion`，规则升级后旧结果能被认出来。

## 隐私

- 无账号、无遥测、无统计
- 只对你点击解析的那几个协议链接发请求；其它页面不读、不上传
- API key 只存本机 `chrome.storage.local`
- 不记录浏览历史；本地档案里只有你解析过的站
- 同一站点 24 小时内最多出现一次 pill；点 pill 上的 × 之后该站不再提示

## 开发命令

| 命令 | 作用 |
|---|---|
| `npm test` | Vitest 单测（core / adapters / llm / storage / popup screens） |
| `npm run e2e` | **真浏览器 e2e**（先 `npm run build`）：无头 Chrome 加载 `dist`，fixture 断言 登录页 pill / 弹窗 pill / 隐私页角标 / popup 渲染（7 项） |
| `npm run e2e:real` | **真实站点探测**（先 `npm run build`）：无头 Chrome 访问真实登录/隐私页，对比「页面事实推出的期望 tier」与「真出现 pill」；默认 8 个 URL，可传参自定义 |
| `npx tsc --noEmit` | 类型检查 |
| `npm run build` | 本地产物：**不压缩 + 带 sourcemap**（`dist/*.js` 可读、报错能对回 `src/*.ts`），产出 `dist/manifest.json`、`background.js`、`content.js`、`content-main.js`（IIFE）、`popup/index.html` |
| `npm run build:prod` | 发版用：压缩、不带 sourcemap（目前还没发过，仅备用） |
| `node --experimental-strip-types scripts/cost.ts --dry` | 成本脚本自检（不发网络） |
| `TIAOKAN_API_KEY=sk-xxx node --experimental-strip-types scripts/cost.ts <url> [url...]` | 真跑一份协议统计 token 与估算成本（`TIAOKAN_BASE_URL` / `TIAOKAN_MODEL` 可覆盖） |

popup 预览：加载后打开 `popup/index.html?demo=1` 可用内置 mock 结果看 8 个屏（不花真钱）。

## 目录结构

```
src/
  core/      types / normalize / hash / chunk / taxonomy / verify / merge / rank / index(analyze)
  llm/       prompts / openaiCompat(createLlmCall, validateFindingsPayload)
  adapters/  detect(T0/T1/T2) / legalLinks / htmlToText / fetchDoc / runAnalyze / permissions / pill
  storage/   settings / history / pillState
  entry/     background.ts / content.ts
  popup/     index.html / popup.ts / popup.css / screens/*（纯字符串渲染）
tests/       与 src 同构的单测
scripts/     cost.ts（token 成本实测）
public/      manifest.json / icons
```

## 已知限制

- `htmlToText` 是正则版（可能抽不全 / 抽歪），还没换 offscreen 的 `DOMParser`
- 协议对话超过 12 个 chunk 时不会截断、也不会在结果里标注「未读完」
- 弹窗里的协议若是 `span` 等无 `href` 节点（bilibili 登录弹窗就是这样）：靠 MAIN 世界的 `window.open` 钩子 + content 端「探测点击（设 `dataset.tiaokanSuppressOpen=1`，钩子返回 null 不开窗）→ 读 `dataset.tiaokanOpened`」拿到地址。**若站点用 `location` 跳转而不是 `window.open`，探测点击拦不住，会把页面带走**（真实站点里还没遇到，已知风险）
- 在 `chrome://extensions` 重载/更新扩展后，已经开着的标签里的旧 content script 会静默退场（不报 `Extension context invalidated`）；要让该标签重新生效需刷新一下页面
- 协议页若是 JS 注入 / SPA 壳（如百度：`protocal.html` 由 `agreement_pc.js` 灌正文、`privacy.baidu.com` 整页前端渲染），plain fetch 只有几十字 → 自动兜底开一个**后台标签页**真渲染后读 `innerText` 再关掉（标签栏会闪一下；最多 3 条并发 2）
- 只做中文场景优先；不抓登录后 / APP 内协议
- iframe 里的登录框（`allFrames` 未开，例如 163 邮箱）未覆盖
- 没有变更监控、公共协议库、官方额度（都是 v2）
- 真实页面验证范围：`npm run e2e:real`（github / 知乎 / bilibili / 微博 / 淘宝 / 小红书 / 知乎隐私页 / 抖音 / bilibili 首页弹窗）。真浏览器里的「授权弹窗」与 LLM 真解析仍需人工 + key

## v1 手测清单

- [ ] 打开任一注册/登录页 → 右下角出现 pill
- [ ] 点开 pill → 30 秒内出结果，present ≥ 3 条且带引文
- [ ] 点任一条要点 → 看到引文 + 原文上下文，与源页一致
- [ ] `zhihu.com/term/privacy` → 只出工具栏角标，不出 pill
- [ ] 任意页右键「用条看读这页」→ 能出结果
- [ ] 点 pill 的 × → 该站不再出现
- [ ] 断网 / 坏 key → 有明确报错，且可粘贴文本兜底
