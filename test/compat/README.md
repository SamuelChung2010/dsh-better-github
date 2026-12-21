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

本次适配的是 DeepSeek Harness Desktop `0.3.0-rc.4`，构建提交 `63fc956a03bd0f5959dc06614651ee8016a6b53e`。遇到不同版本或构建时，先核对该版本的打包结构与工具接口，再更新独立脚本。脚本内的版本检查不限制产品加载。

脚本以只读方式打开 ASAR，在独立测试进程中加载官方工具注册表、参数校验器、调度器、作用域和 JSON 工具。它不会启动桌面应用或读写用户 Profile。测试进程会清除 GitHub 和模型相关环境变量，使用 Fake gh 拦截调用并拒绝额外子进程。

验收覆盖 20 个工具的注册和参数声明，以及 `bgh_issue_create` 的审批分派。审批服务缺失、拒绝、取消、不可用时应有零次写入，单次同意时应有一次模拟写入。审批响应、Cordis 上下文和 CLI 由测试提供。此检查不覆盖用户实际点击审批卡、真实网络或仓库写入。
