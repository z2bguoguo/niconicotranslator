# Niconico Translator

[![Chrome 扩展检查](https://github.com/z2bguoguo/niconicotranslator/actions/workflows/release.yml/badge.svg)](https://github.com/z2bguoguo/niconicotranslator/actions/workflows/release.yml)
[![下载](https://img.shields.io/github/v/release/z2bguoguo/niconicotranslator?label=Download)](https://github.com/z2bguoguo/niconicotranslator/releases/latest)
![Manifest V3](https://img.shields.io/badge/Chrome-111%2B-1664c0)

在日本 [Niconico](https://www.nicovideo.jp/) 上用简体中文浏览、看视频和读评论。界面词典随扩展安装，正文和弹幕可接入自己的模型服务。写好中文评论后，点击 **译为日语** 即可预览日文草稿。

[下载扩展](https://github.com/z2bguoguo/niconicotranslator/releases/latest) · [使用说明](#开始使用) · [开发指南](#开发指南) · [反馈问题](https://github.com/z2bguoguo/niconicotranslator/issues)

## 功能

| 使用场景 | 翻译方式 |
| --- | --- |
| 首页、视频页、直播页 | 本地词典优先，包含栏目、播放控制、评论设置、时间与计数格式 |
| 标题、文章和新增文案 | 进入视口时按需翻译。原文先显示，模型每返回一条完整译文就更新相应位置 |
| 视频弹幕 | 覆盖当前画面与预取窗口，译文到达后重绘已显示的文字或滚动位图，拖动进度后重新同步 |
| 评论列表 | 翻译可见评论及之后若干条已加载评论，随滚动更新 |
| Niconico 直播 | 翻译已收到的评论，复用译文处理弹幕。直播无法提前取得尚未发送的消息 |
| 发表评论 | 点击按钮才读取草稿，译成日语后填回。不会自动发送，等待期间修改过的草稿会保留 |

同一段原文在不同位置出现时共用请求。后台以翻译方向和原文为键，将成功的中文译文保存在 IndexedDB 中，刷新或重启浏览器后仍可复用。更换模型时如需重新翻译，可清空缓存并刷新网页。

## 开始使用

1. 从 [Releases](https://github.com/z2bguoguo/niconicotranslator/releases) 下载 `niconico-translator-版本号.zip` 并解压到固定目录。也可[下载 main 分支](https://github.com/z2bguoguo/niconicotranslator/archive/refs/heads/main.zip)并使用其中的 `extension` 文件夹。
2. 在 Chrome 地址栏打开 `chrome://extensions`，开启**开发者模式**，点击**加载已解压的扩展程序**，选择直接包含 `manifest.json` 的目录。
3. 打开或刷新 Niconico。此时即可使用内置词典。点击 Chrome 工具栏的扩展图标打开设置。
4. 需要翻译正文、弹幕、评论或草稿时，勾选**开启在线翻译**，填写基础地址或完整接口地址、模型名称和 API Key。保存时允许访问接口所在域名。
5. 刷新已打开的页面。更新扩展时，用新版文件覆盖原目录并在扩展管理页点击重新加载。

### 接口配置

需要支持 OpenAI Chat Completions 的流式 SSE 接口。公网服务使用 HTTPS，本机服务可使用 HTTP。以下两种地址任选其一，模型名按服务端实际部署填写。

| 服务 | 接口地址示例 |
| --- | --- |
| OpenAI 兼容服务 | `https://api.openai.com/v1` |
| 本机推理服务 | `http://127.0.0.1:1234/v1/chat/completions` |

地址可以填写到 `/v1` 或 `/compatible-mode/v1`，扩展会自动补上 `/chat/completions`。设置页显示实际请求地址。已有完整路径无需修改。遇到 HTTP 404 时，先核对路径，再检查服务商控制台中的模型 ID、工作空间和地域。

**排查翻译问题**　开启调试模式并保存，刷新目标页后回到设置页查看运行日志。可查看请求批次、模型、接口路径、合并和缓存命中次数、首条译文耗时、HTTP 状态和成功条数。点击「导出日志 JSONL」可保存最近 300 条事件。日志在浏览器会话结束后清除，不记录域名、密钥、请求正文或原始响应。词条 JSON 会包含网页原文，分享日志时无需附上词条文件。


默认向后预取 **20 秒弹幕**、**20 条评论**，每批最多 **64 条**。设为 0 可关闭对应的向后预取。接口按量计费时，可缩短窗口或关闭不需要的翻译范围。推理控制会按常见模型名称尝试关闭思考，实际支持取决于服务商。如果出现 HTTP 400，可先改用兼容模式。

### Token 统计

设置页显示今日、累计、上一批的输入、输出及总 Token 数，按本机日期分日，跨浏览器重启保留，可单独重置。统计包含所有在线翻译及草稿，不需要开启调试。调试日志还会列出每批的用量。

流式请求使用 `stream_options.include_usage`。每批只取最后一次有效的 `usage`，缓存输入与推理 Token 属于明细，不重复累加。本地词典及本地缓存命中无需请求。接口明确拒绝该参数时会去掉参数重试。服务商未返回用量的批次会标为未报告，统计可能低于实际用量。计费以服务商账单为准。

### 隐私与数据

- 在线翻译默认关闭。开启后，服务商会收到需要翻译的文本，包括预取内容。请使用可信接口，费用由服务商收取。
- 常规页面扫描跳过输入框、可编辑区域和常见账号、支付页面。请勿把敏感信息写进需要翻译的文章或评论。密钥保存在本机扩展存储，草稿不进入翻译缓存和调试记录。
- 调试模式会在本地收集未命中词典的网页原文，包括可能已由 AI 翻译的内容。在设置中点击**导出 JSON**，分享前请删除不希望公开的内容。缓存与调试记录可以分别清空。

### 使用限制

- 词典无法覆盖所有专题和动态文案。按日文假名及汉字识别候选文本，图片、视频画面中的文字和跨域内嵌页面不做 OCR 或翻译。
- 视频优先更新原生 Canvas 文字和缓存图片。未检测到可替换的绘制指令时，默认启用视频时间轴备用弹幕，显示已加载的滚动、顶部和底部评论。备用层使用自己的排版，可能显示原生个人屏蔽规则过滤的内容。如需严格遵循原生过滤，请在设置中关闭「自动启用视频时间轴备用弹幕」。
- 直播不启用时间轴备用层。无法取得评论时间轴、跨线程绘制或特殊排版时仍可能保留原文。已经离开画面的弹幕不会因迟到的译文重新出现。
- 列表只处理网页已加载的行。网络异常或模型未返回有效译文时保留原文，可在设置里查看最近一次错误。

## 开发指南

扩展使用原生 JavaScript 和 Manifest V3，直接加载 `extension/` 即可调试，无需编译。修改代码后重新加载扩展并刷新目标页。

| 文件 | 职责 |
| --- | --- |
| `extension/dictionary.js` | 固定词条与格式匹配 |
| `extension/content.js` | DOM 增量扫描、可见范围、播放窗口与草稿按钮 |
| `extension/player.js` | 页面主环境的评论响应读取、Canvas 文字与缓存图片重绘 |
| `extension/synced.js` | 根据视频时间定位的备用弹幕层 |
| `extension/core.js` | 接口参数、SSE 与 JSONL 解码、IndexedDB |
| `extension/worker.js` | 后台批处理、跨标签页去重和结果分发 |
| `extension/options.html`、`options.js` | 配置、权限、缓存和词条导出 |

**补充词典**　从调试导出中选取稳定的界面文案，在词典中每行添加一条 `日文=简体中文`。动态数字和时间格式写入 `localize()`。请勿提交用户草稿、完整网页或 API Key。

**运行测试**　使用 Node.js 22 或更高版本。浏览器测试使用本机模拟接口，无需付费密钥。

```sh
node --test tests/*.test.js
npm install --no-save --ignore-scripts playwright@1.56.1
npx playwright install --with-deps chromium
node tests/browser.cjs
```

**发布版本**　更新 `extension/manifest.json` 中的版本号并推送到 `main`。GitHub Actions 在测试通过后打包扩展目录，创建对应版本的 Release 并上传 ZIP 和 SHA-256 校验文件。已存在的版本会跳过发布。
