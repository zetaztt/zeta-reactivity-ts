import { assertOutsideComputed, runInContext } from "./context.js";
import { getParentOwner, ResourceOwner } from "./owner.js";

const scopeOwner = Symbol("scopeOwner");

/**
 * 管理一组响应式资源的作用域。
 */
export interface Scope {
	readonly [scopeOwner]: ResourceOwner;
	/**
	 * 释放作用域管理的资源。可重复调用。
	 */
	dispose(): void;
}

function getScopeOwner(scope: Scope): ResourceOwner {
	if (typeof scope === "object" && scope !== null && Object.hasOwn(scope, scopeOwner)) {
		const owner = scope[scopeOwner];
		if (owner instanceof ResourceOwner) {
			return owner;
		}
	}
	throw new Error("runInScope 需要由 createScope 创建的 Scope。");
}

/**
 * 创建作用域，并在其中同步执行可选的初始化函数。
 * 初始化失败时释放已注册的资源并重新抛出错误。
 */
export function createScope(): Scope;
export function createScope(fn: (scope: Scope) => void): Scope;
export function createScope(fn?: (scope: Scope) => void): Scope {
	assertOutsideComputed();
	const parent = getParentOwner();
	const dispose = () => owner.close();
	const owner = new ResourceOwner(parent, parent?.childWatchDepth ?? 0, dispose);
	const scope: Scope = { [scopeOwner]: owner, dispose };
	Object.defineProperty(scope, scopeOwner, { enumerable: false, writable: false, configurable: false });

	if (fn) {
		try {
			runInScope(scope, fn, scope);
		} catch (error) {
			scope.dispose();
			throw error;
		}
	}

	return scope;
}

/**
 * 使用指定 Scope 作为同步调用的资源所有者。
 * 异步回调可在需要时显式重新进入作用域。
 * 进入已释放的 Scope 会警告，并在同步调用退出时清理本次资源。
 */
export function runInScope<Args extends unknown[], R>(scope: Scope, fn: (...args: Args) => R, ...args: Args): R {
	return runInContext(undefined, getScopeOwner(scope), false, fn, undefined, args);
}

/**
 * 使用指定的 this 执行 runInScope 调用。
 */
export function runInScopeApply<This, Args extends unknown[], R>(
	scope: Scope,
	fn: (this: This, ...args: Args) => R,
	thisArg: This,
	...args: Args
): R {
	return runInContext(undefined, getScopeOwner(scope), false, fn, thisArg, args);
}
