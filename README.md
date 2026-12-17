# 条目 · ClauseEye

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

1. 安装后会自动打开 **欢迎页**（独立标签页）：先说明为什么需要「读取和更改您在所有网站上的所有数据」权限，再引导点「授权并开启」、填 BYOK：`baseUrl` / `model` / `apiKey`
   （默认占位：`https://api.deepseek.com/v1` + `deepseek-chat`；换成任何 OpenAI-compatible 端点都行）
   - 授权前工具栏图标会一直挂角标「1」，授权后自动清除
   - 关掉欢迎页也没关系：点工具栏的「**条**」图标 → 「授权并开始解析」，或进 **设置** → 站点访问「去授权」
2. 在 **设置** 里点 **测试连接**，看到「✓ 连接正常」即通（欢迎页不阻塞这一步）
3. 打开任意注册/登录页 → 右下角会出现 pill「条目 · N 份协议」
4. 打开协议正文页（如 `/privacy`）→ 只在工具栏图标上亮角标数字
5. 任意页面：右键 →「**用条目读这页**」

面板按协议分别出报告：默认只解析第一份，可用「切换协议」选择其他协议。未读的协议按需解析，已读的协议使用各自的本地缓存。关掉面板再打开并选中同一份协议时，如果后台仍在解析，会等待原请求，不会重复调用模型。

从「我签过的」打开历史报告后，可返回档案列表；切回「本次」会保留当前页的报告和所选协议。

## 权限说明

| 权限 | 干什么用 |
|---|---|
| `storage` | 保存设置（baseUrl/model/apiKey）、关注点、本地档案、手动关闭 pill 的站点 |
| `scripting` | 在你授权后注入 content script；右键手动读页时取页面链接 |
| `activeTab` | 你点工具栏图标时，才能读当前标签 |
| `contextMenus` | 右键菜单「用条目读这页」 |
| `optional_host_permissions: *://*/*` | **安装时不申请**。安装完自动打开欢迎页引导授权（或之后在面板「授权并开始解析」/ 设置页「去授权」里请求）；拒绝了就退回手动粘贴文本 |

## 怎么保证不瞎编

固定 **10 类** taxonomy → LLM 只回 JSON → **每条 `quote` 必须能在原文里 substring 命中，否则整条丢弃** → 通过的存下在规范化文本里的 `span`，详情页靠它高亮原文上下文。

协议先从行首的章节标记推断层级，再按估算 token 合批，最多 3 路并发。整节放得下就不拆；超预算时从子节向下拆，缺少可靠标记时回退到段落、句子和长度上限。续批会带上所属标题和能识别出的简短引导原文；行内引用不会强制断开原句。引文必须在实际送给模型的该批正文中命中。扫描中会显示已核验的原文；有批次失败时，报告标为「扫描不完整」，未确认项不作结论，也不会存成完整报告。

条目详情中的原文默认最多显示三行，可展开查看完整引文和上下文。
完整报告保存在本机 `chrome.storage.local`，不缓存全文。打开已有报告会标明「上次分析」；点「分析当前版本」后重新读取协议，仅在正文哈希、模型来源、模型名称和规则版本均未改变时复用，不再调用模型。

## 隐私

- 无账号、无遥测、无统计
- 只对你点击解析的那几个协议链接发请求；其它页面不读、不上传
- API key 只存本机 `chrome.storage.local`
- 不记录浏览历史；本地档案里只有你解析过的站
- 符合触发条件时，pill 不限展示次数；点 pill 上的 × 后该站停止提示，可在设置中重置提醒状态

## 开发命令

