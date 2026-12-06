import type { WatchScheduler } from "./watch-scheduler.js";

const microtask = Promise.resolve();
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
		void microtask.then(() => {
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
