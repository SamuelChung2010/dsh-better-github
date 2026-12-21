# GitHub 协作工作流调研

2026-12-21 查阅各产品官方文档并对照原版源码。下文记录设计依据与待验证的建议，不代表已交付功能或用户访谈结果。

## 原版已有的基础

[dsh-gh 1ec5132](https://github.com/contraliz/dsh-gh/tree/1ec513298cc9ad2e80fc637ea0db226105413e46) 的 `src/tools/index.ts` 组装了 20 个工具。`src/tools/pulls.ts` 已能按需读取 PR 各部分、提交行级评审、操作 Issue。`lib/client.js` 的主要入口仍是输入栏左侧和登录浮层。最值得补齐的环节是让用户在 DSH 找到开发对象、核对内容和操作目标，然后决定自己处理或交给 Agent。

## 哪些交互值得借鉴

| 场景与官方来源 | 已有产品的做法 | 对 DSH 的建议与边界 |
| --- | --- | --- |
| [GitHub Desktop 切换仓库](https://docs.github.com/en/desktop/overview/creating-your-first-repository-using-github-desktop) | 顶栏显示当前仓库，点击即可切换。 | 用同一控件显示和选择仓库。切换远程浏览目标不应改变本地工作区，写入前再显示完整仓库名。 |
| [VS Code GitHub Pull Requests and Issues](https://code.visualstudio.com/docs/sourcecontrol/github) | 可按搜索条件列出 PR，开始处理 Issue 时可选建分支，创建 PR 时核对目标仓库和分支。 | 保留筛选、详情与返回位置。打开 Issue 只读，不擅自切分支或要求先克隆。 |
| [GitHub Copilot 任务交接](https://docs.github.com/en/copilot/how-tos/copilot-on-github/use-copilot-agents/kick-off-a-task) | 指派时读取 Issue 标题、说明及当时的评论，允许补充目标与约束。指派路径会创建 PR。 | 将对象链接、仓库、编号和有限摘要填入可编辑的会话草稿。允许补充验收要求，后续讨论按需重新读取。开始会话与远程写入分开确认。 |
| [Codex 评审](https://learn.chatgpt.com/docs/code-review?surface=app) 与 [工作树](https://learn.chatgpt.com/docs/environments/git-worktrees) | PR 概览包含讨论和检查，变更页按文件查看差异。并行任务可使用独立工作树。 | 先加载概览，打开变更时再取差异。工作树的创建、切换和清理由宿主统一管理。 |
| [Cursor 代码评审](https://cursor.com/guides/ai-code-review) | 可从评审发现返回编辑器或带着问题启动修复任务。 | 交接单条意见时保留文件、行号和提交版本。只传必要内容，用户审阅修复后再决定是否推送。 |
| [Linear 的 GitHub 关联](https://linear.app/docs/github) | 可通过分支名或 PR 文本关联工作，多种关键词分别控制关联和状态变化。 | 会话关联使用主机、仓库、类型、编号，避免仅按 `#123` 跨库误配。默认关联不触发关单、指派或双向同步。 |
| [Claude Code GitHub Actions](https://code.claude.com/docs/en/github-actions) 与 [云端会话](https://code.claude.com/docs/en/claude-code-on-the-web) | 仓库工作流可响应评论中的提及，自动回复也可能触发部署等下游操作。 | 评论属于远程写入。展示目标与正文，禁止因阅读外部讨论自动回复、执行或重跑工作流。 |

## 影响验收的接口细节

- **身份**　[`gh auth login`](https://cli.github.com/manual/gh_auth_login) 优先调用系统凭据库，但不可用时可能回退到明文文件。复用 CLI 应避免二次拷贝令牌，不能承诺本机凭据一定加密。
- **外部内容**　[Copilot 安全说明](https://docs.github.com/en/copilot/concepts/security-governance-and-network-settings/risks-and-mitigations) 指出评论与隐藏文本可携带提示注入。交接材料应标记来源，剔除不可见指令，限制篇幅。用户意图与审批须独立于这些材料。
- **Issue**　[Issues REST API](https://docs.github.com/en/rest/issues/issues) 的列表可能包含 PR。分页测试要覆盖整页为 PR 的情况。标签和负责人可能因权限不足被静默忽略，需核对响应并反馈部分成功。更新时省略未改字段，明确清空才传空数组。
- **检查**　[`gh pr checks`](https://cli.github.com/manual/gh_pr_checks) 的退出码 8 表示仍在运行。区分等待、失败、取消、跳过、通过、无检查和无法读取，避免把未知误报为通过。
- **评审与合并**　[评审接口](https://docs.github.com/en/rest/pulls/reviews#create-a-review-for-a-pull-request) 可带 `commit_id` 指明评审版本。[直接合并接口](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request) 可携带用户看到的头提交 `sha`。若版本变化返回 409，应刷新再确认，避免自动改用最新版本重试。

## 实现后的协议复核

- [gh 2.81 的身份 JSON](https://github.com/cli/cli/blob/v2.81.0/pkg/cmd/auth/status/status.go) 支持按主机取得登录记录。[2.106.1 身份实现](https://github.com/cli/cli/blob/v2.106.1/pkg/cmd/auth/status/status.go) 配合 [go-gh 主机发现](https://github.com/cli/go-gh/blob/v2.17.1/pkg/auth/auth.go) 表明，仅设置 `GH_HOST` 也会把主机加入候选列表。无环境凭据时，插件在探测身份时仅传 `--hostname`。回环测试用空配置核实未登录输出。
- [检查导出](https://github.com/cli/cli/blob/v2.106.1/pkg/cmd/pr/checks/checks.go#L171-L178) 与 [PR 状态汇总](https://github.com/cli/cli/blob/v2.106.1/api/export_pr.go#L127-L155) 的数据结构有差异。测试分别模拟 JSON 命令的 bucket 和 CheckRun / StatusContext，并覆盖旧版非零退出码。
- 对照 [GraphQL 搜索限制](https://docs.github.com/en/graphql/reference/search) 和 [拉取请求文件上限](https://docs.github.com/en/rest/pulls/pulls#list-pull-requests-files) 为 1,000 和 3,000 条边界分别增加提示和停止条件。[GitHub 评审规则](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/reviewing-changes-in-pull-requests/approving-a-pull-request-with-required-reviews) 要求避免向作者提供批准自己变更的操作。
