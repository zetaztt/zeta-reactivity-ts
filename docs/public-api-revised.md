# Zeta Reactivity 公开 API、行为契约与内部架构

`@zeta/reactivity` 是面向浏览器和 Node.js 的细粒度响应式库，独立于 UI 框架。Signal 保存源值，Computed 按需派生结果，Watch 执行副作用，Scope 管理资源生命周期。

## 1. 公开 API

以下是包主入口的 TypeScript 签名。`Scope` 由 `createScope` 创建，其声明中的符号键和 `ResourceOwner` 均为内部定义。

```ts
import type { ResourceOwner } from "./owner.js";

export type ValueEqualsFn<T> = (
  oldValue: NonNullable<T>,
  newValue: NonNullable<T>,
) => boolean;

export interface Signal<T> {
  (): T;
  value: T;
  peek(): T;
  set(value: T): void;
  upsert(fn: (value: T) => void): T;
}

export interface Computed<T> {
  (): T;
  peek(): T;
}

export interface ComputedOptions<T> {
  equalsFn?: ValueEqualsFn<T>;
}

export interface Watch {
  (): void;
  dispose(): void;
}

export interface WatchOptions {
  defer?: boolean;
}

declare const scopeOwner: unique symbol;

export interface Scope {
  readonly [scopeOwner]: ResourceOwner;
  dispose(): void;
}

export interface WatchScheduler {
  schedule(flush: () => void): void;
  cancel(): void;
}

export declare const microtaskWatchScheduler: WatchScheduler;

export interface ReactivityConfig {
  devMode: boolean;
  setWatchScheduler(scheduler?: WatchScheduler | null): void;
  setReportError(handler?: ((error: unknown) => void) | null): void;
  setValueEqualsFn(equalsFn?: ValueEqualsFn<unknown> | null): void;
}

export declare const reactivityConfig: ReactivityConfig;

export declare function createSignal<T>(initialValue: T, equalsFn?: ValueEqualsFn<NoInfer<T>>): Signal<T>;
export declare function createComputed<T>(computation: () => T, options?: ComputedOptions<T>): Computed<T>;
export declare function createWatch(fn: () => void, options?: WatchOptions): Watch;

export declare function createScope(): Scope;
export declare function createScope(fn: (scope: Scope) => void): Scope;

export declare function runInScope<Args extends unknown[], R>(
  scope: Scope,
  fn: (...args: Args) => R,
  ...args: Args
): R;

export declare function runInScopeApply<This, Args extends unknown[], R>(
  scope: Scope,
  fn: (this: This, ...args: Args) => R,
  thisArg: This,
  ...args: Args
): R;

export declare function untracked<Args extends unknown[], R>(
  fn: (...args: Args) => R,
  ...args: Args
): R;

export declare function untrackedApply<This, Args extends unknown[], R>(
  fn: (this: This, ...args: Args) => R,
  thisArg: This,
  ...args: Args
): R;

export declare function checkValueEquals<T>(
  oldValue: T,
  newValue: T,
  equalsFn?: ValueEqualsFn<T>,
): boolean;

export declare function onCleanup(fn: () => void): void;
export declare function flushWatches(): void;
```

公开句柄提供值访问、执行或释放操作。运行时节点、依赖图和队列操作由库内部持有，`resetWatches()` 仅供仓库测试使用。

## 2. 全局配置与宿主调度

`reactivityConfig` 是引用固定的普通对象。应用可直接读写 `devMode`，并通过下表中的方法设置其余配置。这些方法都接受省略参数、`undefined` 或 `null`。配置独立于响应式依赖。

