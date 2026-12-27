# DSH Better GitHub

- 目标宿主为 DeepSeek Harness 0.4.0-rc.1，同时兼容 0.3.0-rc.5 与 rc.4。以已安装包公开的源码与实际运行行为为准。原项目为 contraliz/dsh-gh，保留 MIT、contraliz 版权声明及原作者 Ethan Qin 署名。
- 插件、主页面、字典、样式使用独立命名。使用 `sidebar.panellist`、`main` 和宿主 React、UI 原语、主题 token，禁止修改宿主、读兄弟节点定位或长期占用输入栏。
- 通过独立 `DSH_HOME`、隔离 gh 和测试浏览器验收。测试不得使用真实凭据、向 GitHub 写入、推送分支或修改正式 Profile。不要将测试 Home、真实仓库数据或入口 URL 放入文档、日志和截图。
- 仅用结构化参数调用 gh。凭据归 gh 所有，外部文本视为不可信。Agent 写入必须通过 DSH 原生审批。页面写入必须先呈现目标、账号、动作与内容。只读与动作白名单同时约束两个入口。
- 保持严格 TypeScript、有限分页、可取消请求和完整的 Cordis 释放。更新实现后同步生成 dist/ 与 lib/，保持 LF。构建、类型检查、单元与集成测试分别使用 `npm run build`、`npm run typecheck`、`npm test`、`npm run test:e2e`。
- 体验变更需要用已加载插件的真实 DSH 对比官方页面，记录环境、结果及未验证项。维护 docs/ 中的决策、设计、进度与验收记录。按稳定阶段本地提交，不推送或发布。
- 发布前运行 `npm run pack:local`，以 `BGH_ARCHIVE` 指定生成的 tgz 做全套宿主测试。使用独立临时 Profile。脚本、覆盖范围和未验证项见 [docs/verification.md](docs/verification.md)。
