# 0.5.0 发布包验收

2026-12-28，Windows 11。主目标为 DeepSeek Harness Desktop 0.4.0-rc.1，保留 0.3.0-rc.5 和 rc.4 兼容路径。

通过 `npm run pack:local` 生成[安装包](../artifacts/dsh-better-github-0.5.0.tgz)和 [SHA-256](../artifacts/dsh-better-github-0.5.0.tgz.sha256)。归档 174,054 字节，共 89 个文件，逐一解包对照工作区输入，内容相同。与 0.5.0-preview.4 对比，只有包元数据、README、两份插件详情和两份语言文件变化。主机与客户端代码逐字节一致。

## 验收结果

宿主测试通过 `BGH_ARCHIVE` 安装正式归档，使用独立临时 Profile、模拟 gh 和测试浏览器。测试不使用真实账号，也不向 GitHub 写入。

| 检查 | 结果 |
| --- | --- |
| 构建、类型检查、打包 | 通过 |
| 单元测试、端到端测试 | 分别为 238 项、20 项，全部通过 |
| 官方工具兼容 | 0.4.0-rc.1 安装包及 0.3.0-rc.5、rc.4 官方模块均通过，覆盖 20 个工具和审批分派 |
| 真实 gh 回环 | 通过，使用临时空配置和本地响应 |
| Desktop Host | 0.4.0-rc.1 通过，启用 `BGH_DESKTOP_UI=1`，覆盖工作区解析、匿名拒绝、预览与确认、原生引用、主面板和卸载 |
| 0.4.0-rc.1 Web | 16 个场景分段通过，覆盖代码、历史、Actions、Release、浏览、写入、主题、状态、无远程、错误恢复、导入、会话、审批、性能、仓库操作和插件生命周期。写入均为模拟 |
| 0.3.0-rc.5 与 rc.4 Web | 各使用匹配的独立官方 CLI 和 Node 24.22.3 复测 sourceBrowser、actions、browse、importIssue |

首次测试中，浏览器报告 `ERR_NETWORK_IO_SUSPENDED`，0.4 的会话场景和 rc.5 的导入场景超时，均已复跑通过。性能场景原先只允许一次账号状态请求，现精确核对额外的一次当前仓库标星查询，同时继续禁止重复拉取 Issue、详情或评论。暂扣状态响应时，恢复首行耗时 80 毫秒，12 轮切换前后均为 2,226 个节点和 413 个事件监听器。

模拟克隆原先只创建空目录，会沿父目录发现无关的 Git 仓库，干扰后续生命周期测试。已让模拟克隆在打开前初始化独立仓库并设置测试远程，连续复跑仓库操作和生命周期。上述调整仅涉及测试脚本，归档保持不变。

## 本版重点

- [仓库搜索](screenshots/repository-search.png)、无远程工作区、标星、创建仓库、Fork、克隆，以及只读与预览确认路径。
- [代码与 README](screenshots/repository-code.png)、[分支续载](screenshots/branch-menu.png)、目录和文件预览。GIF 通过帧变化检查，无扩展名的 GitHub 附件自动加载，第三方图片仅在点击后加载。HTTPS 图片均由测试浏览器拦截并用本地素材响应。
- 未用生产账号测试插件写入、真实私有仓库、第三方图床、外部模型或远端 CI。未覆盖 macOS、Linux、完整桌面外壳和长期运行。

## 复验命令

```powershell
npm run pack:local
$env:BGH_ARCHIVE = 'artifacts/dsh-better-github-0.5.0.tgz'
$env:BGH_DESKTOP_UI = '1'
npm run typecheck
npm test
npm run test:e2e
npm run test:compat
npm run test:gh
npm run test:desktop
npm run test:visual
```

独立 CLI 的环境配置见[兼容性检查](../test/compat/README.md)。以下保留开发阶段的分项记录。

---

# 0.5.0 开发阶段 · GitHub 附件与分支菜单

Windows 11，DSH 0.4.0-rc.1，独立临时 Profile、Chromium 和模拟 gh。构建、类型检查、238 项单元测试及 20 项 E2E 均通过。通过 `BGH_ARCHIVE` 安装本地 0.5.0-preview.4 预览包，89 个文件均与预览版输入一致。Web 场景 `sourceBrowser`、`browse` 均通过，零模拟写入。与官方自动化任务页对照，标题位置、字号和行高一致。

- 预览 README 时，浏览器自动请求无扩展名的模拟 GitHub 附件并成功解码 GIF。仓库内 GIF 通过画面变化检查。第三方图床只在点击后请求。两类 HTTPS 请求均在测试浏览器内拦截，未发送 Referer 或 Authorization。
- [分支菜单](screenshots/branch-menu.png)不再有外置的「更多分支」。前 25 条中没有目标分支，滚动到末尾后菜单保持打开，第 26 条可见并能切换到对应文件树。
- 未连接真实图床或 GitHub 附件服务。未复测旧宿主和 Desktop Host。

# 0.5.0 开发阶段 · README 图片与动画