| 入口 | 默认行为与生效时机 |
| --- | --- |
| `devMode` | 保留的配置字段，默认为 `false`，当前仅保存设定值。 |
| `setWatchScheduler(scheduler)` | 初始使用 `microtaskWatchScheduler`，设置为空后改为手动刷新。更换策略使旧策略已安排的回调失效，保留待办，并由新策略接管。安装同一对象无副作用。正在执行的一轮照常结束，随后按新策略处理剩余工作。 |
| `setReportError(handler)` | 初始及设置为空时使用 `console.error`。接收运行时诊断字符串，以及调度层和资源清理捕获的原始异常。报告函数须正常返回。 |
| `setValueEqualsFn(equalsFn)` | 初始及设置为空时使用 `Object.is`。替换后从下一次实际比较起生效，设置本身不会使 Computed 失效或触发 Watch。 |

`WatchScheduler.schedule(flush)` 安排稍后执行传入的单轮刷新函数，并合并同一次刷新前的重复请求。`cancel()` 使此前安排的回调失效，可重复调用。传入 `microtaskWatchScheduler` 可启用微任务策略，将请求合并到一个微任务，每个有效预约推进一轮。调用 `setWatchScheduler()` 可启用手动策略，将待办留给宿主显式调用 `flushWatches()`。安装策略本身不会同步执行 Watch。宿主也可实现自己的延后刷新策略。采用任何策略时，显式刷新都可同步提前处理待办。策略须让过期回调失效，避免抢先执行后续新预约。

## 3. 值、依赖与相等性

### Signal

`s()` 与 `s.value` 返回当前值并登记本次读取，`s.peek()` 跳过本次依赖登记。`s.set(v)` 与 `s.value = v` 使用同一写入语义。成功写入立即可读。新旧值等价时保留旧值及其引用。

未显式指定类型参数时，初始值用于推断 `T`，实例比较器按已推断的 `T` 检查。例如 `createSignal(1, Object.is)` 推断为 `Signal<number>`，可以继续调用 `set(2)`。

`s.upsert(fn)` 将当前值交给必填的回调，忽略回调返回值。正常结束后发布变化并返回 Signal 的当前值，即使值的引用相同。下游 Computed 仍可根据输出的相等性阻止 Watch 正文重跑。回调抛错时，错误直接交给调用者，本次 `upsert` 的完成通知不发出，回调已做的原地修改无法回滚。

### 相等性

Signal 写入、Computed 结果比较和 `checkValueEquals` 共用判等规则。先按 `Object.is(oldValue, newValue)` 判断。若尚未判等且两个值都既非 `null` 也非 `undefined`，优先选择实例比较器，缺少实例比较器时选择当前全局比较器。选中的比较器是 `Object.is` 时直接使用首次比较的结果，否则以旧值、新值为参数调用比较器。

比较器应无副作用，在 `untracked` 中执行，按顶层规则隔离外层依赖收集、资源所有权和 Computed 求值上下文。比较器读取一个需要求值的 Computed 时，该 Computed 仍可跟踪自己的输入。Signal 比较失败时保留旧值并将异常抛给写入方。Computed 比较失败按求值异常处理。直接调用 `checkValueEquals` 时，比较异常直接传给调用者。

### Computed

