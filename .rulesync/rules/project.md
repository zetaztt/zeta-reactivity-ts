---
root: true
targets: ["*"]
description: "库源码、运行环境与项目开发验证约定"
---

<!-- 由 Rulesync 生成。项目规则见 .rulesync/rules/project.md，公共规则来源见 rulesync.jsonc。 -->

# 仓库贡献指南

## 库源码与接口

- 库源码放在 `src/`，已确定并实现的公共 API 从 `src/index.ts` 导出。
- 运行时代码须同时适用于浏览器和 Node.js，保持独立于 DOM、Node.js 专有 API 和 UI 框架。

## 项目开发与验证

- 安装依赖和验证改动时，在仓库根目录按 `README.md` 的「本地开发」说明选择适用的现有命令。
- 修改 `src/` 后，交付前核对涉及的公开 API 和行为语义，同批更新受影响的文档。`README.md` 说明 API 用法。`docs/behavior.md` 按语义主题定义公开行为保证、适用条件和调用者约束，仅在消除歧义时使用示例。实现细节及必要的设计约束通过源码、类型声明和就近注释维护。
- 行为测试放在 `test/*.test.ts`，通过包名 `@zeta/reactivity` 导入公共 API。通过 `reactivityConfig.setWatchScheduler()` 切换到手动调度，并用 `flushWatches()` 验证 Watch 刷新轮次，单独验证自动微任务调度。
- 项目专属规则维护在 `.rulesync/rules/project.md`。公共规则由 Rulesync 从 `zetaztt/ai-rules` 拉取，选用条目见 `rulesync.jsonc`，版本见 `rulesync.lock`。
- 修改项目规则后运行 `npm run rules:generate`，采用上游更新时运行 `npm run rules:update`。将规则源文件、配置或锁文件的改动与生成的 `AGENTS.md` 一同提交。
