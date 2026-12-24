# Zeta Reactivity

`@zeta/reactivity` 是一个独立于 UI 框架的 TypeScript 细粒度响应式库，适用于浏览器和 Node.js。

用 Signal 保存状态，用 Computed 从已有状态派生新值，用 Watch 在数据变化时执行副作用。运行时会根据实际读取的值自动追踪依赖，无需手动维护依赖列表。

## 特性

- **细粒度更新**。状态变化只沿依赖关系传播。派生结果保持不变时，仅依赖该结果的 Watch 可以跳过执行。
- **按需计算**。Computed 在首次读取时求值，后续读取会在依赖未变时复用缓存。
- **灵活调度**。默认通过微任务批量刷新 Watch，也可以手动刷新或接入应用自己的调度器。
- **统一清理**。通过 Scope 管理一组监听器、派生值和清理回调，在作用域结束时统一释放。
- **跨环境使用**。提供 ES2022 模块和 TypeScript 类型声明，不依赖 DOM 或特定 UI 框架。

## 快速开始

### 安装

从本地源码安装时，先按[本地开发](#本地开发)准备环境，在本仓库根目录生成 npm 包。

```sh
npm ci
npm pack
```

在使用该库的项目中安装生成的压缩包。请将示例路径替换为实际生成的 `.tgz` 文件路径。

```sh
npm install /path/to/zeta-reactivity-0.0.0-dev.0.tgz
```

### 基本用法

购物车的总价由单价和数量决定。只需定义一次计算规则，修改单价或数量后就能读到最新总价。

```ts
import { createComputed, createScope, createSignal, createWatch, flushWatches } from "@zeta/reactivity";

const price = createSignal(100);
const quantity = createSignal(2);

const scope = createScope(() => {
	const total = createComputed(() => price() * quantity());

	createWatch(() => {
		console.log(`总价：${total()}`);
	}); // 总价：200
});

price.set(120);
quantity.set(3);
flushWatches(); // 总价：360

scope.dispose();
```

Watch 创建时默认同步执行一次。随后两次写入都发生在同一轮刷新之前，因此 Watch 只输出一次更新后的总价。

示例调用 `flushWatches()` 立即刷新。默认情况下，运行时会在微任务中自动刷新。如果省略这行调用，请在刷新完成后再释放作用域，否则 `scope.dispose()` 会取消待执行的监听。

## 使用指南

### 响应式状态（Signal）

`createSignal` 根据初始值推断类型。调用 Signal 或读取 `.value` 都能取得当前值，调用 `.set()` 或给 `.value` 赋值会立即更新状态。

```ts
import { createSignal } from "@zeta/reactivity";

const count = createSignal(0);
count.set(1);
console.log(count.value); // 1

count.value += 1;
console.log(count()); // 2
```

原地修改数组或对象时，使用 `.upsert()` 通知依赖方。回调正常结束后，即使引用未变也会发出通知。`.upsert()` 忽略回调的返回值，返回 Signal 的当前值。

```ts
import { createSignal } from "@zeta/reactivity";

const items = createSignal<string[]>([]);
items.upsert(list => list.push("咖啡"));
console.log(items()); // ["咖啡"]
```

### 派生状态（Computed）

`createComputed` 创建只读的派生值。计算函数应保持纯粹，运行时会在读取时按需执行它，并缓存结果。

```ts
import { createComputed, createSignal } from "@zeta/reactivity";

const price = createSignal(100);
const discount = createSignal(0.8);
const onSale = createSignal(false);
const finalPrice = createComputed(() => onSale() ? price() * discount() : price());

console.log(finalPrice()); // 100
discount.set(0.5);
console.log(finalPrice()); // 100，复用缓存

onSale.set(true);
console.log(finalPrice()); // 50
```

依赖随实际执行的分支变化。未促销时，计算过程没有读取 `discount()`，修改折扣不会使缓存失效。开启促销并再次读取价格后，折扣才成为依赖。关闭促销并重新求值后，这项依赖也会移除。

### 监听变化（Watch）

用 `createWatch` 执行日志记录、同步外部状态等副作用。只需要从已有状态计算新值时，使用 Computed。

```ts
import { createSignal, createWatch, flushWatches } from "@zeta/reactivity";

const status = createSignal("待付款");
const watch = createWatch(() => console.log(status())); // 待付款

status.set("已付款");
flushWatches(); // 已付款

watch(); // 已付款，即使状态未变也会主动执行
watch.dispose();
```

传入第二个参数 `{ defer: true }` 可以将首次执行推迟到刷新时。主动调用 `watch()` 会立即执行并消费已有的待办。`watch.dispose()` 停止自动监听并释放资源，之后手动调用仍会执行一次回调。

### 作用域与资源清理（Scope）

在 `createScope` 的同步回调中创建的 Watch、Computed 和子作用域由该 Scope 管理。普通 Signal 独立存活。用 `onCleanup` 登记需要随当前 Scope 或 Watch 一起清理的资源。

```ts
import { createScope, createSignal, createWatch, onCleanup } from "@zeta/reactivity";

const count = createSignal(0);

const scope = createScope(() => {
	createWatch(() => console.log(count())); // 0
	onCleanup(() => console.log("计数结束"));
});

scope.dispose(); // 计数结束
count.set(1); // 监听已停止
```

在 Watch 回调内登记的清理函数会在下一次实际执行前或释放时调用。若要在初始化结束后向现有作用域登记资源，可用 `runInScope(scope, fn)` 同步执行登记逻辑。

避免在作用域释放后继续读取其管理的 Computed。每次读取都会重新求值并报告警告。

### 依赖追踪

Computed 和 Watch 会追踪回调同步执行期间读取的响应式值。有些值只用于补充日志，不需要触发更新，可以用 `.peek()` 读取。

```ts
import { createSignal, createWatch, flushWatches } from "@zeta/reactivity";

const user = createSignal("小林");
const page = createSignal("首页");
const watch = createWatch(() => console.log(user.peek(), page())); // 小林 首页

user.set("小陈"); // 不触发监听
page.set("订单");
flushWatches(); // 小陈 订单
watch.dispose();
```

要让一段逻辑中的读取都不计入外层依赖，可使用 `untracked(fn)`。它也会隔离外层资源归属。同步上下文不会跨越 `await`，需要追踪的值应在暂停前读取。

### 相等性比较

Signal 写入和 Computed 结果比较都会先调用 `Object.is`。若结果为 `false` 且两个值均非 `null` 或 `undefined`，再使用实例指定的比较函数，未指定时采用全局比较函数。全局默认值为 `Object.is`。

```ts
import { createSignal } from "@zeta/reactivity";

const initial = { x: 1, y: 2 };
const point = createSignal(initial, (a, b) => a.x === b.x && a.y === b.y);

point.set({ x: 1, y: 2 });
console.log(point() === initial); // true，等价时保留原引用
```

为 Computed 指定比较函数时，使用 `createComputed(fn, { equalsFn })`。比较函数应保持纯粹。

### 调度与刷新

默认调度器将同一次刷新前的多个请求合并到一个微任务中。需要立即处理待执行的 Watch 时，可以直接调用 `flushWatches()`，无需切换调度器。

`flushWatches()` 每次只推进一轮。例如，两个 Watch 都在顶层创建，刷新开始时只有 A 在队列中。如果 A 执行时修改了 B 监听的值，B 会在下一轮执行。默认调度器会为下一轮安排新的微任务，手动调度时则需要再次调用 `flushWatches()`。

## 全局配置

`reactivityConfig` 用于配置 Watch 调度、错误报告和默认相等性比较。配置对整个应用生效，不参与依赖追踪。

| 配置项 | 初始值 | 作用 |
| --- | --- | --- |
| `setWatchScheduler(scheduler)` | `microtaskWatchScheduler` | 设置 Watch 的刷新时机。切换调度器时保留待执行的 Watch。 |
| `setReportError(handler)` | `console.error` | 接收运行时诊断消息，以及调度和资源清理过程中捕获的异常。报告函数应正常返回。 |
| `setValueEqualsFn(equalsFn)` | `Object.is` | 为未指定比较函数的 Signal 和 Computed 设置默认比较规则。新规则从下一次实际比较起生效，设置本身不会触发更新。 |
| `devMode` | `false` | 可直接读写的保留字段，目前仅保存设定值，不改变运行时行为。 |

三个方法都允许省略参数或传入 `undefined`、`null`。`setReportError()` 和 `setValueEqualsFn()` 会恢复初始值，**`setWatchScheduler()` 会切换到手动刷新**。恢复自动刷新时需显式传入 `microtaskWatchScheduler`。

### 手动刷新与自定义调度

如果应用有自己的更新循环，可以关闭自动调度，在每次更新时显式调用 `flushWatches()`。

```ts
import {
	createSignal,
	createWatch,
	flushWatches,
	microtaskWatchScheduler,
	reactivityConfig,
} from "@zeta/reactivity";

reactivityConfig.setWatchScheduler(); // 切换到手动刷新

const count = createSignal(0);
const watch = createWatch(() => console.log(count())); // 0

count.set(1);
count.set(2);
flushWatches(); // 2

watch.dispose();
reactivityConfig.setWatchScheduler(microtaskWatchScheduler); // 恢复微任务调度
```

要接入自定义调度器，可向 `reactivityConfig.setWatchScheduler` 传入实现 `WatchScheduler` 的对象。`schedule(flush)` 负责安排稍后刷新并合并重复请求，`cancel()` 负责使之前安排的回调失效，且应允许重复调用。

## API 参考

| 用途 | 公开 API |
| --- | --- |
| 状态与派生值 | `createSignal`、`createComputed`、`checkValueEquals` |
| 监听与调度 | `createWatch`、`flushWatches`、`microtaskWatchScheduler` |
| 作用域与清理 | `createScope`、`runInScope`、`runInScopeApply`、`onCleanup` |
| 隔离依赖追踪 | `untracked`、`untrackedApply` |
| 全局配置 | [`reactivityConfig`](#全局配置) |

有关依赖追踪、派生值一致性、资源生命周期、调度顺序和异常恢复的保证与约束，详见[响应式系统行为契约](./docs/behavior.md)。

## 本地开发

本地开发使用 Node.js 和 npm。Node.js 版本要求见 [`package.json`](./package.json) 中的 `devEngines.runtime`。

在仓库根目录运行以下命令安装依赖。

```sh
npm ci
```

### 常用命令

| 命令 | 说明 |
| --- | --- |
| `npm run build` | 构建库并生成 TypeScript 类型声明 |
| `npm test` | 运行全部测试 |
| `npm run typecheck` | 执行完整的类型检查 |
| `npm run typecheck:src` | 检查库源码 |
| `npm run typecheck:test` | 检查测试代码及其引用的源码 |
| `npm run lint` | 执行代码静态检查 |
| `npm run format` | 格式化代码 |
| `npm run format:check` | 检查代码格式 |
| `npm pack --dry-run` | 检查 npm 发布包内容 |

测试和类型检查均可直接运行，无需预先构建。

### 构建与打包

构建产物输出至 `dist/` 目录，包括 ES2022 模块 `index.js` 和 TypeScript 类型声明 `index.d.ts`。

执行 `npm pack` 或 `npm publish` 时会自动重新构建。

## 许可证

Zeta Reactivity 采用 ISC 许可证。响应式图和依赖追踪的部分实现改编自 Angular Signals，相关代码适用 MIT 许可证。完整条款及版权声明见 [LICENSE](./LICENSE)。
