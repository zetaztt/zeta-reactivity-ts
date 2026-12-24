# @zeta/reactivity

面向浏览器和 Node.js 的细粒度响应式库，独立于 UI 框架。通过 `createSignal` 保存响应值，`createComputed` 按需派生值，`createScope` 管理 `createWatch` 及其资源。

每次读取已释放的 Computed 都会报告警告。可通过 `reactivityConfig.setReportError()` 指定报告函数。

## 本地开发

使用 Node.js 22.22.2 或更新的 22.x 版本和 npm，在仓库根目录运行 `npm ci` 安装锁定的开发依赖。

| 命令 | 用途 |
| --- | --- |
| `npm run build` | 由 tsdown 清理 `dist/`、检查整个源码项目并生成 `index.js`（ES2022 ESM）和 `index.d.ts` |
| `npm run typecheck` | 检查源码、测试及 ESLint、tsdown 和 Vitest 配置 |
| `npm run typecheck:src` | 单独检查库源码，无需构建产物，也不输出 JS 或声明 |
| `npm run typecheck:test` | 直接检查测试及其导入的源码，无需先构建，也不输出 JS 或声明 |
| `npm run lint` | 使用 ESLint 检查未使用的导入 |
| `npm run format` | 使用 dprint 格式化 TypeScript、JavaScript 和 JSON 文件，排除 `package-lock.json` |
| `npm run format:check` | 检查格式，发现偏差时以非零状态退出 |
| `npm run rules:generate` | 生成 `AGENTS.md` 和 Codex 技能 |
| `npm run rules:check` | 检查生成的规则和技能是否同步 |
| `npm run rules:update` | 更新公共规则和技能的锁定版本并重新生成 |
| `npm test` | 使用 Vitest 运行 `test/*.test.ts`，无需先构建 |
| `npm pack --dry-run` | 重新构建并检查 npm 包的文件清单 |

源码与测试共用根目录的 npm 包和开发依赖。`tsconfig.json` 汇总源码、测试和工具三个类型检查项目，`tsconfig.base.json` 提供共享的 ES2022、ES 模块与严格检查设置。`tsconfig.src.json` 独立检查 `src/` 并只加载 ES2022 标准库。`tsconfig.test.json` 为测试启用 Node 22 类型，并通过 `paths` 将包名解析到 `src/index.ts`。Vitest 运行测试时通过 `vitest.config.ts` 中的别名加载同一入口。`tsconfig.tools.json` 使用 Node 22 类型检查 `eslint.config.ts`、`tsdown.config.ts` 和 `vitest.config.ts`。

`npm pack` 和 `npm publish` 会通过 `prepack` 重新构建。发布文件白名单收录 `dist/index.js` 和 `dist/index.d.ts`，npm 还会自动收录 `package.json`、README 和 [LICENSE](./LICENSE)。

`AGENTS.md` 和生成的 Codex 技能随仓库提交，克隆后即可使用。规则和技能的来源与选用项见 [`rulesync.jsonc`](./rulesync.jsonc)。
