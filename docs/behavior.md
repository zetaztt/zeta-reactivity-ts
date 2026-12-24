# 响应式系统行为契约

本文定义 Zeta Reactivity 公开 API 的可观察行为、调用者应遵守的约束，以及系统不保证的行为。除非另有说明，下文讨论的 Computed、Watch 和 Scope 均处于未释放状态。基本用法见 [README](../README.md#使用指南)。

各示例相互独立，省略了从 `@zeta/reactivity` 导入 API 的语句。

## 响应式模型

Signal 保存可写的源状态，Computed 表达由其他值决定的派生状态，Watch 将状态变化作用于外部环境。三者之间的关系由两条相互独立的规则决定。

- **依赖关系决定更新。** Computed 和 Watch 依赖执行期间实际读取的响应式值。依赖关系随读取行为改变。
- **资源归属决定生命周期。** Scope 和 Watch 管理在其上下文中创建的资源。读取一个值不会取得该值的所有权，持有一个 Computed 也不会使其持续订阅上游。

值的可见性与副作用的执行时机相互独立。成功写入的状态立即可读，由此触发的 Watch 可以延后执行。批量刷新不提供事务隔离，连续写入之间的读取可以观察到中间状态。

## 值与相等性

相等性决定系统是否接受一个新值。Signal 的普通写入、Computed 的结果比较和 `checkValueEquals` 使用相同的等价关系。

若 `Object.is` 判定新旧值相同，两个值等价。否则，只要任一值为 `null` 或 `undefined`，两个值就不等价。其余情况使用显式指定的比较函数，未指定时采用当前全局比较函数，默认为 `Object.is`。比较函数依次接收旧值和新值，必须无副作用。

**等价时保留原值及其引用。** 因此，若比较函数忽略对象的某个字段，仅修改该字段再写入新对象，后续读取仍会得到原对象。更换全局比较函数只影响后续比较，不会主动使已有结果失效。

`.set(value)` 和给 `.value` 赋值遵循上述规则。`.upsert(fn)` 则显式声明一次原地更新。回调正常返回即通知依赖方，即使引用没有改变。该操作忽略回调返回值并返回 Signal 的当前值。通知本身不改变下游派生值的判等规则。

## 依赖关系

### 直接依赖与动态依赖

在当前追踪上下文中，调用 Signal、读取其 `.value` 或调用 Computed 都会建立直接依赖。同步调用的辅助函数遵循相同规则。嵌套求值时，内部 Computed 独立追踪自己的输入，外层只因读取该 Computed 而依赖其结果。

每次求值或执行回调都会重新确定依赖范围。分支切换后，不再读取的值不再构成依赖。即使两次求值结果等价，依赖关系仍按新的执行路径更新。

下图中，箭头从被读取的值指向依赖它的计算。切换 `enabled` 后，`result` 的值仍为零，但重新求值使 `value` 成为它的直接依赖。

```mermaid
flowchart LR
    subgraph disabled["enabled = false"]
        e1["enabled"] --> r1["result = 0"]
        v1["value = 0"]
    end
    subgraph enabledState["enabled = true"]
        e2["enabled"] --> r2["result = 0"]
        v2["value = 0"] --> r2
    end
```

```ts
const enabled = createSignal(false);
const value = createSignal(0);
const result = createComputed(() => enabled() ? value() : 0);

result(); // 0，仅依赖 enabled
enabled.set(true);
result(); // 0，依赖 enabled 和 value
value.set(1);
result(); // 1
```

### 读取与订阅

`.peek()` 返回与普通读取相同的当前值，但不为外层建立这次依赖。读取 Computed 时，它仍会按需校验并追踪自己的输入。

失去最后一个活跃订阅者后，Computed 停止订阅上游，但保留已有依赖记录。再次读取时，订阅中断期间的相关变化仍会被识别。缓存的有效性不依赖于是否存在持续监听。

## 派生值与一致性

### 失效与变化

依赖变化意味着原有结果可能失效。**失效要求重新确认结果，只有结果发生变化才构成对下游的有效变化。** 若一个 Watch 仅依赖某个 Computed，而该 Computed 重新求值后结果仍然等价，Watch 不会因此执行回调或清理上次执行的资源。

```ts
const count = createSignal(1);
const positive = createComputed(() => count() > 0);
const watch = createWatch(() => console.log(positive())); // true

count.set(2);
flushWatches(); // 结果仍为 true，无输出
count.set(0);
flushWatches(); // false

watch.dispose();
```

Computed 在首次读取时同步求值。后续读取在依赖未发生有效变化时复用缓存，`undefined` 也是有效的缓存结果。校验或求值期间收到的依赖变化仍会在下次读取时得到校验。

### 一致性边界

在输入稳定且计算纯粹的前提下，读取派生值所得的结果与当前源状态一致。多条依赖路径共享同一源值时，同一次求值不会混用该源值更新前后的派生结果。该保证在 Watch 刷新之前也成立。

```mermaid
flowchart LR
    A["Signal a"] --> B["b = a × 2"]
    A --> C["c = a + 1"]
    B --> D["d = b + c"]
    C --> D
    D --> W["Watch"]
```

在这组菱形依赖中，`a` 从 1 变为 2 后，`d` 的两个输入分别为 4 和 3。同步读取和随后执行的 Watch 都得到 7，不会观察到仅更新一个分支时的 5 或 6。

```ts
const a = createSignal(1);
const b = createComputed(() => a() * 2);
const c = createComputed(() => a() + 1);
const d = createComputed(() => b() + c());
const watch = createWatch(() => console.log(d())); // 4

a.set(2);
d(); // 7
flushWatches(); // 7

watch.dispose();
```

计算函数必须无副作用。调用者不得依赖具体的求值次数、时机或顺序。在计算期间写入 Signal 仍会改变状态，但系统不保证为此重新执行计算、回滚写入或使结果收敛。两次读取之间发生写入时，也不保证两次读取共享同一次求值。

## 执行上下文

依赖追踪和资源归属以同步调用为边界。内层调用正常返回或抛错后，外层上下文都会恢复。`await` 之后的执行不会自动继承原有的追踪上下文或资源归属。

`runInScope` 将本次调用创建的资源交给指定 Scope 管理，期间的读取不计入外层依赖。`untracked` 同时隔离外层依赖追踪、资源归属和 Computed 求值上下文。两者都转发参数并返回回调结果，对应的 `Apply` 形式还会绑定指定的 `this`。

自定义比较函数在 `untracked` 中执行。隔离期间新建的计算仍可独立追踪依赖，写入照常生效并通知订阅者。

Computed 求值期间直接创建 Scope、Watch 或调用 `onCleanup` 会抛出异常。创建其他 Computed 不受此限制。需要显式指定资源归属时，可通过 `runInScope` 进入目标作用域。

## 资源所有权与生命周期

### 资源的有效期

Scope 释放时会清理仍归它管理的资源。Watch 管理的资源属于某一次回调执行，在下一次实际执行前或 Watch 释放时清理。两者均可管理子 Scope、Watch、Computed 和通过 `onCleanup` 登记的清理回调。

普通 Signal 独立存活。在没有所属 Scope 或 Watch 的上下文中创建的资源也独立存活，此时调用 `onCleanup` 会报告警告且不登记回调。

下图的箭头从所有者指向受管资源。Watch A 重新执行前会释放 Watch B 和 Computed B，并调用清理回调。Computed A 直接归 Scope 管理，生命周期不受这次重新执行影响。

```mermaid
flowchart TD
    S["Scope"] --> WA["Watch A"]
    S --> CA["Computed A"]
    WA --> WB["Watch B"]
    WA --> CB["Computed B"]
    WA --> F["清理回调"]
```

### 释放与清理

`scope.dispose()` 和 `watch.dispose()` 可以重复调用，也可以取出后单独调用。请求释放时，资源立即解除与父级的归属关系。父级清理时只向仍归属它的资源请求释放。子资源各自遵守自己的执行边界。

释放不会中断已经开始的同步调用。空闲的 Scope 立即清理，即使后代仍在执行。处于自身同步调用中的 Scope 在最外层调用退出时清理。Watch 一经释放就停止自动监听并取消自身尚未开始的任务，不取消已预约的整轮刷新。已经开始的依赖检查和清理会继续，本轮仍按检查结果决定是否执行回调。执行中的回调在退出时清理本次资源。

同一批资源按登记顺序清理。清理回调与外层依赖追踪和资源归属隔离。若在清理期间重新进入同一个已释放的 Scope，嵌套调用登记的资源会在该调用退出时清理，随后继续原批次。

```ts
const count = createSignal(0);
const watch = createWatch(() => {
	const value = count();
	console.log("执行", value);
	onCleanup(() => console.log("清理", value));
}); // 执行 0

count.set(1);
flushWatches(); // 清理 0，执行 1
watch.dispose(); // 清理 1
```

### 释放后的访问

继续持有已释放资源的引用不会恢复原有的订阅或延长其生命周期。

- 进入已释放的 Scope 或调用已释放的 Watch 会报告警告，回调仍会执行。向已关闭的上下文登记资源也会报告警告，新资源在退出时清理。手动调用 Watch 不会恢复自动监听。
- Computed 释放时会使依赖方感知变化。此后普通读取和 `.peek()` 每次都会报告警告并重新求值，不再建立依赖。新结果仍按原规则判等，等价时返回原值或引用。

## 副作用与调度

### 执行条件

Watch 默认在创建时同步执行一次，`{ defer: true }` 将首次执行推迟到刷新时。此后，调度执行以依赖发生有效变化为条件。主动调用 `watch()` 会立即执行一次并消费已有的待执行任务，即使依赖没有变化。

同一个 Watch 不可重入。从检查依赖到退出清理完成，再次调用它会直接返回。期间收到的变化通知不会为它追加一次执行。写入对其他订阅者照常生效，执行结束后的新变化仍可触发该 Watch。多个 Watch 相互触发时，调用者必须保证更新最终收敛。

### 刷新轮次与顺序

一次 `flushWatches()` 同步推进一轮刷新。没有待执行任务或已经处于刷新期间时，调用直接返回。该重入限制覆盖调度器取消预约和错误报告期间。单独调用 `watch()` 不构成一轮刷新。

**每轮按 Watch 的嵌套深度从浅到深处理，同层的相对顺序不作保证。** 深度由资源归属关系中的祖先 Watch 数量决定，Scope 不增加深度。显式进入 Scope 时，按目标 Scope 的归属确定新 Watch 的深度。这一顺序同样适用于分属不同作用域树的 Watch。

祖先 Watch 优先执行，使其有机会在重建子监听之前清理旧的监听器。若祖先重新执行并释放了原有子 Watch，子 Watch 不再执行。若祖先因依赖未变而跳过回调，仍存活的子 Watch 不受影响。

每一层开始处理时，才确定该层本轮的任务范围。已排队的 Watch 合并重复通知，执行前检查最新输入。新加入的任务若位于更深层，则在本轮处理。位于当前层或更浅层的新任务留到下一轮。本轮已经处理过的 Watch 再次收到通知时同样适用。

下图中，箭头表示执行期间新触发的任务。A 触发更深层的 B，B 在本轮执行。B 触发的 C 与 B 同层，D 比 B 更浅，两者都留到下一轮。下一轮按深度先处理 D，再处理 C。

```mermaid
flowchart LR
    subgraph first["第一轮"]
        A["Watch A · 深度 0"] --> B["Watch B · 深度 1"]
    end
    subgraph second["第二轮"]
        D["Watch D · 深度 0"]
        C["Watch C · 深度 1"]
    end
    B -.->|更浅层| D
    B -.->|同层| C
```

### 调度器的职责

调度器决定何时开始刷新。默认策略将重复请求合并到一个微任务中，每个有效预约只推进一轮。剩余任务由后续微任务处理。手动模式下，调用者负责推进每一轮。任何策略下均可通过 `flushWatches()` 提前刷新。

切换调度器保留待执行任务，不同步执行 Watch，也不中断当前轮次。旧预约失效，剩余任务由新策略接管。重复设置同一调度器对象没有副作用。

自定义调度器的 `schedule(flush)` 必须延后执行并合并同一次刷新前的重复请求。`cancel()` 必须允许重复调用。即使取消后立即重新预约，已取消的回调也不得提前执行新预约的工作。配置方式见 [全局配置](../README.md#全局配置)。

## 异常与恢复

### 失败时的依赖关系

求值或回调抛错不会撤销本次执行中已经建立的依赖。Computed 会缓存计算函数或结果比较函数抛出的原始异常。输入未变时，重复读取会抛出同一异常。相关输入变化后，下一次读取可以重新求值。若失败前没有读取任何依赖，就没有能够触发重试的输入。

普通读取 Computed 时，即使读取以抛出缓存异常结束，外层仍会建立对它的依赖。因此，捕获异常的外层计算或监听仍能观察到后续恢复。校验或求值期间直接或间接再次求值同一个 Computed 会抛出循环依赖错误。

```ts
const input = createSignal(0);
const reciprocal = createComputed(() => {
	const value = input();
	if (value === 0) {
		throw new RangeError("除数为零");
	}
	return 1 / value;
});

const watch = createWatch(() => {
	try {
		console.log(reciprocal());
	} catch (error) {
		console.error(error);
	}
}); // RangeError: 除数为零

watch(); // 输入未变，再次捕获同一个异常对象
input.set(2);
flushWatches(); // 0.5

watch.dispose();
```

### 异常的交付与隔离

直接读取 Computed、主动调用 Watch 或调用 `checkValueEquals` 时，异常直接传给调用者。Signal 普通写入时若比较失败，保留旧值并向写入方抛出原始异常。`.upsert()` 回调抛错时不发出本次完成通知，异常直接传给调用者，已发生的原地修改不会回滚。

Scope 初始化或 Watch 同步首次执行失败时，先释放已经接管的资源并解除已建立的订阅，再向创建者抛出原始异常。

刷新期间，单个 Watch 未捕获的异常由当前错误报告函数接收，其余独立任务继续执行。延迟的首次执行也遵循这一规则，无论刷新由调用者、微任务还是自定义调度器发起。清理期间的异常逐个报告，不中断其他资源的清理，包括初始化失败后的清理。

错误报告函数接收诊断字符串或捕获的原始异常，必须正常返回。