- **读取与缓存。** 创建时保持惰性。`c()` 与 `c.peek()` 都同步按需校验输入并取得结果。活跃 Computed 校验或求值期间的无关写入保留缓存快路径。期间收到依赖失效通知时，下次读取会校验并按需重算。`c()` 可以在刷新前接通通知，在刷新后登记外层依赖并按需补发本次收到的失效通知。正在执行的 Watch 会吸收这次通知。`c.peek()` 在 `untracked` 中复用普通读取，隔离外层的依赖收集与资源所有权。需要重算时，Computed 仍会收集自己的输入。
- **动态输入。** 依赖来自执行期间实际读取的生产者。分支切换后，旧分支的依赖会解除。单次执行中多次读取同一生产者，尤其是读取之间发生写入时，执行次数遵循正常的依赖校验，无额外的合并保证。结果等价时保留旧值、引用及输出版本。只依赖该结果的 Watch 可以跳过正文和清理。
- **无活跃订阅者。** 最后一条订阅边摘除后，Computed 立即断开上游订阅，保留输入记录供后续读取按需校验。活跃消费者首次读取它时，可以在刷新前通过临时边接通上游订阅。Scope 或 Watch 持有 Computed 只决定其释放时机。
- **异常与循环。** 求值或比较抛错时，缓存原始异常并保留本轮已读依赖。输入未变时重抛同一异常，相关输入变化后下次读取可以重试。`c()` 读取缓存异常时先登记外层依赖，再抛错，所以外层捕获后仍能观察恢复。若抛错前没有读取响应式输入，则没有依赖变化可触发重试。`undefined` 是合法的成功值。同一个 Computed 在校验或求值期间再次进入刷新时会报循环错误。
- **纯计算。** 求值函数及比较器必须无副作用。求值可能被跳过或再次执行，调用方不可依赖其执行次数、时机或顺序。开发和生产环境都按正常的 Signal 写入规则处理写入，没有按当前执行上下文拦截写入的权限检查。带副作用的 Computed 不享有额外的缓存一致性、补跑、收敛或回滚保证。
- **释放后读取。** `c()` 与 `c.peek()` 每次都重新求值，跳过输入校验和依赖登记。结果仍按正常规则判等并更新缓存，等价时返回上次保存的值或引用。求值和比较异常仍传给调用者。每次读取已释放的 Computed 都会调用当前的错误报告函数发出警告。

## 4. 同步上下文与资源所有权

- **创建 Scope。** `createScope(fn)` 同步执行初始化回调，将新 Scope 传给它，忽略回调返回值，最终返回该 Scope。初始化抛错时先释放新 Scope 已接管的资源，再抛出原始异常。`createScope()` 直接返回存活的 Scope。
- **显式指定所有者。** `runInScope(scope, fn, ...args)` 在指定 Scope 中同步运行回调，转发参数并返回结果。Scope 中的读取不会建立外层依赖。`runInScopeApply` 另外绑定指定的 `this`。进入已释放的 Scope 会警告并执行回调，最外层同步调用退出时清理本次资源。正常返回与抛错都会恢复外层上下文。`await` 后需要登记资源时，可显式重新进入 Scope。
- **隔离外层上下文。** `untracked` 按顶层规则运行同步回调，隔离外层的依赖收集、资源所有权和 Computed 求值上下文。`untrackedApply` 另外绑定指定的 `this`。内部 Computed 仍可收集自身依赖。Signal 写入照常生效并通知订阅者。
- **资源归属。** Scope 和 Watch 管理其上下文中创建的子 Scope、Watch、受管 Computed 及 `onCleanup` 登记的回调。无当前所有者时，Scope、Watch 和 Computed 独立存活，直接调用 `onCleanup` 会警告并返回。当前所有者已关闭时，创建子资源或登记清理会警告并照常登记。Computed 执行 `computation()` 时，直接创建 Scope、Watch 或调用 `onCleanup` 会抛错，创建 Computed 本身仍然允许。可以用 `runInScope` 显式指定资源归属。普通 Signal 独立存活。
- **清理与释放。** `scope.dispose()` 和 `watch.dispose()` 可重复调用，也可取出单独调用。请求关闭时解除父级登记。Scope 正在执行自身的同步回调时，等最外层调用退出再清理。空闲的 Scope 立即清理，即使后代正在执行。父级实际清理时向仍登记的子资源发出释放请求，正在执行的子节点按自己的执行边界完成释放。清理按批次内的登记顺序执行，回调与外层依赖和所有权隔离。清理中显式重入同一个 Scope 时，嵌套调用登记的资源先在该调用退出时清理，随后继续原批次。

## 5. Watch 执行与刷新轮次

