---
root: true
targets: ["*"]
description: "库源码、运行环境与项目开发验证约定"
---

<!-- 由 Rulesync 生成。请编辑 .rulesync/rules/ 下的源文件，再运行 npm run rules:generate。 -->

# 仓库贡献指南

## 库源码与接口

- 库源码放在 `src/`，已确定并实现的公共 API 从 `src/index.ts` 导出。
- 运行时代码须同时适用于浏览器和 Node.js，保持独立于 DOM、Node.js 专有 API 和 UI 框架。

## 项目开发与验证

- 安装依赖和验证改动时，在仓库根目录按 `README.md` 的「本地开发」说明选择适用的现有命令。
- 修改 `src/` 后，交付前核对 `docs/public-api-revised.md`。本次变更涉及公开 API、行为契约或文档已记录的内部设计时，依据已确认的设计和实际代码，同批更新对应章节。
- 行为测试放在 `test/*.test.ts`，通过包名 `@zeta/reactivity` 导入公共 API。通过 `reactivityConfig.setWatchScheduler()` 切换到手动调度，并用 `flushWatches()` 验证 Watch 刷新轮次，单独验证自动微任务调度。
- 本仓库专属的 Agent 工作约定维护在 `.rulesync/rules/project.md`。公共规则文件收录可跨项目复用的约定。
- 修改 `.rulesync/rules/` 下的规则源文件后，运行 `npm run rules:generate`，将源文件和生成的根目录 `AGENTS.md` 一同提交。
