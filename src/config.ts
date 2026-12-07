import type { ValueEqualsFn } from "./equality.js";
import { setWatchScheduler } from "./watch-scheduler.js";
import type { WatchScheduler } from "./watch-scheduler.js";

declare const console: {
	error(error: unknown): void;
};

/**
 * 全局响应式配置。
 */
export interface ReactivityConfig {
	/**
	 * 保留的配置字段，默认为 false，当前仅保存设定值。
	 */
	devMode: boolean;
	/**
	 * 指定 Watch 的刷新调度对象，默认使用微任务。替换后由新对象接管待刷新工作。
	 */
	setWatchScheduler(scheduler: WatchScheduler): void;
	/**
	 * 接收运行时诊断消息和调度或清理捕获的原始异常。处理函数应正常返回。
	 */
	reportError: (error: unknown) => void;
	/**
	 * 默认的值比较函数。修改后从下一次实际比较开始生效。
	 * 比较函数遵循 {@link ValueEqualsFn} 的约定。
	 */
	valueEqualsFn: ValueEqualsFn<unknown>;
}

/**
 * 全局响应式配置。
 */
export const reactivityConfig: ReactivityConfig = {
	devMode: false,
	// 调度模块也依赖配置，函数声明在模块初始化前就可绑定。
	setWatchScheduler,
	reportError: console.error,
	valueEqualsFn: Object.is,
};