`createWatch(fn)` 默认同步首跑，`{ defer: true }` 将首跑入队。`watch()` 主动消费自身已有的待办并立即强制执行一次，即使输入版本未变。主动调用已释放的 Watch 仍会执行一次原回调，进入已关闭的 owner 时警告，退出时清理本次资源。自动监听保持停止。空闲 Watch 被释放时，其清理回调也可以这样手动调用同一个 Watch。同一个 Watch 在一轮执行及其退出清理期间重入会直接返回，期间仍可调用别的 Watch。

调度执行先校验输入版本，首次执行或确认输入变化时才运行正文。普通校验跳过正文时，上一轮资源继续保留。Watch 的释放时机如下。

| 请求释放时机 | 行为 |
| --- | --- |
| 空闲或尚未开始处理 | 立即释放，摘除待办并保留已预约的刷新。 |
| 校验依赖或清理上一轮资源期间 | 关闭 owner 并立即清理剩余旧资源。已开始的清理继续按顺序处理，本轮照常按校验结果决定是否执行正文。 |
| 正文期间 | 关闭 owner，正文照常执行和登记资源，退出时清理。 |

Watch 收到释放请求时立即摘链并解除订阅。已开始的校验继续按本轮输入链进行。若本轮仍需进入已关闭 owner 的正文，会警告并照常执行，正文中的读取不会重新登记订阅。调度中的 Watch 对本轮处理期间收到的通知照常合并，手动执行也吸收同期通知。写入立即可见，其他订阅者照常收到通知。一次处理结束后，新变化可以再次调度仍存活的 Watch。

`flushWatches()` 有待办时同步推进一轮。按 Watch 嵌套深度从浅到深处理待办，包括不同所有权树上的 Watch。同层 Watch 的相对顺序由调度实现决定。Watch 的深度等于资源所有权链上祖先 Watch 的数量。没有祖先 Watch 时深度为 `0`，Scope 不增加深度。通过 `runInScope()` 或 `runInScopeApply()` 创建 Watch 时，深度由目标 Scope 的归属决定。刷新过程中，某层开始时才取出该层当前的队列。一个预约到期时若队列已空，直接返回。

| 某个 Watch 在刷新期间收到通知时的状态 | 处理方式 |
| --- | --- |
| 已排队或正在执行 | 合并到已有待办或当前执行。尚未处理的待办轮到时校验最新输入。 |
| 尚未排队，且比正在处理的层更深 | 本轮处理，即使刷新开始时该层没有待办。 |
| 尚未排队，且与正在处理的层同深或更浅 | 留待下一轮。本轮已经处理完毕的 Watch 再收到通知时也适用，包括本轮校验后跳过正文的 Watch。 |

例如，本轮开始时只有第 1 层的 A 和第 3 层的 C 有待办。A 唤醒第 2 层的 B，B 又唤醒第 4 层的 D，并再次唤醒 A。本轮依次处理 A、B、C、D，A 的新待办留到下一轮。

祖先 Watch 在同轮先于后代 Watch。祖先实际重跑并释放旧后代时，旧后代不再执行；祖先只校验并跳过正文时，存活后代仍有本轮执行机会。从调用宿主策略的 `cancel()` 到本轮处理收尾，再次调用 `flushWatches()` 都会直接返回，包括本轮的错误上报期间。手动调用 Watch 本身不构成刷新，它的回调可以发起一轮显式刷新，处理其他待办。默认策略为剩余待办另行安排微任务，每个微任务只推进一轮。跨 Watch 的反馈按轮次继续，由业务保证收敛。

### 异常交付

| 发生位置 | 处理方式 |
| --- | --- |
| `createScope(fn)` 初始化或 `createWatch(fn)` 同步首跑 | 先释放已接管的资源；Watch 同时解除已建立的订阅。向创建者抛出原始异常。 |
| 主动调用 `watch()` 或读取 Computed | 正文或求值异常直接传给调用者。 |
| 手动、微任务或自定义策略触发的刷新，包括 `defer` 首跑 | 先结束出错 Watch 的本次待办，再立即调用当前的错误报告函数报告原始异常，继续本轮其余独立工作。主动调用的异常若逸出一个被调度的 Watch，同样由刷新层报告。 |
| 资源清理，包括初始化失败后的清理 | 每个异常独立报告，继续清理其余资源。 |

