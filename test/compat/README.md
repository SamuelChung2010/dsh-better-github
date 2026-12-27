# 本机 DSH 工具兼容性检查

此脚本单独运行，不属于 `npm test`，也不进入插件安装包。使用 Node.js 22.19 以上版本，在项目根目录执行以下命令。

```sh
npm run build
node --test test/compat/installed-tools.mjs
```

脚本在 Windows 用户安装目录或 macOS 的应用程序目录查找 `app.asar`。其他安装位置可用环境变量 `DSH_APP_ASAR` 指定**可信官方安装包**的绝对路径。例如在 PowerShell 中运行以下命令。

```powershell
$env:DSH_APP_ASAR = 'C:\Program Files\DeepSeek Harness\resources\app.asar'
node --test test/compat/installed-tools.mjs
```

当前版本为 DeepSeek Harness Desktop `0.4.0-rc.1`，构建 `ffc697bec91f2534da31a64de8202ae0f2deae60`。脚本同时保留 `0.3.0-rc.5`（构建 `2166715e06e8545311716ac63f070f8ee8edcb19`）和 `0.3.0-rc.4`（构建 `63fc956a03bd0f5959dc06614651ee8016a6b53e`）。遇到不同版本或构建时，先核对该版本的打包结构与工具接口，再更新独立脚本。脚本内的版本检查不限制产品加载。

脚本以只读方式打开 ASAR，在独立测试进程中加载官方工具注册表、参数校验器、调度器、作用域和 JSON 工具。它不会启动桌面应用或读写用户 Profile。测试进程会清除 GitHub 和模型相关环境变量，使用 Fake gh 拦截调用并拒绝额外子进程。

验收覆盖 20 个工具的注册和参数声明，以及 `bgh_issue_create` 的审批分派。审批服务缺失、拒绝、取消、不可用时应有零次写入，单次同意时应有一次模拟写入。审批响应、Cordis 上下文和 CLI 由测试提供。此检查不覆盖用户实际点击审批卡、真实网络或仓库写入。

### 独立版本验证

可将 `BGH_COMPAT_MODULES` 指向受信任的独立 `node_modules` 绝对路径，再运行 `npm run test:compat`。该模式读取同一版本的 `@deepseek-ai/dsh-tools`、`dsh-error`、`dsh-scope`、`dsh-util-values`（均为同一命名空间）的 package.json 和已编译模块。它不会取代默认的 ASAR 构建校验。切回默认前移除该环境变量。

独立 npm CLI 的 Web 测试可同时设置 `BGH_DSH_BIN` 为匹配的 Node 可执行文件绝对路径，`BGH_DSH_CLI` 为 `@deepseek-ai/dsh/lib/bin.js` 绝对路径。测试保留 Fake gh 在 PATH 首位，截图输出与桌面版 CLI 分开。正式安装目录和正式 Profile 均不参与。

## 真实 GitHub CLI 回环

运行 `npm run test:gh`。脚本使用本机 gh 可执行文件、临时空 Home、无实际凭据的环境和只绑定 `127.0.0.1` 的模拟服务。检查空 Profile 的状态 JSON、GET 编码、POST 标准输入和 401/403 错误形状。它不验证真实账号和服务器权限。缺少 `--no-refresh` 的旧版 CLI 会跳过空 Profile 探测。

## Windows Desktop Host

启用 `BGH_DESKTOP_UI=1` 时还会验证「＋」菜单中的命令简介、导入议题和从空白草稿中移除引用。

`dsh.cmd` 需要在 PATH 中。此测试使用已安装的 Windows 桌面运行时，从全新的 Profile 启动真实 Desktop Host。仅桌面 Host 子进程和可选的独立 Chromium 参与，不占用正式桌面单实例，不注册系统协议。测试中会创建临时 IPC 会话、工作区和 Fake gh 环境，并禁用 pnpm 联网。安装后的匿名访问必须失败，确认前写入次数为零，确认后只产生一条本地模拟评论。可选的 UI 检查用临时 HttpOnly Cookie 打开该实例，检查详情中实际可见的评论。

```powershell
npm run pack:local
$env:BGH_ARCHIVE = 'artifacts/dsh-better-github-0.4.1.tgz'
$env:BGH_DESKTOP_UI = '1'
npm run test:desktop
```

不指定 `BGH_ARCHIVE` 时使用本地源码目录的 `link:` 方式。没有 Chrome 时可将 `BGH_CHROMIUM` 指向可信 Chromium 程序，或清除 `BGH_DESKTOP_UI` 只跑主机测试。浏览器与 Web Profile 的整体验收见[测试说明](../../docs/verification.md)。
