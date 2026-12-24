import { ConsumerNode } from "./consumer.js";
import { assertOutsideComputed, reactiveNode } from "./context.js";
import { getParentOwner, ResourceOwner } from "./owner.js";
import { enqueueWatch, executeWatch, scheduleWatchFlush, unlinkWatch } from "./watch-scheduler.js";
import type { WatchQueue } from "./watch-scheduler.js";

export { resetWatches } from "./watch-scheduler.js";

/**
 * 可立即执行与释放的响应式监听。
 * 释放后手动调用仍执行一次回调，并在退出时清理本次资源。
 */
export interface Watch {
	(): void;
	/**
	 * 终止监听并释放其资源。可重复调用。
	 */
	dispose(): void;
}

/**
 * 响应式监听的实例选项。
 */
export interface WatchOptions {
	/**
	 * 将首次执行加入刷新队列，默认同步执行。
	 */
	defer?: boolean;
}

/**
 * 创建具有独立资源所有者的响应式监听。有当前所有者时登记为其子资源。
 * 存活时每次实际执行替换上一轮资源并重新收集依赖。
 */
export function createWatch(fn: () => void, options?: WatchOptions): Watch {
	assertOutsideComputed();
	const node = new WatchNode(getParentOwner(), fn);
	const watch = Object.assign(() => executeWatch(node, true), { dispose: () => node.dispose() });
	Object.defineProperty(watch, reactiveNode, { value: node });

	if (options?.defer) {
		enqueueWatch(node);
		scheduleWatchFlush();
	} else {
		try {
			watch();
		} catch (error) {
			node.dispose();
			throw error;
		}
	}

	return watch;
}

/**
 * 存活的 Watch 是活跃订阅的终点，在实际执行前清理上一轮资源。
 */
export class WatchNode extends ConsumerNode<ResourceOwner> {
	public readonly depth: number;
	public queue: WatchQueue | undefined;
	public prevInQueue: WatchNode | undefined;
	public nextInQueue: WatchNode | undefined;
	public executing = false;
	private hasRun = false;

	public constructor(
		parent: ResourceOwner | undefined,
		private readonly callback: () => void,
	) {
		const depth = parent?.childWatchDepth ?? 0;
		super(new ResourceOwner(parent, depth + 1, () => this.dispose()));
		this.depth = depth;
		this.dependencies.setLive(true);
	}

	public override markDirty(): void {
		enqueueWatch(this);
	}

	/**
	 * 首跑或输入版本变化时执行正文。手动调用跳过版本校验。
	 */
	public run(force: boolean): void {
		if (!force && !this.disposed && this.hasRun && !this.dependencies.pollProducersForChange()) {
			return;
		}

		this.owner.cleanup();
		this.dependencies.collect(this.owner, false, this.runCallback, this);
	}

	private runCallback(): void {
		// 正文抛错时，已读输入仍是下一次调度校验的基准。
		this.hasRun = true;
		this.callback();
	}

	protected override onDispose(): void {
		unlinkWatch(this);
	}
}