## 6. 内部架构

工厂提供公开句柄，运行时节点负责追踪依赖和更新，资源所有者管理清理。依赖图沿活跃订阅传播失效，并在读取 Computed 或处理已调度的 Watch 时按需校验输入版本。

### 句柄、节点与更新

- 工厂创建公开句柄。Signal、Computed 和 Watch 的可调用句柄通过同一个内部 `Symbol` 直接保存运行时节点，该属性不可枚举、不可写。`Scope` 是接口，工厂返回普通对象，用模块私有符号直接持有 `ResourceOwner`。进入 Scope 的入口从该对象取得所有者，交给 `runInContext()` 执行。
- `ProducerNode` 是内部角色接口。Signal 和 Computed 节点本身实现它，持有输出版本和活跃订阅链。`ReactiveLink` 直接连接实际生产者与实际计算消费者。
- Computed 和 Watch 继承 `ConsumerNode`。基类持有 `Dependencies`、最近收到的通知 Epoch 和释放状态。Watch 提供自己的 `ResourceOwner`，由基类在释放时关闭。
- `consumerMarkDirty()` 记录通知 Epoch 后调用节点的 `markDirty()`。Computed 标记缓存待校验，Watch 请求入队。生产者沿 Computed 的反向订阅链继续传播。节点实际释放时先标记 `disposed`，再调用 `onDispose()`，最后解除输入依赖并关闭其资源所有者。Watch 保留回调并在释放钩子中摘链。Computed 在释放钩子中发布失效、断开反向订阅并解除资源登记。
- Computed 的 `get()` 在刷新前查找旧边，缺边时创建临时边，并为活跃消费者提前挂接。刷新后确认节点存活，登记外层依赖和实际读取的版本，再按需补发通知。`isPending` 用于区分待登记的新边与旧边，`hasPendingAttachment` 标记需要由 `finally` 清理的临时挂接。最后取出值或抛出缓存的异常。工厂用 `untracked(get)` 实现 `peek()`。`updateValue()` 在检查缓存前拦截重入，并在退出时清除刷新标记。已释放的 Computed 每次读取都会经过这条刷新路径。
- Computed 校验输入，按需调用 `recomputeValue()` 求值。首次求值创建 `Result<T>`，后续就地更新同一个缓存对象。成功值和原始异常都保存在 `value`，由 `ok` 区分。结果等价或重算抛出同一个异常时保留原结果与版本，存活节点的结果发生变化时才递增输出版本。释放时保留最后一次缓存，供已发起的读取和后续判等使用。缓存随节点一起回收。
- Watch 的手动执行和调度执行都通过调度模块的 `executeWatch()` 进入自身的 `run(force)`。首跑与手动执行直接运行正文，后续调度先校验输入版本。实际执行时先清理上一轮资源，再收集本轮依赖。正文抛错仍保留本轮已读输入，供后续调度校验。已释放 Watch 的手动执行跳过校验和依赖登记。

### 依赖链与失效传播

