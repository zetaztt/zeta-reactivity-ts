import { ConsumerNode } from "./consumer.js";
import { reactivityConfig } from "./config.js";
import { activeDependencies, reactiveNode, untracked } from "./context.js";
import { checkValueEquals } from "./equality.js";
import type { ValueEqualsFn } from "./equality.js";
import { getParentOwner } from "./owner.js";
import type { ResourceLink } from "./owner.js";
import { consumerReplayNotification, epoch, producerChanged } from "./producer.js";
import type { ProducerNode } from "./producer.js";
import {
	producerAddLiveConsumer,
	producerClearConsumerLinks,
	producerRemoveLiveConsumerLinks,
	ReactiveLink,
} from "./reactive-link.js";
import type { ReactiveLinkList } from "./reactive-link.js";

/**
 * 惰性求值并缓存结果的响应式计算。
 */
export interface Computed<T> {
	(): T;
	/**
	 * 读取最新结果，跳过外层依赖收集。
	 */
	peek(): T;
}

/**
 * 响应式计算的实例选项。
 */
export interface ComputedOptions<T> {
	/**
	 * 判断成功求得的值是否与上次成功缓存的值等价。
	 * 比较函数遵循 {@link ValueEqualsFn} 的约定。
	 */
	equalsFn?: ValueEqualsFn<T>;
}

type Result<T> = { ok: true; value: T } | { ok: false; error: unknown };

function unwrapResult<T>(result: Result<T>): T {
	if (!result.ok) {
		throw result.error;
	}
	return result.value;
}

/**
 * 创建按需更新的计算。存活时收集实际读取的依赖，结果与错误均会缓存。
 * 求值函数必须无副作用，调用方不得依赖其执行次数或时机。
 */
export function createComputed<T>(computation: () => T, options?: ComputedOptions<T>): Computed<T> {
	const node = new ComputedNode(computation, options);
	const get = () => node.get();
	const computed = Object.assign(get, { peek: () => untracked(get) });
	return Object.defineProperty(computed, reactiveNode, { value: node });
}

/**
 * 既是收集依赖的计算节点，也是发布派生值的生产者节点。
 */
class ComputedNode<T> extends ConsumerNode<undefined> implements ProducerNode {
	public version = 0;
	public readonly consumers: ReactiveLinkList = { head: undefined, tail: undefined };
	// 释放时保留最后的缓存，让已开始的读取仍能取得本轮结果。
	private result?: Result<T>;
	private dirty = true;
	private lastCheckedEpoch = 0;
	private refreshing = false;
	private warnedDisposed = false;
	private registration?: ResourceLink;

	public constructor(
		private readonly computation: () => T,
		private readonly options?: ComputedOptions<T>,
	) {
		super(undefined);
		this.registration = getParentOwner()?.register(() => this.dispose());
	}

	/**
	 * 为活跃消费者准备订阅，刷新后登记外层依赖并返回值或抛出缓存的异常。
	 */
	public get(): T {
		let link: ReactiveLink | undefined;
		let isPending = false;
		// 只清理本次挂接且尚未登记的反向边。
		let hasPendingAttachment = false;

		try {
			// 由 updateValue 报告循环依赖，避免给失败的重入挂临时边。
			if (!this.refreshing && !this.disposed && activeDependencies && !activeDependencies.consumer.disposed) {
				link = activeDependencies.findReusableProducerLink(this);
				if (!link) {
					link = new ReactiveLink(this, activeDependencies.consumer, undefined);
					isPending = true;
					if (activeDependencies.isLive) {
						producerAddLiveConsumer(link);
						hasPendingAttachment = true;
					}
				}
			}
			this.updateValue();

			// 先取得最新版本，再登记外层依赖。缓存了错误的结果也需要被观察。
			if (!this.disposed && activeDependencies && !activeDependencies.consumer.disposed) {
				if (isPending) {
					// 临时边尚未接入输入链，消费者的冷热切换不会自动挂摘它。
					if (activeDependencies.isLive && !hasPendingAttachment) {
						producerAddLiveConsumer(link!);
					} else if (!activeDependencies.isLive && hasPendingAttachment) {
						// 在登记连接输入后缀之前摘除临时反向边，避免连带摘掉后续输入。
						producerRemoveLiveConsumerLinks(link);
					}
				}
				activeDependencies.recordProducerRead(link!, isPending);
				hasPendingAttachment = false;

				if (activeDependencies.isLive && this.dirty) {
					consumerReplayNotification(activeDependencies.consumer, this.lastNotifiedEpoch);
				}
			}
		} finally {
			if (hasPendingAttachment) {
				producerRemoveLiveConsumerLinks(link);
			}
		}

		return unwrapResult(this.result!);
	}

	public setLive(live: boolean): ReactiveLink | undefined {
		if (live === this.dependencies.isLive) {
			return;
		}

		// 恢复订阅后，仍须检查冷期间错过的写入。
		if (live && this.lastCheckedEpoch !== epoch) {
			this.dirty = true;
		}
		return this.dependencies.setLive(live);
	}

	public updateValue(): void {
		if (this.refreshing) {
			throw new Error("检测到 Computed 的循环依赖。");
		}

		this.refreshing = true;
		try {
			const epochAtStart = epoch;
			const notifiedAtStart = this.lastNotifiedEpoch;
			if (!this.disposed
				&& this.lastCheckedEpoch !== 0
				&& !this.dirty
				&& (this.dependencies.isLive || this.lastCheckedEpoch === epochAtStart)) {
				return;
			}

			if (this.disposed || this.lastCheckedEpoch === 0 || this.dependencies.pollProducersForChange()) {
				this.dependencies.collect(undefined, true, this.recomputeValue, this);
			}

			if (this.disposed) {
				return;
			}
			this.lastCheckedEpoch = epoch;
			// 冷节点可能错过写入，仍以刷新开始时的 Epoch 为校验基准。
			this.dirty = this.lastNotifiedEpoch !== notifiedAtStart
				|| (!this.dependencies.isLive && epoch !== epochAtStart);
		} finally {
			this.refreshing = false;
		}
	}

	public override markDirty(): void {
		this.dirty = true;
	}

	private recomputeValue(): void {
		const previous = this.result;
		let result: Result<T>;
		try {
			if (this.disposed && reactivityConfig.devMode && !this.warnedDisposed) {
				this.warnedDisposed = true;
				reactivityConfig.reportError("读取了已释放的 Computed。");
			}
			const value = this.computation();
			if (previous?.ok && checkValueEquals(previous.value, value, this.options?.equalsFn)) {
				return;
			}
			result = { ok: true, value };
		} catch (error) {
			if (previous?.ok === false && Object.is(previous.error, error)) {
				return;
			}
			result = { ok: false, error };
		}
		this.result = result;
		if (!this.disposed) {
			this.version++;
		}
	}

	protected override onDispose(): void {
		// 先通知活跃消费者，冷输入也能通过版本发现释放。
		try {
			producerChanged(this);
		} finally {
			producerClearConsumerLinks(this);
			this.registration?.remove();
			this.registration = undefined;
		}
	}
}