| 命令 | 作用 |
|---|---|
| `npm test` | Vitest 单测（core / adapters / llm / storage / popup screens） |
| `npm run e2e` | **真浏览器 e2e**（先 `npm run build`）：无头 Chrome 加载 `dist`，验证登录页重访和弹窗重开时的 pill、隐私页角标和 popup 渲染 |
| `npm run e2e:real` | **真实站点探测**（先 `npm run build`）：无头 Chrome 访问真实登录/隐私页，对比「页面事实推出的期望 tier」与「真出现 pill」；默认 8 个 URL，可传参自定义 |
| `npx tsc --noEmit` | 类型检查 |
| `npm run dev` | 监听开发：先完整构建一次，再并行监听 `src/` 与 `public/` 并在改动后重写 `dist/`（dev 构建，不压缩 + sourcemap）。改完在 `chrome://extensions` 重新加载扩展、刷新待测页 |
| `npm run build` | 本地产物：**不压缩 + 带 sourcemap**（`dist/*.js` 可读、报错能对回 `src/*.ts`），产出 `dist/manifest.json`、`background.js`、`content.js`、`content-main.js`（IIFE）、`popup/index.html` |
| `npm run build:prod` | 发版用：压缩、不带 sourcemap（目前还没发过，仅备用） |
| `node --experimental-strip-types scripts/cost.ts --dry` | 成本脚本自检（不发网络） |
| `CLAUSEEYE_API_KEY=sk-xxx node --experimental-strip-types scripts/cost.ts <url> [url...]` | 真跑一份协议统计 token 与估算成本（`CLAUSEEYE_BASE_URL` / `CLAUSEEYE_MODEL` 可覆盖） |

popup 预览：加载后打开 `popup/index.html?demo=1` 可用内置 mock 结果看 8 个屏（不花真钱）。

开发诊断：运行 `npm run build`，重载扩展并刷新待测页。打开面板后可展开「开发诊断」，查看识别层级、链接来源和数量，以及解析失败时的原因码（如 `http-404`、`timeout`、`too-short`）。诊断不会上传日志或记录 API key；`npm run build:prod` 不包含该入口。

京东注册页在开发构建中有额外的本地控制台诊断：打开注册页的 DevTools → Console，再打开扩展面板，过滤 `[clause-eye]`。可展开两份弹窗协议，查看提取全文、批次数、每批原文偏移和实际提示词；打印本身不调用模型，生产构建不打印正文。

## 目录结构

```
src/
  core/      types / normalize / hash / chunk / taxonomy / verify / merge / rank / index(analyze)
  llm/       prompts / openaiCompat(createLlmCall, validateFindingsPayload)
  adapters/  detect(T0/T1/T2) / legalLinks / htmlToText / fetchDoc / runAnalyze / permissions / pill
  storage/   settings / history / pillState
  entry/     background.ts / content.ts
  popup/     index.html / popup.ts / popup.css / screens/*（lit-html 模板，含 welcome 欢迎页）
tests/       与 src 同构的单测
scripts/     cost.ts（token 成本实测）
public/      manifest.json / icons
```

## 已知限制

- `htmlToText` 是正则版（可能抽不全 / 抽歪），还没换 offscreen 的 `DOMParser`
- 协议对话超过 12 个 chunk 时不会截断、也不会在结果里标注「未读完」
- 登录/注册页会同时识别有效链接和无地址候选。`id` / `class` 的语义词只用于辅助定位同意区；无 `href` 或 `href="#"` 的 `<a>` 计入候选，不会自动点击，也不会计入 pill。开发诊断可区分无候选和有候选但无地址。
- 百度注册页的三个无地址入口由专用适配器映射到已验证的官方协议地址，不模拟点击；诊断标为「站点适配识别协议」。
- 站点专用规则放在 `src/adapters/agreements/sites/`；注册表按页面来源（协议、域名和端口）选策略，策略再判断适用路径并批量处理候选。通用检测不依赖具体站点。
- 既有的 JS 兜底仍只在没有普通协议链接时，尝试探测原有类型的协议节点（如 bilibili 登录弹窗的 `span`），用 MAIN 世界的钩子捕获 `window.open` 地址。若站点用 `location` 跳转，则无法拦截。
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
- [ ] 任意页右键「用条目读这页」→ 能出结果
- [ ] 点 pill 的 × → 该站不再出现
- [ ] 断网 / 坏 key → 有明确报错，且可粘贴文本兜底