| 模块 | 状态与职责 |
| --- | --- |
| `dependencies.ts` | `Dependencies` 管理计算的有序输入链 `producers`。收集期间，`producers.tail` 指向本轮已确认前缀的末端，便于按读取顺序复用旧边并裁剪未读后缀。`findReusableProducerLink` 为 Computed 查找可复用的旧边，缺边时由 `get()` 创建并按需挂接。刷新后 `recordProducerRead` 使用同一条边，通过 `isPending` 区分待接入的新边与旧边。本轮已确认的边保留首次读取的版本和 Epoch。Signal 直接调用 `producerAccessed`。消费者已释放时跳过登记。`collect` 封装同步收集边界，异常退出仍保留已经读取的依赖，释放后的节点不会在退出时重挂订阅。 |
| `reactive-link.ts` | `ReactiveLink` 记录生产者、消费者、观察版本及复用所需的 Epoch。`ReactiveLinkList` 统一表示链表的 `head` 和 `tail`，供消费者的单向输入链和生产者的双向活跃订阅链各自持有。临时边只挂在生产者一侧。`producerAddLiveConsumer()` 挂接一条反向边，`producerRemoveLiveConsumerLinks()` 沿一段输入链摘除反向边。首条边接入或最后一条边离开时，`propagateLinkLiveness()` 先递归更新该节点的上游订阅，再处理下一条同级输入边。调用栈随传播深度增长。`producerClearConsumerLinks()` 在 Computed 释放时清空其反向订阅链，消费者仍保留输入边。 |
| `producer.ts` | `ProducerNode` 和全局 `epoch`。源值发生变化或 Computed 释放时，`producerChanged` 推进节点版本和全局 Epoch，再通过 `producerNotifyConsumers` 沿活跃订阅传播失效。读取 Computed 或处理 Watch 时才拉取上游版本。 |

存活 Watch 始终是活跃订阅的终点。消费者需要新边时，Computed 的 `get()` 在刷新前创建临时边，活跃时先接通上游。临时边在登记前不属于消费者的输入链，因此 `get()` 对照刷新前的挂接状态和消费者当前的冷热状态，补挂或摘除反向订阅。已挂接但未登记的临时边在读取退出时摘除。反向链上的最后一条边一经摘除，Computed 就转冷并断开上游，即使一次刷新仍在执行。从冷转热时用全局 Epoch 补查冷期间可能错过的写入。

全局 `epoch` 从 `1` 开始，Computed 的 `lastCheckedEpoch` 和消费者的 `lastNotifiedEpoch` 初始为 `0`。Computed 记录校验结束时的 Epoch。如果刷新结束时节点处于冷状态且本轮 Epoch 已推进，节点仍待校验。Computed 通过比较刷新前后的 `lastNotifiedEpoch` 保留本轮收到的失效。干净的活跃 Computed 可以直接使用缓存，当前 Epoch 内已校验且仍干净的冷 Computed 也可以直接使用缓存。`pollProducersForChange()` 沿输入链逐条校验，先比较记录的版本，必要时调用上游的 `updateValue()` 后再比较。显式 Watch 同一 Epoch 内也可多次执行，依赖复用以每次实际读取为准。

有效源变化按其 Epoch 沿活跃反向链投递，临时边挂接后即可参与传播。Computed 登记外层依赖后仍待校验时，通过 `consumerReplayNotification` 尝试用最近收到的通知 Epoch 向活跃消费者补发。`consumerCanReceiveNotification` 要求消费者仍存活，且本次通知的 Epoch 大于上次收到的 Epoch。输出版本仍按求值结果判等更新。Watch 在执行期间可以吸收通知，后续外部写入仍会穿过已脏的 Computed 唤醒它。受管 Computed 释放时发布失效，使活跃和冷的下游都能发现变化。

### 上下文与资源

`runInContext()` 管理 `activeDependencies`、`activeOwner` 和当前 owner 的执行计数，在 `finally` 中恢复外层上下文并结算计数。Signal 和 Computed 读取时直接向当前消费者的依赖收集器登记。依赖收集器通过计算消费者创建图上的连接和传递失效。

`runInContext()` 接收 `computedEvaluation`，在同步回调期间设置求值状态，退出时恢复外层状态。Computed 的正常求值和释放后求值启用该状态。Scope、Watch 正文和 `untracked` 以普通上下文运行回调，定制比较器也通过 `untracked` 执行。公开的可变参数入口直接传入已收集的参数数组，Watch 和 Computed 的无参回调通过 `tracked()` 复用共享空数组。