Windows 11，已安装 DSH 0.4.0-rc.1，独立临时 Profile、Chromium 和模拟 gh。构建、类型检查、237 项单元测试和 20 项 E2E 均通过。Web 实机 `sourceBrowser`、`browse` 均通过，两个场景均为零模拟写入。与官方自动化任务页对照，标题位置、字号、行高一致。

在[README 预览](screenshots/readme-media.png)中，四帧 GIF 解码成功，不同时刻的图片像素截图有变化，点击放大和 Esc 关闭通过。外部图片在点击前没有请求，点击后仅请求一次，未发送 Referer 或 Authorization。测试浏览器在本地拦截该请求并返回 SVG。切换源码、目录和分支通过。

未使用真实 GitHub 凭据、私有仓库或实际外部图床。未在旧宿主、Desktop Host 或发布包复测本轮变更。

# 0.5.0 开发阶段 · 只读代码页

Windows 11，已安装 DSH 0.4.0-rc.1，独立临时 Profile、Chromium 和模拟 gh。构建、类型检查、235 项单元测试和 20 项 E2E 均通过。Web 实机 sourceBrowser、browse、emptyWorkspace、repositoryActions 通过。新场景验证[目录与 README](screenshots/repository-code.png)、Markdown 与源码切换、[文件预览](screenshots/repository-file.png)、路径返回、[窄窗分支切换](screenshots/repository-code-compact.png)，模拟写入为零。与官方自动化任务页对照，标题位置、字号、行高一致。

未在真实 GitHub、旧宿主或完整发布包上验收。未验证 DSH 内置浏览器的实际链接接管行为。仓库链接沿用宿主的打开方式。

# 0.5.0 开发阶段 · 顶栏搜索、标星与新建仓库

2026-12-27，Windows 11、DSH 0.4.0-rc.1，独立 Profile、Chromium 和 Fake gh。构建、类型检查、19 项 E2E 通过。与 Web 验收并行时模拟 CLI 并发评论用例失败一次，单独完整重跑 232 项单元测试全部通过，失败原因尚未确定。

Web 的 browse、appearance、emptyWorkspace、repositoryActions 均通过。1360 × 860 下，[顶栏](screenshots/repository-header.png)与官方自动化任务页标题左上角均为 (335.5, 30)，字号 20 px、行高 28 px。验证英文深色、窄屏、[顶栏搜索](screenshots/repository-search.png)和 Esc 恢复。模拟[标星](screenshots/repository-stars.png)时 3 → 4，取消回到 3。[新建个人仓库](screenshots/repository-create.png)确认后打开仓库。共 4 次模拟写入，含 Fork。未使用真实凭据，未在 GitHub 写入。未验证组织创建、旧宿主及全量发布包回归。

# 早期预览 · 仓库操作与搜索

2026-12-27，Windows 11，已安装 DSH 0.4.0-rc.1。使用独立临时 Profile、测试浏览器和 Fake gh。构建、类型检查、231 项单元测试与 17 项 E2E 均通过。测试使用本地 Git 仓库完成实际检出，覆盖目录占用、链接、并发创建和失败保留文件。模拟 GitHub 覆盖权限、账号、票据重放、状态变化和个人 Fork 冲突。

实际 Web 宿主通过 browse、emptyWorkspace、repositoryActions。与官方自动化任务页对比标题位置和字体，仓库列表搜索、菜单、克隆预览与重名拦截通过。标星、取消标星和 Fork 共 3 次模拟写入。另复跑 repositoryActions，用模拟克隆结果验证了实际 DSH 工作区创建及打开。

![公开仓库搜索与操作菜单](screenshots/repository-menu.png)

未使用真实凭据或向 GitHub 写入。未验证真实网络克隆、大仓库、原生目录选择器实际选取、组织 Fork、旧版宿主或全套发布包回归。本轮未打包发布。

# 未发布：无远程工作区仓库列表

2026-12-27 在 Windows 11 的已安装 DeepSeek Harness Desktop `0.4.0-rc.1`（构建 `ffc697bec91f2534da31a64de8202ae0f2deae60`）上验收。使用独立临时 Profile、测试浏览器、模拟仓库和模拟 GitHub CLI，未使用真实凭据、未向 GitHub 写入、未修改正式 Profile。本轮为本地开发验收，未修改版本号、未生成发布包、未推送或发布。

![无远程工作区直接列出有权限访问的仓库](screenshots/empty-workspace.png)

![搜索仓库并选择](screenshots/empty-workspace-search.png)

## 本轮结果

