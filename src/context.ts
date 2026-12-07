import { reactivityConfig } from "./config.js";
import type { Dependencies } from "./dependencies.js";
import type { ResourceOwner } from "./owner.js";

/**
 * 可调用句柄保存内部响应式节点时使用的属性键。
 */
export const reactiveNode = Symbol("reactiveNode");

export let activeDependencies: Dependencies | undefined;
export let activeOwner: ResourceOwner | undefined;
let inComputedEvaluation = false;

/**
 * 拦截 Computed 求值中需要显式资源归属的入口。
 */
export function assertOutsideComputed(): void {
	if (inComputedEvaluation) {
		throw new Error("Computed 求值中不能直接创建 Scope、Watch 或调用 onCleanup。");
	}
}

/**
 * 在指定上下文中执行同步回调，进入时报告释放诊断，退出时恢复外层上下文。
 */
export function tracked<This, Args extends unknown[], R>(
	dependencies: Dependencies | undefined,
	owner: ResourceOwner | undefined,
	computedEvaluation: boolean,
	fn: (this: This, ...args: Args) => R,
	thisArg: This,
	...args: Args
): R {
	const previousDependencies = activeDependencies;
	const previousOwner = activeOwner;
	const previousComputedEvaluation = inComputedEvaluation;
	owner?.enter();
	activeDependencies = dependencies;
	activeOwner = owner;
	inComputedEvaluation = computedEvaluation;
	try {
		if (owner?.closed) {
			reactivityConfig.reportError("Entering a disposed Scope or Watch context.");
		}
		if (computedEvaluation && dependencies?.consumer.disposed) {
			reactivityConfig.reportError("Reading from a disposed Computed.");
		}
		return fn.apply(thisArg, args);
	} finally {
		activeDependencies = previousDependencies;
		activeOwner = previousOwner;
		inComputedEvaluation = previousComputedEvaluation;
		owner?.exit();
	}
}

/**
 * 按顶层规则执行同步回调，隔离外层依赖、资源所有权和 Computed 求值上下文。
 */
export function untracked<Args extends unknown[], R>(fn: (...args: Args) => R, ...args: Args): R {
	return untrackedApply(fn, undefined, ...args);
}

/**
 * 使用指定的 this 执行 untracked 调用。
 */
export function untrackedApply<This, Args extends unknown[], R>(
	fn: (this: This, ...args: Args) => R,
	thisArg: This,
	...args: Args
): R {
	return tracked(undefined, undefined, false, fn, thisArg, ...args);
}
