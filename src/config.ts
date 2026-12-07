import type { ValueEqualsFn } from "./equality.js";
import { setWatchScheduler } from "./watch-scheduler.js";
import type { WatchScheduler } from "./watch-scheduler.js";

declare const console: {
	error(error: unknown): void;
};

export let reportError: (error: unknown) => void = console.error;
export let valueEqualsFn: ValueEqualsFn<unknown> = Object.is;

/**
 * 全局响应式配置。
 */
export interface ReactivityConfig {
	/**
	 * 保留的配置字段，默认为 false，当前仅保存设定值。
	 */
	devMode: boolean;
	/**
	 * 指定 Watch 的刷新调度对象。初始使用微任务，传入空值时改为手动刷新。
	 * 替换后由新策略接管待刷新工作。
	 */
	setWatchScheduler(scheduler?: WatchScheduler | null): void;
	/**
	 * 设置报告运行时诊断和捕获异常的函数，传入空值时使用 console.error。
	 * 处理函数应正常返回。
	 */
	setReportError(handler?: ((error: unknown) => void) | null): void;
	/**
	 * 设置默认值比较函数，传入空值时使用 Object.is。
	 * 修改后从下一次实际比较开始生效。
	 * 比较函数遵循 {@link ValueEqualsFn} 的约定。
	 */
	setValueEqualsFn(equalsFn?: ValueEqualsFn<unknown> | null): void;
}

/**
 * 全局响应式配置。
 */
export const reactivityConfig: ReactivityConfig = {
	devMode: false,
	// 调度模块也依赖配置，函数声明在模块初始化前就可绑定。
	setWatchScheduler,
	setReportError(handler) {
		reportError = handler ?? console.error;
	},
	setValueEqualsFn(equalsFn) {
		valueEqualsFn = equalsFn ?? Object.is;
	},
};
