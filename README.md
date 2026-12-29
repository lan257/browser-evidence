# Browser Evidence · 测试留证

[官网与交互演示](https://app.zephinity.xyz/#eb322292-0c8a-44d4-b371-fe63e96e84e4) · [下载 ZIP](https://github.com/lan257/browser-evidence/releases/latest/download/browser-evidence.zip) · [版本与校验文件](https://github.com/lan257/browser-evidence/releases/latest)

在同一条时间线上查看操作、并发请求、响应和页面异常。可以先标记问题，复盘时只分享有关片段。扩展不录屏，无需账户或采集服务器。

## 开始使用

1. 解压 ZIP。在支持 Manifest V3 的 Chromium 浏览器中打开扩展管理页，开启开发者模式，加载解压后的 `extension` 文件夹。
2. 在获准测试的网页打开扩展，确认当前站点后开始。请求概况和详细快照按需选择。首次试用请使用虚构数据。
3. 复现问题时点标记。暂停期间的操作不会补录。刷新可能产生缺口，跨站或关闭标签会结束记录。
4. 结束后检查会话时间、缺口和未配对请求。按时间或标记选取片段，预览并核对完整 JSON 后再分享。

## 数据边界

基础记录包括有限的控件信息与异常分类。可选请求概况记录 fetch 和 XHR 的编号、方法、状态和耗时。业务码识别仅适合使用 200 表示成功、210 表示未知、其他数值表示失败的 API。非 HTTP 200、非 JSON 或无有效业务码时结果为未知。

详细模式增加坐标、控件名、右键行、输入与变更值、特殊键和快捷键、站点存储快照、模板化页面和请求路径，以及常见 DOM 提示的错误或警告等级。非白名单路径段会被替换。标题也受词表限制。不同页面或请求可能显示为同一模板。

**详细模式可能保存输入的中间值、个人信息、表格业务数据和站点存储。** 密码字段和常见凭据键会被过滤，无法保证识别全部敏感内容。仅在受控测试环境中开启。不要将真实片段放入公开 Issue。会话按开始时间保留 24 小时，导出的副本不随会话清理。扩展不会自动上传测试数据。浏览器更新检查会访问发布服务。

权限用于用户选择的标签页、脚本注入、本机存储、定时清理和导航检测。监听限顶层页面，无法保证覆盖 iframe、Worker、页面预先保存的网络函数或刷新注入前的事件。页面脚本可能影响记录。事件邻近不能证明因果关系，记录也不能代替业务结果核验。

## 更新

- **Windows 解压版** 从 1.3.0 起，结束录制后点「检查更新」，发现新版时点「立即更新」。在完成前保持弹窗打开，再次打开确认版本。检查仅访问 GitHub 发行信息，失败时可由本机助手核验签名包。不会发送录制数据。
- 首次安装助手需要 Windows、Node.js 22.15+ 及本仓库同版本源码。打开浏览器扩展管理页复制扩展 ID，在源码根目录运行 `node scripts/setup.mjs "解压安装的 extension 文件夹绝对路径" 扩展ID`。它在当前用户下为 Chromium 和 Chrome 注册 Native Messaging 主机，仅接受这个 ID 的检查和升级请求，不设后台服务和计划任务。助手安装于 `%LOCALAPPDATA%\BrowserEvidence\Updater`。只允许一个独立解压目录，不能直接使用 Git 工作区。
- 更新助手只接受固定发布者签名的 CRX3 和确认过的目标版本，原目录保存在同级 `.backup` 目录。需要回退时执行 `node scripts/update.mjs "安装目录" --rollback` 再重新加载。未配置助手或旧版本可下载 ZIP 替换原目录并重新加载。浏览器可能要求批准本机通信权限。
- **长会话** 预览和保存没有 1,000 条限制。桥接文件上限 64 MiB。MCP 参数 `offset` 从 0 开始，`limit` 默认 500，最多 1000，`anomaliesOnly` 只看异常。使用 `nextOffset` 继续阅读。
- **签名版** 支持自托管 CRX3 的浏览器或受管环境可使用发布页的 `browser-evidence.crx`。扩展 ID 为 `hcmjaopfinfbhakndodojokkckoaaeod`，更新源为 `https://github.com/lan257/browser-evidence/releases/latest/download/updates.xml`。由浏览器决定检查、验证和安装时机。常规 Windows Chrome 对商店外安装有限制。请遵守浏览器和组织策略。

## 本地开发

使用 Node.js 22.15 或更新版本，无需安装 npm 依赖。浏览器测试需要 Chrome for Testing，通过 `TEST_CHROME` 指定可执行文件。测试使用临时配置和合成数据。

```sh
node demo.mjs
# 另一个终端
node test.mjs --release
node bridge/test.mjs
node bridge/read.mjs bridge/example.json
```

`node bridge/read.mjs 文件路径 --mcp` 只允许读取启动时指定的 JSON。默认在本地校验。如果配置 `EVIDENCE_KABOOM`，将调用经摘要校验的 Kaboom Windows x64 0.8.8，可能在本机临时目录留下日志。向外部模型提供片段前请自行审查。

维护者使用 `node scripts/release.mjs` 构建，再运行 `node scripts/release.mjs --verify`。发布需要与 `scripts/signer.id` 匹配的私钥。校验已下载的四个发布文件时，将它们放入同版本源码的 `dist/` 后执行验证命令，无需私钥。私钥须离线备份，不得提交。
