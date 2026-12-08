import { valueEqualsFn } from "./config.js";
import { untracked } from "./context.js";

/**
 * 判断两个非空值是否等价。参数依次为当前值、新值。
 * 比较函数必须无副作用，调用方不得依赖其调用次数或时机。
 */
export type ValueEqualsFn<T> = (oldValue: NonNullable<T>, newValue: NonNullable<T>) => boolean;

/**
 * 先比较值的标识，再用实例或全局比较函数判断两个非空值是否等价。
 * 执行比较函数时隔离外层依赖收集和资源所有权。
 * 比较函数遵循 {@link ValueEqualsFn} 的约定。
 */
export function checkValueEquals<T>(oldValue: T, newValue: T, equalsFn?: ValueEqualsFn<T>): boolean {
	if (Object.is(oldValue, newValue)) {
		return true;
	}

	if (oldValue == null || newValue == null) {
		return false;
	}

	const compare = equalsFn ?? valueEqualsFn;
	if (compare === Object.is) {
		return false;
	}
	return untracked(compare, oldValue, newValue);
}