| 检查 | 结果与覆盖 |
| --- | --- |
| 构建 | `npm run build`、`npm run typecheck` 通过，生成 `lib/client.js`（166,565 字节），`dist/` 无变化 |
| `npm test` | 226 项通过。新增 2 项客户端交互：空状态直接列出仓库并进入选中仓库；搜索、加载更多及刷新 |
| `npm run test:e2e` | 11 项通过 |
| `npm run test:compat` | 本机安装的 0.4.0-rc.1 ASAR 1 项通过 |
| `npm run test:gh` | 1 项通过 |
| `npm run test:desktop` | 本机 0.4.0-rc.1 真实 Desktop Host（`BGH_DESKTOP_UI=1`）通过：工作区识别、匿名拒绝、模拟写入、原生引用、主面板与卸载 |
| Web 实机 | 14 个场景均已通过：同轮 `history`、`actions`、`releases`、`browse`、`writes`、`appearance`、`states`、`emptyWorkspace`、`recovery`、`importIssue`、`session`、`approvals`、`performance` 通过；`lifecycle` 在同轮重装后的页面导航遇到一次 30 秒超时，单独复跑通过。模拟写入与 0.4.1 相同：`writes` 11 次、`recovery` 1 次、`approvals` 1 次，其余场景 0 次 |

## 行为与回归

- **空状态**：把测试工作区的 `origin` 临时改为非 GitHub 主机并点「刷新」。实际 DSH 主面板不打开弹窗，直接显示 3 个仓库、搜索框与说明；输入 `harbor` 后只剩 `octo-lab/harbor`，点击后进入该仓库 Issue 列表并显示 `#128`，标题栏仓库按钮更新为所选仓库。没有模拟写入。
- **共享组件**：空状态与「选择仓库」弹窗共用 `RepositoryList`。仓库名搜索、`owner/repo` 直接核对、每页 25 个的「加载更多」、延迟与 Enter 立即查询、无可用仓库与无搜索结果的区分均沿用现有 `repos` 只读路由；未增加主机接口、权限或后台轮询。
- **弹窗回归**：`browse` 的仓库切换、收藏和最近访问通过；`importIssue` 的 Issue 与 PR 仓库选择器通过。弹窗按 Enter 自动选择首个结果的既有行为未变。
- **刷新**：空状态刷新会重新读取仓库列表，与主面板刷新时重新核对账号和工作区一致。
- **性能**：同轮完整 Web 套件观察到暂扣 status 时首行 124 ms；12 轮切换前后 JS 堆 28.70→29.50 MiB，节点 2184→2184，监听器 260→260。

## 边界

- 本轮未用真实 GitHub 账户、私有仓库、组织仓库、真实远端 CI 或真实模型验证；列表数据来自隔离的 Fake gh。
- 未验证 macOS、Linux、多屏或长期运行；未启动单实例 Electron 外壳。
- 本轮保留 `package.json` 的 0.4.1 版本与既有发布归档，不更新用户安装说明。后续发布前需决定版本、重新打包并以最终 tgz 复验。

---

# 0.4.1 发布包验收

2026-12-27 在 Windows 11 上完成复验。主目标为已安装的 DeepSeek Harness Desktop `0.4.0-rc.1`，构建 `ffc697bec91f2534da31a64de8202ae0f2deae60`。同时用独立官方 npm CLI 复测 `0.3.0-rc.5`（构建 `2166715e06e8545311716ac63f070f8ee8edcb19`）与 `0.3.0-rc.4`（构建 `63fc956a03bd0f5959dc06614651ee8016a6b53e`）。Web 与 Desktop Host 使用同一份最终 [tgz](../artifacts/dsh-better-github-0.4.1.tgz) 与 [SHA-256](../artifacts/dsh-better-github-0.4.1.tgz.sha256)。归档共 77 个文件、150,500 字节；解包后逐文件与工作区打包输入比对，0 差异。UI 未改动。

```text
4158495dc86e610b6f3196b8410875b407b9066272bf74e6bf54dca8efe500cb  dsh-better-github-0.4.1.tgz
```

## 修复内容

DSH 0.4.0-rc.1 移除了宿主 `Workspace.path`。新增 [工作区解析](../src/workspace.ts) 并接入 [主文档](../src/index.ts) 与 [面板路由](../src/routes.ts)：

- 宿主提供 `environments.mainDirectory` 时优先读取 `defaultEnvironmentId` 对应默认环境的主目录；旧宿主在完全没有环境接口时才回退 `Workspace.path`。
- 工作区缺失、环境缺失、注册表不可用、`get()` 或 `mainDirectory()` 抛错、返回空目录时返回无目录，不抛给面板，也不使用可能过期的旧路径。
- 请求带 `workspaceId` 而解析失败时不再借用管理员配置的 `workspaceDir`，避免显示另一个目录的仓库；没有 `workspaceId` 的调用仍保留该后备。
- 多目录工作区暂用默认环境主目录，继续只传 `workspaceId`，不引入 `sessionId` 跟随，也不改变 Agent 的工作目录解析。

## 本轮结果

宿主使用独立临时 `DSH_HOME`、Profile、测试浏览器、模拟仓库和模拟 GitHub CLI。未使用真实凭据、未向 GitHub 写入、未修改正式 Profile。0.4.0-rc.1 的完整 Web 验收使用最终归档；旧版工具兼容检查使用独立官方 npm 模块，Web 复测使用独立官方 CLI 与 Node 24.22.3。