`runInContext()` 在设置上下文后、执行回调前报告释放诊断。Scope 和 Watch 检查当前 owner 是否已关闭。Computed 检查依赖收集器所属节点是否已释放。

`ResourceOwner` 管理资源登记、执行计数和关闭状态。`childWatchDepth` 表示在该所有者下创建 Watch 时使用的深度。Scope 继承父级的值，根 Scope 使用 `0`。`WatchNode.depth` 保存自身的调度深度，其 owner 的 `childWatchDepth` 为 `depth + 1`。`register(dispose)` 通常尾插并返回可 O(1) 注销的 `ResourceLink`，已关闭且空闲时则立即执行清理并返回 `undefined`。注销只摘链，可重复调用。`cleanup()` 先取走旧批次，再反复摘下当前链头并执行清理，回调删除的后续登记会被跳过。`close()` 标记关闭并立即解除父级登记，空闲时同步清理，执行中由计数归零时清理。

### Watch 队列与微任务

`watch-scheduler.ts` 用模块私有状态和具名函数维护队列。数组 `pendingQueues` 以 Watch 嵌套深度为下标，某层首次有 Watch 入队时才为该层创建 `head` / `tail` 双向链表。`WatchNode` 直接保存所属队列及 `prevInQueue`、`nextInQueue`，入队追加到链尾，节点同时最多占一个位置。摘链清掉节点的队列引用，空队列保留到 `resetWatches()`。判断是否需要预约时遍历查找非空队列。

每轮按下标从小到大遍历 `pendingQueues`，跳过未创建的层和空队列。遍历期间即使数组增长，也会访问新增的更深层。轮到非空队列时，将它与已清空的 `currentQueue` 交换。原队列中的节点仍指向该队列，同层新增待办进入数组中该下标处的空队列，留到下一轮。

`isFlushing` 在调用宿主策略的 `cancel()` 前设置，在 `finally` 中复位。刷新期间拒绝嵌套刷新，新增调度请求由本轮收尾统一处理。`executing` 防止同一个 Watch 在一轮执行及其退出清理期间重入，并吸收执行期间的通知。`tracked()` 包住正文，负责 owner 的执行计数和资源清理。`executeWatch()` 先把当前 Watch 摘链，再执行 `run(force)`。手动调用传入 `true`，调度执行传入 `false`。`resetWatches()` 取消刷新预约并清空当前链及待办链，保留存活 Watch 的输入订阅。

`microtask.ts` 提供共享的微任务策略对象，通过宿主的 `queueMicrotask()` 安排刷新。模块持有的预约标记区分新旧回调，保证取消后重新安排时，旧微任务不会提早执行新预约。宿主策略决定何时调用稳定的 `flushWatches` 回调，队列模块决定一轮包含哪些深度以及如何执行。逸出微任务回调的异常由宿主按未捕获异常报告。

## 7. 使用示例

```ts
import {
  createComputed,
  createScope,
  createSignal,
  createWatch,
  flushWatches,
  microtaskWatchScheduler,
  onCleanup,
  reactivityConfig,
} from "@zeta/reactivity";

reactivityConfig.setWatchScheduler();

const items = createSignal<string[]>([]);
const seen: number[] = [];

const scope = createScope(() => {
  const count = createComputed(() => items().length);
  createWatch(() => {
    seen.push(count());
  });
  onCleanup(() => console.log("列表已关闭"));
});

items.upsert(list => list.push("a"));
items.upsert(list => list.push("b"));

items.peek().length; // 2
flushWatches(); // seen 为 [0, 2]
scope.dispose();

reactivityConfig.setWatchScheduler(microtaskWatchScheduler);
```

使用宿主循环时，在需要处理一轮 Watch 的位置调用 `flushWatches()`。示例最后恢复微任务自动刷新。
