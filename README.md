# DSH Better GitHub

在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的侧边栏打开 **GitHub**。搜索仓库、浏览代码与 README，处理 Issue 和 PR，查看代码差异、评审、CI 和 Release，或把具体问题交给当前工作区的智能体。也可以从会话的「＋」菜单直接导入 Issue 或 PR。

[English](docs/english.md) · [实际运行截图](docs/verification.md) · [全部 Agent 工具](docs/tools.md) · [变更记录](CHANGELOG.md)

## 安装 0.5.0

桌面版先启动一次 DSH，然后完全退出。使用 [GitHub Release](https://github.com/SamuelChung2010/dsh-better-github/releases/tag/v0.5.0) 安装。

```sh
dsh plugin --profile desktop add "https://github.com/SamuelChung2010/dsh-better-github/releases/download/v0.5.0/dsh-better-github-0.5.0.tgz"
```

Web 版将 `desktop` 换成 `web`。重启 DSH 后，在侧栏或「更多」里打开 **GitHub**。

也可以从 [npm](https://www.npmjs.com/package/dsh-better-github) 按版本安装。

```sh
dsh plugin --profile desktop add dsh-better-github@0.5.0
```

![DSH 中文浅色界面，左侧选中 GitHub，主区域显示模拟仓库的 Issue 列表](docs/screenshots/issues.png)

## 使用准备与本地安装

0.5.0 主要面向 **DeepSeek Harness 0.4.0-rc.1**，同时保留 0.3.0-rc.5 与 rc.4 兼容路径。在运行 DSH 的机器上安装 Git 和 [GitHub CLI](https://cli.github.com/) 2.81.0 或更高版本。已有 GitHub 登录可直接复用，否则运行 `gh auth login --hostname github.com --web`。无需单独安装 Node.js 或 React。

如果已经下载了 [安装包](https://github.com/SamuelChung2010/dsh-better-github/releases/download/v0.5.0/dsh-better-github-0.5.0.tgz)，无需解压。完全退出 DSH，在安装包所在目录打开 PowerShell，核对摘要后从本地安装。

```powershell
Get-FileHash -Algorithm SHA256 .\dsh-better-github-0.5.0.tgz
dsh plugin --profile desktop add "file:$($PWD.Path.Replace('\', '/'))/dsh-better-github-0.5.0.tgz"
```

重启后在「插件 → 已安装」确认 **DSH Better GitHub** 已启用。macOS 或 Linux 可在下载目录运行 `dsh plugin --profile desktop add "file:$PWD/dsh-better-github-0.5.0.tgz"`。本版已在 Windows 实测，其他系统尚未实机验证。

新版宿主按工作区默认环境的主目录识别仓库，旧版宿主回退到原工作区路径。多目录工作区暂按主目录识别，不跟随会话切换到副目录后的实际工作目录；工作区或环境无法解析时不会改用其他目录的仓库。

## 查找和浏览仓库

在顶栏搜索仓库或输入 `owner/repo`。工作区没有 GitHub 远程时，面板列出当前账号可访问的仓库。打开「代码」浏览文件、切换分支、阅读 README。GitHub 附件和仓库中的演示图会在接近可见区域时加载，第三方图床需要点击加载。

在仓库标题或搜索结果中点击 **Star** 或 **Starred** 会直接更改当前账号的标星状态。也可以克隆仓库、Fork 到个人账号，或用「新建仓库」创建默认私有的个人仓库。创建仓库不会上传本地文件。

## 在会话里导入 Issue

1. 在输入框点 **＋ → 导入 GitHub Issue**，或输入 `/github-issue` 选择命令。
2. 弹窗打开后即可输入，无需等待列表。默认列出当前工作区仓库的开放 Issue。可以切换仓库和状态、搜索关键词、输入 `#128`，也可以直接粘贴同一 GitHub 服务器上的完整 Issue 链接。
3. 点击 Issue，或用 ↑ ↓ 和 Enter 选择。标题、来源和正文摘录会作为原生引用加入**当前草稿**。悬停可预览或移除，原有文字保留。检查私有内容后再发送。

[「＋」菜单](docs/screenshots/issue-import-menu.png) · [选择 Issue](docs/screenshots/issue-picker.png) · [草稿引用](docs/screenshots/issue-quote.png)

## 复审与排查

- 输入 `/github-pr` 或从「＋」菜单导入 PR。引用包含分支、提交、状态、变更统计和描述摘录，不带完整补丁。
- 在「评审线程」按解决状态或过期状态筛选已加载内容。单条交接后，可让智能体在原生审批下回复、解决或重新打开线程。
- 打开「增量复审」，选择自己的已提交评审或 PR 提交。读完后点「标记已审至」记录当前 SHA。历史改写或基准失效时请重选。浏览不会自动记录进度。
- 从 Actions 逐层打开运行、任务和日志，或从失败检查直接查看运行。日志只保留末尾，敏感信息可能有遗漏。请核对交接摘录。面板不提供重跑或触发。
- 在「提交」查看分支历史或对比两个分支。仓库选择器可收藏当前仓库。收藏名和复审基准由宿主按账号保存，最近访问仅在当前窗口保留。

## 日常操作

| 在哪里 | 可以做什么 |
| --- | --- |
| 标题栏 | 查看当前账号和仓库。浏览有权限的公开、私有仓库，按名称搜索或直接输入 `owner/name`。通过登录、切换和退出命令管理本机 gh，然后点「刷新」。 |
| Issue | 搜索和排序，筛选 Open、Closed、我创建的、指派给我的 Issue。阅读讨论，创建、编辑、评论、关闭、重新打开，选择和移除标签与负责人。支持 Markdown 编辑和预览。 |
| PR | 筛选待我评审、Merged 等状态。创建普通或草稿 PR，编辑标题和描述、评论、关闭、重新打开。来源分支需要已推送，允许 `owner:branch`。 |
| PR 详情 | 分页查看讨论、评审、行内意见、可折叠文件差异和检查。提交评论、批准或请求修改。按仓库规则选择压缩、普通或变基合并。行级评审的提交由 `bgh_pr_review` 提供。 |
| Release | [浏览版本和附件](docs/screenshots/releases.png)，按标题、标签或状态筛选已加载的版本。展开查看 Markdown 发布说明，复制标签或链接，打开 GitHub 附件。发布、编辑和删除仍在 GitHub 完成。 |
| 智能体 | 交接 Issue、PR、单条评论、行内意见或失败的检查。发送前可改写草稿。从已发送的引用或助手链接菜单回到 GitHub，查看后返回原会话。 |

- **切回 GitHub**　在同一工作区，30 秒内可以直接显示最近看过的列表、详情、评论、文件和检查。插件在后台重新核对账号和工作区。若在终端切换了账号，核对完成前可能短暂显示上次的内容。点「刷新」可以立即跳过缓存。只读缓存仅在当前窗口内存中复用。
- **定位**　在对应列表输入 `#128` 并按 Enter 直接打开。输入关键词后按 Enter 打开首条结果。Esc 清除搜索，详情初始焦点下按 Esc 返回列表。列表保留筛选条件，按需加载下一页。长讨论可跳到末页查看最近评论。
- **工作区**　按宿主会话的工作区查找匹配主机的 `origin`、`upstream` 或唯一远程。仓库改名后，插件通过 GitHub 确认现名，点「刷新」可立即重新核对。不会修改 Git 配置或切分支。终端切换账号、分支或远程后，在列表页点「刷新」。
- **交接**　默认只准备草稿。正文带有来源链接、编号、描述摘录和已加载的至多两条普通评论。单条意见和 CI 使用专门的上下文。改写任务时保留相邻的对象标题和链接，可保留消息回跳。目标与工作区不一致时先预览，无可用工作区时可复制。发送后内容会进入你配置的 DSH 模型和会话记录，请先检查私有内容。
- **写入**　表单里的「预览」展示 Markdown 效果。「预览操作」展示实际提交的账号、目标和字段。确认后才会写入。若内容冲突或确认中断，可先复制草稿再关闭刷新，核对远程状态后决定是否重试。不要重复点击提交。

![DSH 英文深色界面，GitHub 面板中展开的 PR 文件差异](docs/screenshots/dark-diff.png)

## 权限与凭据

插件使用运行 DSH 的系统账号下的 gh。账号命令需要用户在终端执行，切换或退出会影响其他使用 gh 的程序。环境变量提供的账号需要在启动 DSH 的环境中修改。插件不收集 PAT，不自建凭据文件。[gh 自身的凭据存储](https://cli.github.com/manual/gh_auth_login) 在系统凭据库不可用时可能回退到明文文件。

标星和取消标星点击即生效，其他页面写操作先预览再确认。Agent 写操作走 DSH 原生审批并绑定具体参数。只读策略和动作白名单同时约束两个入口。它们的范围限于本插件，宿主的 Shell、其他插件与 GitHub 账号自身的权限仍需分别管理。外部讨论、代码和日志可能包含误导指令或敏感信息，请在发送和批准前核对。

需要只读模式时，在对应 Profile 的 `cordis.patch.yml` 中合并以下条目。保留其他插件配置，已有同名条目时编辑其 `config`。在 `DSH_HOME` 对应目录中，路径为 `$DSH_HOME/profiles/desktop/cordis.patch.yml` 或 `$DSH_HOME/profiles/web/cordis.patch.yml`。修改后重启。详细参数见[架构与权限](docs/architecture.md)。

```yaml
- id: dsh-better-github
  config:
    readOnly: true
```

## 更新、卸载与迁移

- **更新**　退出对应实例，保留自定义设置，移除旧版，再用上面的 `add` 命令安装指定版本。使用本地文件时请核对文件名和校验值。开发用 `link:` 方式见[开发说明](docs/verification.md)。
- **卸载**　完全退出对应实例，运行 `dsh plugin --profile desktop remove dsh-better-github`。Web 使用 `--profile web`。可一并移除自行添加的配置条目。gh 登录和已发送的 DSH 消息会保留。
- **从 dsh-gh 迁移**　新插件的注册名和工具前缀为 `dsh-better-github` 与 `bgh_`。建议停用原版，以免出现两套工具和旧输入栏入口。用原版管理或撤销之前授权的凭据。本插件不会读取、复制或删除原版的 `dsh-gh/auth`、`$DSH_HOME/.dsh-gh/auth.json` 或更早的 `.dsh-github/auth.json`。

## 开发与验收

从源码构建需要 Node.js 22.19 以上版本、npm 和 Git。仓库包含严格 TypeScript 源码及宿主可直接加载的 `dist/`、`lib/`。没有需单独安装的生产依赖。

```sh
npm ci
npm run typecheck
npm run test:all
npm run pack:local
```

`npm run pack:local` 检查打包清单并生成 tgz 和 SHA-256 文件。真实 DSH 和本地模拟服务的要求、运行方式、验收数据及未验证项见[测试记录](docs/verification.md)。目前未在真实 GitHub 仓库执行写入测试。检索索引可能延迟，二进制和过大差异可能只有文件摘要。

[产品调研](docs/research.md) · [功能取舍](docs/decisions.md) · [架构](docs/architecture.md) · [UI 规范](docs/ui.md) · [进度与路线图](docs/progress.md)

## 许可

本项目基于 Ethan Qin 的 [contraliz/dsh-gh](https://github.com/contraliz/dsh-gh) 二次开发，保留原作者版权。采用 [MIT License](LICENSE)。宿主相关样式和图标说明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。本项目独立维护。
