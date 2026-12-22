import { reportError } from "./config.js";
import { untracked } from "./context.js";
import { microtaskWatchScheduler } from "./microtask.js";
import type { WatchNode } from "./watch.js";

/**
 * 决定何时执行一轮待刷新的 Watch。
 */
export interface WatchScheduler {
	/**
	 * 安排稍后执行 flush。同一次刷新前的重复请求应合并。
	 */
	schedule(flush: () => void): void;
	/**
	 * 使已安排的刷新回调失效。可重复调用。
	 */
	cancel(): void;
}

/**
 * 将待执行的 Watch 留给调用方通过 flushWatches() 显式刷新。
 */
const manualWatchScheduler: WatchScheduler = {
	schedule() {},
	cancel() {},
};

// 队列每次安排或取消刷新时都读取当前实例。
let flushScheduler = microtaskWatchScheduler;

/**
 * 同一深度的 Watch 队列，按入队顺序处理。
 */
export interface WatchQueue {
	head: WatchNode | undefined;
	tail: WatchNode | undefined;
}

const pendingQueuesByDepth = new Map<number, WatchQueue>();
// 与映射的键一一对应，按升序保留到 resetWatches()。
const depths: number[] = [];
// 处理某层时持有该层的执行队列，空闲时作为下一次交换的空队列。
let currentQueue: WatchQueue = { head: undefined, tail: undefined };
let isFlushing = false;

/**
 * 取消旧调度对象安排的刷新，由新对象接管队列中待刷新的 Watch。
 * 省略调度对象或传入空值时，待办由调用方显式刷新。
 */
export function setWatchScheduler(scheduler?: WatchScheduler | null): void {
	const nextScheduler = scheduler ?? manualWatchScheduler;
	if (nextScheduler === flushScheduler) {
		return;
	}

	flushScheduler.cancel();
	flushScheduler = nextScheduler;
	scheduleWatchFlush();
}

export function enqueueWatch(watch: WatchNode): void {
	// Watch 执行前已摘链，仍要吸收执行期间的通知。
	if (watch.executing || watch.queue) {
		return;
	}

	const depth = watch.depth;
	let queue = pendingQueuesByDepth.get(depth);
	if (!queue) {
		queue = { head: undefined, tail: undefined };
		pendingQueuesByDepth.set(depth, queue);
		let index = depths.length;
		while (index > 0 && depths[index - 1] > depth) {
			index--;
		}
		depths.splice(index, 0, depth);
	}

	watch.queue = queue;
	watch.prevInQueue = queue.tail;
	if (queue.tail) {
		queue.tail.nextInQueue = watch;
	} else {
		queue.head = watch;
	}
	queue.tail = watch;
}

export function unlinkWatch(watch: WatchNode): void {
	const queue = watch.queue;
	if (!queue) {
		return;
	}

	if (watch.prevInQueue) {
		watch.prevInQueue.nextInQueue = watch.nextInQueue;
	} else {
		queue.head = watch.nextInQueue;
	}
	if (watch.nextInQueue) {
		watch.nextInQueue.prevInQueue = watch.prevInQueue;
	} else {
		queue.tail = watch.prevInQueue;
	}
	watch.queue = watch.prevInQueue = watch.nextInQueue = undefined;
}

/**
 * 开始执行时先消费待办，直到退出清理结束都防止重入并吸收自身通知。
 * @param force 为 true 时跳过版本校验，执行一次正文。
 */
export function executeWatch(watch: WatchNode, force: boolean): void {
	if (watch.executing) {
		return;
	}

	watch.executing = true;
	try {
		unlinkWatch(watch);
		watch.run(force);
	} finally {
		watch.executing = false;
	}
}

function clearQueue(queue: WatchQueue): void {
	while (queue.head) {
		unlinkWatch(queue.head);
	}
}

// 测试可清空共享队列，已有 Watch 的输入订阅保持有效。
export function resetWatches(): void {
	flushScheduler.cancel();
	for (const queue of pendingQueuesByDepth.values()) {
		clearQueue(queue);
	}
	pendingQueuesByDepth.clear();
	depths.length = 0;
	clearQueue(currentQueue);
}

function hasPendingWatches(): boolean {
	for (const queue of pendingQueuesByDepth.values()) {
		if (queue.head) {
			return true;
		}
	}
	return false;
}

/**
 * 刷新现在待执行的一轮 Watch，并逐个报告错误。
 * 按资源所有权深度由浅到深执行，同一深度的相对顺序由实现决定。
 * 刷新期间新增的更深层待办在本轮处理，同层和更浅层的新增待办留到下一轮。
 * 嵌套调用不执行。
 */
export function flushWatches(): void {
	if (isFlushing || !hasPendingWatches()) {
		return;
	}

	isFlushing = true;
	try {
		flushScheduler.cancel();
		let lastDepth = -1;
		for (const depth of depths) {
			// 插入更浅的深度会让当前项后移，遍历时只向更深层推进。
			if (depth <= lastDepth) {
				continue;
			}
			const queue = pendingQueuesByDepth.get(depth)!;
			if (!queue.head) {
				continue;
			}
			lastDepth = depth;

			// 用上一层已清空的队列接收下轮待办，当前节点仍指向原队列。
			pendingQueuesByDepth.set(depth, currentQueue);
			currentQueue = queue;
			while (queue.head) {
				try {
					executeWatch(queue.head, false);
				} catch (error) {
					untracked(reportError, error);
				}
			}
		}
	} finally {
		// 错误处理器抛出时仍需解除已摘下队列中剩余节点的引用。
		clearQueue(currentQueue);
		isFlushing = false;
		scheduleWatchFlush();
	}
}

export function scheduleWatchFlush(): void {
	if (isFlushing || !hasPendingWatches()) {
		return;
	}

	flushScheduler.schedule(flushWatches);
}
