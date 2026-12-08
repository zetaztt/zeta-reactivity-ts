import type { WatchScheduler } from "./watch-scheduler.js";

// 源码仅加载 ES2022 类型，由宿主提供这个全局 API。
declare function queueMicrotask(callback: () => void): void;

let scheduled: object | undefined;

/**
 * 将重复的 Watch 刷新请求合并到一个微任务中。
 */
export const microtaskWatchScheduler: WatchScheduler = {
	schedule(flush) {
		if (scheduled) {
			return;
		}

		// 取消后再次调度时，旧微任务不能提前执行新一轮刷新。
		const token = {};
		scheduled = token;
		queueMicrotask(() => {
			if (scheduled === token) {
				scheduled = undefined;
				flush();
			}
		});
	},

	cancel() {
		scheduled = undefined;
	},
};