| 检查 | 结果与覆盖 |
| --- | --- |
| 构建 | `npm run build`、`npm run typecheck`、`npm run pack:local` 通过，生成 0.4.1 归档与 SHA-256 |
| `npm test` | 224 项通过。新增 4 项工作区解析纯函数测试和 6 项宿主路由回归：新环境 API、旧路径回退、多工作区切换、多目录主目录、缺失/异常解析、无 `workspaceDir` 自动识别 |
| `npm run test:e2e` | 11 项通过，覆盖独立进程的审批、拒绝、白名单、只读、Actions 与 Git 比较 |
| `npm run test:compat` | 本机 0.4.0-rc.1 安装 ASAR 1 项通过；独立官方 rc.5、rc.4 模块各 1 项通过。各校验 20 个工具、4 种未授权情况与批准后 1 次模拟写入 |
| `npm run test:gh` | 1 项通过：本机 gh、空身份环境、回环 GET、标准输入 JSON、401/403/301/302 |
| `npm run test:desktop` | 本机 0.4.0-rc.1 Desktop Host 通过：不使用 `workspaceDir`，通过真实 `workspace/initializeDefault` 取得 `workspaceId`，status 解析仓库 `octo-lab/harbor` 与分支 `feat/session-search`；匿名请求被拒；模拟预览与一次确认；Chromium 导入并移除原生引用、打开主面板查看已确认评论；移除 Profile 通过 |
| `npm run test:visual` | 本机 0.4.0-rc.1 Web 全部 13 个场景通过（最终归档）。模拟写入：writes 11、recovery 1、approvals 1，其余 0。性能观察：暂扣 status 时侧栏到首行 98 ms；12 轮切换前后 JS 堆 29.84→30.72 MiB，节点 2390→2390，监听器 290→290 |
| rc.5 复测 | 同一最终归档，经独立官方 CLI：`browse`、`actions`、`importIssue` 通过，均为 0 次模拟写入；官方 rc.5 模块工具兼容通过 |
| rc.4 复测 | 同一最终归档，经独立官方 CLI：`actions`、`browse`、`importIssue` 通过，均为 0 次模拟写入；官方 rc.4 模块工具兼容通过 |

## 实机交互

| 场景 | 核验 |
| --- | --- |
| 工作区自动识别 | 0.4.0-rc.1 的 Web 与 Desktop Host 都未配置 `workspaceDir`。主面板与 Issue/PR 导入框通过真实 `workspaceId` 显示 `octo-lab/harbor`；本地旧 `origin` 经 GitHub 元数据核对现名后正确载入；分支识别为 `feat/session-search`，PR 编辑器来源分支一致 |
| 面板与导入 | 主面板标题与原生自动化任务页标题几何一致（x 335.5、y 30、高 28、20 px/500/28 px）；Issue 与 PR 的原生引用、草稿保留、移除、重复拦截、同会话回跳与手动发送到本地模拟模型通过 |
| 写入与审批 | 页面写入先预览再确认；确认前写入次数为 0。真实 DSH 原生审批卡拒绝时 0 次写入，允许一次时恰好 1 次；回包丢失保留草稿且不重复提交 |
| 生命周期 | 0.4 双栏插件管理页中打开插件详情，图标在浅深主题下可见；插件级开关热停启、重启后两条导入命令各一次、卸载后入口与命令移除且路由 404、只读重装隐藏写按钮并拒绝预览 |
| 只读与边界 | 只读策略和动作白名单同时拦截页面与 Agent 入口；未登录、网络错误、账号切换、空列表、大列表、窄窗口、深色主题、分页、讨论末页与 Actions 日志裁剪均在场景中通过 |

## 兼容性与边界

- 工作区协议保持 `workspaceId`。环境接口存在时不会在失败后回退旧 `path`；多目录工作区只使用默认环境的主目录，不跟随会话在副目录中的实际工作目录，后续如需跟随再单独评估 `sessionId` 机制。
- 本轮 0.3.0-rc.5 与 rc.4 复测覆盖工具兼容及三个 Web 场景（`browse`、`importIssue`、`actions`）；未在本轮重跑这两个版本的完整 13 场景矩阵或 Desktop Host。上一版 0.4.0 的完整记录保留在下方。
- 兼容测试中的官方模块与 CLI 来自独立临时 `node_modules`；正式安装目录只读参与 ASAR 兼容检查。测试脚本对 0.4 插件管理双栏入口与后台状态请求进行了隔离时序适配，不改变产品行为。
- 没有启动单实例 Electron 外壳。未覆盖 macOS、Linux、真实 GitHub 账户、私有仓库、企业 SSO、真实远端 CI 日志、真实模型、物理多屏或长期运行。日志过滤不保证覆盖业务秘密，比较和线程摘录受[分页及输出预算](architecture.md)限制。

## 复现 0.4.1

在受信任的安装版 DSH、Chrome、Git、gh 和匹配的 Node 环境中运行。旧版独立 CLI 可通过 `BGH_DSH_BIN` 与 `BGH_DSH_CLI` 指定；具体隔离方式见[兼容说明](../test/compat/README.md)。

