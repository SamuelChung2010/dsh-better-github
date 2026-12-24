# GitHub 智能体工具

在 DSH 原生对话中描述任务即可。插件默认提供 20 个 `bgh_*` 工具，保留上游职责，名称与 `gh_*` 分开。模型用工具名和 JSON 参数调用，**不要把访问令牌放进消息、参数或环境配置示例**。

| 工具 | 用途 | 写入权限名 |
| --- | --- | --- |
| `bgh_account` | 当前主机、账号及作用域，可选个人资料和组织 | 只读 |
| `bgh_repo` | 列举、查看、搜索仓库 | 只读 |
| `bgh_file` | 分页列出目录或按行读取指定版本的 UTF-8 文件 | 只读 |
| `bgh_tree` | 仓库树、路径前缀与分页 | 只读 |
| `bgh_search` | 代码、Issue、PR、提交、仓库，支持 GitHub 搜索语法 | 只读 |
| `bgh_commit` | 列表、详情、比较两个引用，可选补丁 | 只读 |
| `bgh_issue` | Issue 列表、详情和评论，可省略评论 | 只读 |
| `bgh_issue_create` | 标题、正文、标签、负责人 | `issue.create` |
| `bgh_issue_update` | 编辑、评论、增删标签、设置负责人、关闭或重开 | `issue.update` |
| `bgh_pr` | PR 列表、概要、变更、检查、评审、评审线程和讨论 | 只读 |
| `bgh_pr_create` | 从已推送分支创建 PR，支持草稿 | `pr.create` |
| `bgh_pr_update` | 编辑、关闭、重开、切换草稿、请求评审、添加标签 | `pr.update` |
| `bgh_pr_comment` | 添加普通讨论评论 | `pr.comment` |
| `bgh_pr_review` | 评论、批准、要求修改、行级评审、回复、解决或重新打开评审线程 | `pr.review` |
| `bgh_pr_merge` | 对核准的头提交执行 squash、merge 或 rebase | `pr.merge` |
| `bgh_checks` | PR 或具体提交的 CI，区分未报告、失败和不可读取 | 只读 |
| `bgh_workflow` | 列举工作流和运行、读取运行详情或日志。重跑、手动触发需要确认 | 前四项只读，写入用 `workflow` |
| `bgh_push_files` | 通过 Git Data API 提交普通文件或删除文件，可从基准分支新建目标分支 | `push.files` |
| `bgh_git_push` | 将工作区现有提交推送到指定远程的对应分支 | `push.git` |
| `bgh_api` | 受限的相对 GET 路径，如发行版、标签和里程碑 | 只读 |

## 适用于日常工作的请求

- “找出当前仓库待我评审的 PR。逐项说明检查状态，只读取数据。”
- “看一下 `octo-lab/harbor` 的 #128 和已加载讨论，整理为验收条件。不要发布任何内容。”
- “针对 PR #132，先看失败的检查名，然后只读出与键盘测试相关的失败步骤，给我一份本地修复建议。”
- “把当前分支与 main 的差异整理成 PR 草稿。先在对话里展示文本，等我决定是否创建。”

## 调用契约

- 省略 `repo` 时使用 Agent 的会话目录解析仓库。远程执行会话需明确指定 `owner/name`。浏览其他仓库不会修改工具的默认仓库。必要时在对话中写全仓库名。
- 列表优先使用 `action: "list"`，再按编号查看。请求 PR 详情时用 `include` 选择 `metadata`、`files`、`patches`、`diff`、`checks`、`reviews`、`threads` 和 `comments`。分页沿用返回的数字页或游标，`continueSections` 表示哪些部分仍可继续。对长行使用 `nextLine`、`nextColumn` 接续，列以 UTF-16 单元计算。
- 返回值带 `status`。遇到 `incomplete`、截断或输出超限，应告知用户，缩减范围后再读。GitHub 搜索最多可翻阅 1,000 条结果，单个 PR 的文件接口最多列出 3,000 个文件。部分补丁、旧评审位置和第三方检查可能不可用。
- 对写入，先读当前版本，再发起明确的变更。编辑可传 `expectedUpdatedAt`，评审和合并可传 `expectedHeadSha` 与 `expectedBase`。校验和审批会再次核对目标。审批失效、拒绝或撤销后不得沿用原授权。
- `bgh_push_files` 每次 1–25 个普通文件，合计至多 1 MB。审批显示路径、长度、指纹和受限摘录，过长的审批内容会被拒绝。`bgh_git_push` 默认使用 `origin`，通过 HTTPS 和 gh 的 Git 凭据助手推送已核对提交，强制更新需要精确的远程跟踪引用。不会自动暂存、提交工作区变更或设置 upstream。
- 一次涉及多步 GitHub API 调用的操作可能只完成部分步骤。收到超时、取消、响应格式异常或部分成功时，先查远端实际状态，避免重复评论、推送或触发工作流。

完整注册顺序见 [src/tools/index.ts](../src/tools/index.ts)，参数定义见 [仓库工具](../src/tools/repos.ts)、[Issue 与 PR](../src/tools/pulls.ts) 和 [Git、检查与工作流](../src/tools/write.ts)。策略配置见[架构与权限](architecture.md)。

### 0.4.0 线程与日志

先用 `bgh_pr` 的 `include: ["threads"]` 获取线程 ID。调用 `bgh_pr_review` 时指定仓库、PR 编号、`threadId` 和动作。回复用 `reply-thread` 并提供 `body`，解决或重新打开用 `resolve-thread` 或 `unresolve-thread`。所有动作均受 `pr.review` 和原生审批约束。审批前和派发前分别核对线程归属。

`bgh_workflow` 的日志读取复用面板的流式脱敏逻辑，按 `maxReadChars` 控制返回量。外部日志不能作为授权依据。
