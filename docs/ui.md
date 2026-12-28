# GitHub 面板的宿主界面规范

## 仓库首页

新打开的仓库默认进入「代码」。先显示分支和最近提交，再显示文件列表与 README。分支菜单首次列出 25 个分支，滚动或用键盘移到接近底部时追加下一页，当前分支保持选中。目录名和路径导航都可点击。Markdown 支持预览和源码切换。Issue、PR 会话引用仍直达详情。仓库、提交、文件保留 GitHub 链接，供完整浏览和编辑。

README 和 Markdown 文件中的仓库图片、GitHub 附件和常用 GitHub 图片接近可见区域时加载，GIF 保留动画。点击图片可放大，Esc 关闭。第三方 HTTPS 图片先展示域名和替代文字，点击「加载外部图片」后才会连接该站点。图片附带的 HTTPS 链接可通过右侧箭头打开。源码模式只显示原文。

## 仓库操作（0.5.0）

顶部仓库搜索与当前 Issue/PR 搜索独立。Enter 立即查询，Esc 或「返回当前仓库」恢复原列表。新建仓库默认为私有，支持描述、README 和公开可见性预览。

主面板和仓库列表均直接展示 Star / Starred 和数量，点击会同步 GitHub。列表补充语言、Fork 数与最近推送时间。克隆和 Fork 位于「…」菜单。搜索默认为全部仓库，未输入时列出个人和组织中可访问的仓库。选择「我拥有的」仅看当前账号名下的仓库，选择「公开仓库」需输入名称或 owner/repo。导入弹窗不显示写操作。

克隆前用宿主目录选择器或手动填写已有绝对路径，预览完整目标后再确认。Web 端目录位于运行 DSH 的机器。克隆成功后可复制路径或打开为工作区。Fork 提交后可查看目标仓库，GitHub 可能仍在创建。

## 0.4.0 交互

输入菜单提供 Issue 和 PR 两条同级命令，共用会话浮层和猫咪加载动画。PR 详情保留原有行内评论，通过独立标签显示线程和增量复审。线程筛选显示当前命中数及加载范围。Actions 和提交记录沿用列表、筛选行与返回控件，失败日志按需展开，长文本在局部滚动。浅深主题和窄窗口实测见[验收](verification.md)。

## 0.3 依据