```powershell
npm ci
npm run build
npm run typecheck
npm test
npm run test:e2e
npm run test:compat
npm run test:gh
npm run pack:local
$env:BGH_ARCHIVE = 'artifacts/dsh-better-github-0.4.1.tgz'
$env:BGH_DESKTOP_UI = '1'
npm run test:desktop
npm run test:visual
```

---

# 0.4.0 发布包验收

2026-12-24 在 Windows 11 上使用本机 DeepSeek Harness 0.3.0-rc.5，构建 `2166715e06e8545311716ac63f070f8ee8edcb19`。Web 和 Desktop Host 使用同一份 [tgz](../artifacts/dsh-better-github-0.4.0.tgz) 与 [SHA-256](../artifacts/dsh-better-github-0.4.0.tgz.sha256)。74 个文件，149,399 字节。逐项比对归档与工作区输入，内容一致。发布前更新了安装说明，和开发验收包相比仅 README.md 不同。rc.4 使用开发验收包，rc.5 另用最终发布包复测。

```text
5e61905202007c8cfc07b01c0a25ff86d79a8f9e280c3b150d8c85301b5d5d32  dsh-better-github-0.4.0.tgz
```

## 本轮结果

宿主使用独立临时 Profile、测试浏览器、模拟仓库和本地模型。测试启动前验证 PATH 首位是 Fake gh。真实 gh 仅在空身份环境对本机回环服务运行。未使用真实凭据或向 GitHub 写入。

| 检查 | 结果与覆盖 |
| --- | --- |
| 构建 | `npm run build`、`npm run typecheck`、`npm run pack:local` 通过，含中英词典与样式 |
| `npm test` | 214 项通过。包括游标、原行号、过滤与单条交接、基准归属、浏览器回退、历史改写、存储释放和跨分块脱敏 |
| `npm run test:e2e` | 11 项通过。包括独立进程的线程审批、跨 PR 拒绝、白名单、SHA 比较、分支历史、Actions 日志过期与只读限制 |
| `npm run test:compat` | rc.5 安装包与 rc.4 官方 npm 模块各 1 项通过。各校验 20 个工具及 4 种未授权情况，批准后各模拟写入一次 |
| `npm run test:gh` | 1 项通过。包括本机 gh、空身份、GET、JSON 标准输入、401、403、301 和 302 纯文本日志回环 |
| `npm run test:desktop` | 实际 Desktop Host 拒绝匿名访问、读取工作区、通过宿主服务读写复审基准、读取 Actions、模拟预览与一次确认。Chromium 添加及移除原生引用，核对评论，卸载通过 |
| `npm run test:visual` | rc.5 Web 全部 13 个场景通过。写入均为模拟，writes 11 次、recovery 1 次、approvals 1 次，其他场景零次 |

## 实机交互

| 场景 | 核验 |
| --- | --- |
| history、actions | [分支比较](screenshots/v040-history.png)和提交记录。按需打开[工作流、运行、步骤和日志](screenshots/v040-actions.png)，展开前无日志请求，敏感值已替换，交接先预览 |
| browse | [官方自动化任务](screenshots/v040-native-automations.png)与[插件主页面](screenshots/v040-issues.png)在 1360 × 860 下标题左上角均为 (335.5, 30)，20 px、字重 500、行高 28 px。[收藏和最近访问](screenshots/v040-repositories.png)、[线程](screenshots/v040-threads.png)、[增量复审](screenshots/v040-incremental.png)、失败检查跳转、返回与交接均通过 |
| importIssue、session | [PR 原生引用与原有草稿](screenshots/v040-pr-import.png)、Issue 菜单及命令、移除和重复拦截、同会话回跳、手动发送到模拟模型 |
| appearance、releases | 英文深色、窄窗口、主题切换、Release 附件与分页。784 × 728、DPR 1.25 的[任务日志](screenshots/v040-compact-actions.png)及[评审线程](screenshots/v040-compact-threads.png)无容器横向溢出 |
| states、recovery、writes、approvals | 未登录、网络错误、账号变化、大列表、末页、回包丢失、二次确认、真实 DSH 原生审批卡拒绝和允许 |
| performance | 暂扣 status 响应后，从侧栏点击至首行，开发验收包单次 76 ms，最终发布包单次 151 ms，未重新读取内容。12 轮切换前后整个 DSH 页面回收后 JS 堆从 29.20 到 30.07 MiB，DOM 节点均为 2,320，监听器均为 283。仅作本机回归观察 |
| lifecycle | 猫咪图标浅色 182 个深色像素、深色 193 个浅色像素。热停启和重启后两条导入命令各出现一次，复审基准重启后读回。卸载后两条命令及侧栏入口移除，路由 404，只读重装拦截预览 |

## 兼容性与边界