实机基准为 DeepSeek Harness Desktop 0.3.0-rc.4 的打包源码和它提供的 Web 界面。安装构建标识为 `63fc956a03bd0f5959dc06614651ee8016a6b53e`。公开源码参照 [9e7a095](https://github.com/deepseek-ai/deepseek-harness/tree/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b)，版本有差异时以安装包与实测为准。首次设计前在隔离 Profile 检视了插件管理、自动化任务、设置、代码评审及启用变更请求与工作树后的入口。

| 参考 | 在插件中的采用方式 |
| --- | --- |
| [自动化任务](https://github.com/deepseek-ai/deepseek-harness/tree/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/client/ui-schedule/src/client) | 主列宽度、顶栏、筛选行、搜索框、行高、空状态与进入会话的方式 |
| [插件管理](https://github.com/deepseek-ai/deepseek-harness/tree/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/client/ui-plugin-manager/src/client) 和 [设置](https://github.com/deepseek-ai/deepseek-harness/tree/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/client/ui-settings) | 详情返回、列表操作、元信息层次与短对话框 |
| [Forge 评审](https://github.com/deepseek-ai/deepseek-harness/tree/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/experimental/client-ui-forge) 和 [工作树](https://github.com/deepseek-ai/deepseek-harness/tree/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/experimental/worktree) | 借用分支、评审与检查的组织方式。跨项目评审、工作树创建清理仍由宿主负责 |
| [侧栏入口](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/extensions/creation-recommendations/references/sidebar-entry.md) 和 [主面板](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/extensions/creation-recommendations/references/main-page.md) | `sidebar.panellist` 与 `main` 使用相同 id/key。入口排序 30。选中、折叠、固定、切换和卸载遵循宿主布局 |
| [圆角](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/docs/ui-radius.zh.md)、[Web 样式](https://github.com/deepseek-ai/deepseek-harness/blob/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/docs/web-styling.zh.md) 与 [原生组件](https://github.com/deepseek-ai/deepseek-harness/tree/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/client/ui-primitives) | 使用宿主字号体系、语义色、原生控件、图标和滚动容器。样式仅作用于 `.bgh-*` 区域和自己的模态框 |

## 视觉基线

对照[原生自动化任务](screenshots/native-automations.png)和[Issue 列表](screenshots/issues.png)。1360 × 860 CSS 像素、默认侧栏、设备像素比 1 时，两个标题的左上角均为 (335.5, 30)，高度均为 28。`browse` 场景对位置设 2 px 容差，逐项比较字号、字重和行高。

| 区域 | 采用值 |
| --- | --- |
| 页面 | 宿主字体，正文 14/22。内容宽不超过 960 px，两侧 `clamp(24px, 4vw, 48px)`，上方 28 px，底部留 48 px。macOS 预留宿主窗口框架空间 |
| 标题栏 | 标题 20/28、500。主按钮 32 px 高，13/20，左右各 12 px。下方 24 px 留白 |
| 筛选和搜索 | 筛选按钮高 28 px、文字 14/22。搜索高 36 px、0.5 px 三级描边、14 px 搜索图标。焦点由外框反馈 |
| 列表 | 整行原生按钮，8 px 内边距，12 px 间隔。标题 14/23、500，元信息 13/21。图标 16 px，标签使用中性 Tag |
| 颜色与圆角 | 背景 `--dsw-alias-bg-base`，文字 `--dsw-alias-label-*`，分隔 `--dsw-alias-border-l3`。筛选、搜索与行使用宿主 sm、md、lg 级别的圆角。状态色只用于图标、检查和增删行 |
| 窄窗口 | 根据面板可用宽度响应。740 px 以下收起账号和刷新按钮的文字以及列表标签。540 px 以下允许长标题换行，隐藏行尾时间，页边距缩至 20 px。表单允许自然换行，差异在代码区内部横向滚动 |

浅色、深色和系统主题共用相同的样式，颜色从 `--dsw-*` 解析。避免全局选择器、宿主私有类名和 DOM 定位。原生 Button、Input、Menu、Modal、Checkbox、Tooltip、SegmentedControl、Toast、MarkdownText 和 ReferenceChip 管理控件布局、悬停反馈和过渡。Issue 图标来源及许可见[署名](../THIRD_PARTY_NOTICES.md)。

## 交互验收

- 「已安装插件」把图标作为独立的 `<img>` 加载，无法继承页面的 `currentColor`。SVG 内用 `prefers-color-scheme` 匹配宿主标准主题，采用 `--dsw-alias-label-primary` 对应的浅色主题 `#0f1115` 和深色主题 `#f9fafb`。图标保持透明背景，侧栏、菜单与加载动画仍按蒙版着色。
- 侧栏和「＋」菜单共用 `icon.svg`，以宿主传入的尺寸和文字颜色显示。导入项归入宿主「指令」组。`label` 与 `description` 分别提供本地化标题和右侧简介「在草稿中引用 Issue」。未选择时不增加任何按钮、占位或卡片。选中后使用 DSH 的 `QuotePreview`，删除、预览、焦点和草稿编辑由宿主管理。
- 中文界面沿用 GitHub 的 Issue、PR、Release 与 Open、Closed、Merged、Draft 等状态名称。动作使用中文动词。Release 与 Issue/PR 共用标签行和列表，点击版本行展开发布说明与附件。
- 同工作区切回 GitHub 时直接恢复有效的页面缓存。后台核对期间不弹遮罩。手动刷新始终重新读取，缓存未命中时显示原加载状态。
- [主页面](screenshots/main-loading.png)、列表首屏和详情等待时使用 32 px 猫图标。窗口高度至少 560 px 时在面板居中，更矮时随内容排列。[导入框](screenshots/issue-loading.png)和翻页使用 22 px 图标，文字放在右侧。160 ms 后淡入，探头动作每 1.8 秒循环，只改变透明度和位置，不阻塞实际内容。跟随系统减少动态效果设置。导入框在识别工作区时即可输入，结果到达时保持搜索框位置和焦点。
- [选择 Issue](screenshots/issue-picker.png)复用原生 Modal、搜索、仓库列表和状态菜单。搜索时结果区保持高度，限制在 326 px 与 46vh 的较小值。方向键跳过已添加项，首行按 ↑ 返回搜索框。
- 从侧栏进入 GitHub，标题旁直接切换仓库。账号管理按需打开。未连接时显示终端命令和刷新，不增加登录表单或输入栏按钮。
- 搜索支持键盘确认、中文输入法合成和 Esc 清空。详情首次聚焦内容，Esc 返回时恢复发起操作的行或搜索框。原生菜单、模态框负责焦点与退出。
- 长描述不得挡住 PR 的主要标签。详情有返回与刷新，讨论、评审、行内评论、变更、检查各自按需加载。未展开的文件不绘制代码行。
- 默认过滤没有开放项时提供「查看全部」。无结果、无权限、未登录、网络失败、部分结果和提交结果未知分别说明。错误不展示 CLI 原始诊断。
- Markdown 预览和远程操作确认分开。预览期间冻结输入。二次确认显示原始内容，明确空值和目标，短暂防连击，焦点停在摘要。取消尚未保存的内容前再次确认。
- 已发送的交接在用户消息中显示单个引用。打开链接不会自动发送会话或执行远程操作。链接菜单和正文保持原生样式。

实际截图、DPR 和测试平台见[验收记录](verification.md)。升级宿主时先核对公开插槽、原语和 token，重跑视觉测试后再调整尺寸。