比对 [rc.4 公开标签](https://github.com/DeepSeek-ai/DeepSeek-Harness/tree/dsh-v0.3.0-rc.4) 与本机 rc.5 ASAR 的共同 TypeScript、TSX 和 Cordis 配置文件，统一 LF 后按 Git blob 比较。base 2、storage-domain 5、ui-commands 11、ui-conversation 86、tools 14、ui-primitives 114，共 232 个共同文件一致。另按 npm 元数据的 SHA-512 校验 rc.4 工具运行模块并执行兼容测试。此检查独立于桌面 ASAR 构建校验。

另用独立的官方 npm `@deepseek-ai/dsh@0.3.0-rc.4`、Node 24.22.3 和开发验收包 完成 Web 的 `actions`、`browse`、`importIssue` 三个场景，涵盖四项 P0，均为零模拟写入。首次冷启动和初始化工作区分别超过原脚本的 45 秒和 12 秒上限。独立 CLI 使用更长的等待时间，禁用测试实例远程配置后通过。未运行 rc.4 Desktop Host 或该版本完整的 13 场景矩阵。

没有启动单实例 Electron 外壳。未覆盖 macOS、Linux、真实 GitHub 账户、企业 SSO、远端 CI 日志、真实模型、物理多屏或长期运行。日志过滤不保证覆盖业务秘密，比较和线程摘录受[分页及输出预算](architecture.md)限制。

## 复现 0.4.0

在受信任的安装版 DSH、Chrome、Git、gh 和匹配的 Node 环境中运行。具体隔离方式及兼容参数见[兼容说明](../test/compat/README.md)。

```powershell
npm ci
npm run build
npm run typecheck
npm test
npm run test:e2e
npm run pack:local
$env:BGH_ARCHIVE = 'artifacts/dsh-better-github-0.4.0.tgz'
$env:BGH_DESKTOP_UI = '1'
npm run test:compat
npm run test:gh
npm run test:desktop
npm run test:visual
```

---

# 0.3.0 安装包验收

[安装、更新和卸载](../README.md) · [本地安装包](../artifacts/dsh-better-github-0.3.0.tgz) · [SHA-256](../artifacts/dsh-better-github-0.3.0.tgz.sha256) · [UI 依据](ui.md) · [权限边界](architecture.md)

本轮在 Windows 11 上运行已安装的 DeepSeek Harness 0.3.0-rc.4，构建 `63fc956a03bd0f5959dc06614651ee8016a6b53e`，协议 5。使用独立 Profile、独立工作区和无头 Chrome。仓库、账号、讨论和检查均为本地测试数据，模型回复由本机固定脚本提供。全程没有向真实 GitHub 仓库写入，未操作正式 DSH Profile，也未修改官方安装目录。

## 实际运行界面

同一个隔离 Web 实例，1360 × 860 CSS 像素，设备像素比 1。两页标题左上角均为 (335.5, 30)，高度 28 px，字号 20 px，字重 500，行高 28 px。下表可点击查看原图。

| DSH 自动化任务 | 插件 Issue 列表 |
| --- | --- |
| [![官方自动化任务页面](screenshots/native-automations.png)](screenshots/native-automations.png) | [![GitHub 工作页](screenshots/issues.png)](screenshots/issues.png) |

| 流程 | 运行截图 |
| --- | --- |
| 安装与连接 | [已安装插件 · 浅色](screenshots/plugins.png) · [深色](screenshots/plugins-dark.png) · [未登录](screenshots/connect.png) · [账号管理](screenshots/account.png) · [切换仓库](screenshots/repositories.png) |
| Issue | [讨论](screenshots/issue.png) · [Markdown 预览](screenshots/compose.png) · [提交前核对](screenshots/confirm.png) · [Desktop Host 确认后的评论](screenshots/desktop-host.png) |
| PR | [创建草稿](screenshots/pull-editor.png) · [英文深色差异](screenshots/dark-diff.png) · [CI](screenshots/checks.png) · [合并风险提示](screenshots/merge.png) |
| Release | [发布说明与附件](screenshots/releases.png) · [英文窄屏深色界面](screenshots/releases-dark.png) |
| 主界面加载 | [侧栏打开 GitHub](screenshots/main-loading.png) · [切换至 PR](screenshots/pull-loading.png) · [进入详情](screenshots/detail-loading.png) |
| 在草稿中导入 Issue | [命令与简介](screenshots/issue-import-menu.png) · [识别工作区时输入](screenshots/issue-loading.png) · [选择 Issue](screenshots/issue-picker.png) · [保留已有文字](screenshots/issue-quote.png) · [英文深色选择器](screenshots/issue-picker-dark.png) · [空白草稿添加引用](screenshots/issue-quote-dark.png) |
| Agent | [失败检查交接](screenshots/handoff.png) · [会话中的引用](screenshots/session.png) · [助手链接菜单](screenshots/url-menu.png) · [原生审批](screenshots/agent-approval.png) |
| 窄窗口和异常 | [窄列表](screenshots/compact-issues.png) · [窄 PR](screenshots/compact-pull.png) · [空列表](screenshots/empty.png) · [网络错误](screenshots/network.png) · [写入响应丢失](screenshots/recovery.png) |

## 仓库改名回归

隔离工作区保留旧 `origin`。只有仓库元数据接口能识别旧路径，Issue 搜索只接受现名。Web 导入框和主面板均显示现名并载入 Issue。另用本机 gh 和回环服务器验证 GET 遇到 301 后读取目标响应的 `full_name`。未使用真实凭据或变更本机项目远程。

## 构建和自动化

验收日期为 2026-12-21 至 2026-12-22 UTC。本机使用 PowerShell 7.7、Node.js 24.19.0、npm 11.17.0、Git 2.54.0.windows.1、gh 2.106.1、Chrome 159.0.8154.112。桌面版自带的运行时为 Node.js 24.22.3 和 pnpm 11.28.5。

初次验收从提交 `020fb00` 独立导出源码、脚本、测试、锁文件及打包输入，起始目录没有 `node_modules/`、`dist/` 和 `lib/`。用本机 npm 缓存离线安装锁定依赖，通过前后端严格类型检查并重新构建。两份初版 tgz 的 SHA-256 逐字一致。原作者的 `LICENSE` 与上游 `1ec5132` 一致。

2026-12-22 UTC 加入 Issue 导入、命令简介、加载动效、主界面缓存、图标主题适配和 Release 页面后重新打包，版本保持 0.3.0。侧栏、命令菜单和插件管理页共用 `icon.svg`，前两者颜色跟随宿主。已在隔离 DSH 中查看浅色、深色和折叠侧栏，更新了 README 的两张截图。当前包共 133,985 字节，71 个文件均与工作区打包输入逐字节一致，侧栏内嵌图标与原 SVG 一致。

```text
1ebfc7553175f67176eca343331893e3d66b98510f55c6088c65b1a27cb481f8  dsh-better-github-0.3.0.tgz
```

Windows 的 POSIX 模式位断言已由安全行为检查替代。插件只通过 gh 查询身份，不自行存取令牌。[凭据测试](../test/unit/auth-store.test.mjs)在空目录验证没有新建文件、没有向宿主索取密钥，旧版两个路径的测试凭据均未被使用或改写。另有账号变更、并发取消和失效后的新探测测试。gh 自身的系统凭据库及其回退策略仍由用户管理。

| 测试 | 通过 | 实际覆盖 |
| --- | ---: | --- |
| `npm test` | 202/202 | 协议、权限、凭据隔离、超时与取消、分页、Git 本地传输、会话、键盘交互、错误恢复、跨页面缓存时限与容量、权限变化和销毁 |
| `npm run test:e2e` | 6/6 | 独立的 Fake gh 进程，面板和 Agent 贯通，包含写入计数、拒绝路径和只读模式 |
| `npm run test:compat` | 1/1 | 加载安装版的注册表、校验和调度，检查 20 个 Schema。4 种未获批准情况均无写入，允许一次执行一次 |
| `npm run test:gh` | 1/1 | 本机 gh、空账号环境、回环 HTTP 服务。核对 GET 参数、中文、POST 标准输入 JSON、401 和 403 |

上述 210 项均通过，无跳过或取消。以下宿主场景单独计数。

## 隔离宿主实测

Windows Desktop Host 使用 `desktop` Profile 的实际安装流程、临时 IPC 和会话。匿名请求被拒，解析工作区后可读取 Issue。评论预览阶段写入为零，确认后产生一条模拟评论。Chromium 在同一实例验证了「＋」菜单简介、添加和移除原生 Issue 引用，随后在详情页看到了已确认的评论。关闭主机、移除插件并检查 Profile 清单通过。为避免影响日常桌面实例，没有启动单实例 Electron 外壳或注册系统协议。

隔离 Web 和 Desktop Host 使用同一份最终安装包，分组运行[场景脚本](../test/visual/dsh.mjs)。截图时检查插件面板和弹窗中的可见按钮是否有无障碍名称。测试只对本地模拟数据计写入次数。

| 场景 | 核验内容 | 模拟写入 |
| --- | --- | ---: |
| `releases` | 中英文切换、键盘展开、Markdown、分页、筛选、附件链接和窄屏深色布局 | 0 |
| `browse` | 匿名请求在启动 gh 前被拒。与原生页比较标题，延迟模拟请求检查首次打开、切换 PR 和详情加载时的居中位置及动画，按键打开搜索结果、按 Esc 恢复焦点、切换私有仓库、排序、评审、行内评论、差异、检查和 CI 交接，返回后仍在原标签 | 0 |
| `writes` | Issue 创建、编辑、标签和负责人、评论、关闭及重开。草稿 PR 创建、编辑、评论及关闭。另一 PR 评审和压缩合并。双击预览或紧接着按 Enter 均不提交 | 11 |
| `appearance` | 英文深色 1220 × 840 和 784 × 728，设备像素比 1.25。切换系统主题后背景随宿主从 `rgb(21, 21, 23)` 变为 `rgb(255, 255, 255)`。640 × 668 下长文本预览与放弃编辑可用，容器无横向溢出 | 0 |
| `states` | 中文 1040 × 720，设备像素比 1.5。未登录、断网、无权限、空列表、换账号和大数据。列表从 25 项加载至 50 项，讨论跳到末页再回首批 20 条，加载 20 份文件摘要时只渲染一份补丁 | 0 |
| `recovery` | 外部切换账号可恢复。Markdown 阻止外部图像请求，代码块内原文保留。模拟确认回包丢失，保留可复制的草稿并锁住重提，刷新后仅一条新 Issue | 1 |
| `importIssue` | 中文「＋」菜单及右侧简介、加载期间可输入、减少动态效果、前后搜索框纵坐标一致、方向键、空闲零请求、拦截异主机、拒绝重复添加、移除及粘贴链接。手动发送后本地模型收到草稿和引用。英文深色 784 × 710，设备像素比 1.25，使用斜杠命令、切换私有空仓库、关键词和编号查找、删除后恢复空白 | 0 |
| `session` | 交接时零模型调用，主动发送后仅调用本机模型一次。用键盘打开用户消息中的 #128，通过助手链接菜单打开 PR #132，返回同一会话，不预取列表 | 0 |
| `approvals` | 本地模型通过真实 DSH 调用 `bgh_issue_create`。原生审批卡显示账号、仓库和内容。拒绝无写入，允许一次仅写入一次 | 1 |
| `performance` | 第二轮延迟返回账号状态，验证已有列表和讨论可用、没有内容请求和加载提示。再连续 12 轮打开面板、查看详情、返回列表和切回自动化任务，始终只有一个 GitHub 入口 | 0 |
| `lifecycle` | 已安装列表切换浅色和深色时实测图标像素。浅色下检测到 182 个深色像素，深色下检测到 193 个浅色像素。热停用和启用。重启后仅一个导入命令，移除后命令和侧栏入口消失且路由返回 404。重装后按 README 添加只读配置，写按钮消失，直接请求预览也被拒绝 | 0 |

11 个场景全部通过。面板内静置 1.25 秒和切出后静置 1.8 秒均未再启动 gh。切回面板时，测试暂扣实时状态响应，从发起侧栏点击到 Issue 首行可见，本地安装包单次测得 227 ms。打开已访问的详情并显示评论，全程只有一个 `status` 请求。该数字包括浏览器自动化开销，不代表首次加载或真实 GitHub 网络耗时。12 轮切换前后主动回收，整个 DSH 页面的 JS 堆使用量从 29.16 MiB 变为 29.99 MiB，DOM 节点均为 2,320，事件监听器均为 283。该结果仅用于识别反复挂载时的明显退化，无法推断长时间运行或插件独立的内存占用。

## 复现

进入项目根目录，在可信的本机 DSH 上运行。先准备 Node.js 22.19 以上版本、Git、Chrome 和 gh。Windows 的模拟 gh 使用 .NET Framework 的 `csc.exe` 编译本地启动器。安装版兼容测试使用匹配的官方 ASAR。详见[兼容性测试](../test/compat/README.md)。

```powershell
npm ci
npm run typecheck
npm run test:all
npm run test:compat
npm run test:gh
npm run pack:local
$env:BGH_ARCHIVE = 'artifacts/dsh-better-github-0.3.0.tgz'
$env:BGH_DESKTOP_UI = '1'
npm run test:desktop
npm run test:visual
```

- `test:all` 包含构建、单元和端到端测试。可用 `npm run test:visual -- browse recovery` 单独重跑场景。截图写在 `.dsh-test/screenshots/`，不要提交临时配置、入口令牌或失败截图。
- Web 测试在回环地址启动独立实例，先检查 PATH 首个 gh 的测试标记。使用临时 `DSH_HOME`、临时 gh 配置、本机模拟模型和独立浏览器上下文。未指定 `BGH_ARCHIVE` 时，Web 测试使用冻结的构建副本和 `link:`，Desktop Host 测试链接项目目录。Windows 默认从 `dsh.cmd` 解析宿主。独立 Web CLI 可用 `BGH_DSH_BIN` 指定可执行文件，Chromium 可用 `BGH_CHROMIUM` 指定。
- 实测中发现的缺陷包括未归组会话误取仓库、快速回车打开旧结果、终端换号后显示旧数据、预览双击误触提交的风险，以及「复制草稿」在 Chromium 中可见但无无障碍名称。已调整实现并增加回归检查。

## 验收边界

- **平台**　未验证 macOS、Linux、其他 DSH 版本、原生窗口外壳、物理多屏缩放和真实屏幕阅读器。输入法合成走事件测试。设备像素比由浏览器模拟。
- **GitHub**　未使用真实账号、私有仓库、企业 SSO、系统凭据库或远端工作流做联调。授权、分支保护和搜索索引可能影响结果。二进制或超大补丁可能只有摘要。已发送请求不能靠本地取消撤回。
- **Agent**　实测覆盖原生会话、消息和审批流程。模型由本地确定性回复替代，未衡量不同模型的任务完成质量、费用或延迟。插件只约束自身工具，其他扩展和 Shell 权限需分别管理。

下一步见[路线图](progress.md)和[产品取舍](decisions.md)。
