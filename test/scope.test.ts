import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
	createScope,
	createSignal,
	createWatch,
	flushWatches,
	onCleanup,
	reactivityConfig,
	runInScope,
	runInScopeApply,
} from "@zeta/reactivity";
import type { Scope } from "@zeta/reactivity";

describe("Scope", () => {
	it("passes the receiver and arguments through runInScopeApply", () => {
		const scope = createScope();
		onTestFinished(scope.dispose);
		const receiver = { base: 1 };
		function sum(this: typeof receiver, left: number, right: number) {
			return this.base + left + right;
		}

		expect(runInScopeApply(scope, sum, receiver, 2, 3)).toBe(6);
	});

	it("restores the outer Scope when an inner callback throws", () => {
		const outer = createScope();
		const inner = createScope();
		onTestFinished(outer.dispose);
		onTestFinished(inner.dispose);
		const innerCleanup = vi.fn();
		const outerCleanup = vi.fn();
		const failure = new Error("scope callback failed");

		runInScope(outer, () => {
			expect(() => runInScope(inner, () => {
				onCleanup(innerCleanup);
				throw failure;
			})).toThrow(expect.toSatisfy(error => error === failure));
			onCleanup(outerCleanup);
		});

		inner.dispose();
		expect(innerCleanup).toHaveBeenCalledOnce();
		expect(outerCleanup).not.toHaveBeenCalled();
		outer.dispose();
		expect(outerCleanup).toHaveBeenCalledOnce();
	});

	it("requires explicit reentry to register cleanup after await", async () => {
		const previousReportError = reactivityConfig.reportError;
		const reportError = vi.fn();
		reactivityConfig.reportError = reportError;
		onTestFinished(() => {
			reactivityConfig.reportError = previousReportError;
		});
		const scope = createScope();
		onTestFinished(scope.dispose);
		const ownedCleanup = vi.fn();
		const outsideCleanup = vi.fn();

		await runInScope(scope, async () => {
			onCleanup(ownedCleanup);
			await Promise.resolve();
			onCleanup(outsideCleanup);
			runInScope(scope, () => onCleanup(ownedCleanup));
		});
		expect(reportError).toHaveBeenCalledOnce();

		scope.dispose();
		scope.dispose();
		expect(ownedCleanup).toHaveBeenCalledTimes(2);
		expect(outsideCleanup).not.toHaveBeenCalled();
	});

	it("cleans up partial initialization before rethrowing the original error", () => {
		const previousReportError = reactivityConfig.reportError;
		const reportError = vi.fn();
		reactivityConfig.reportError = reportError;
		onTestFinished(() => {
			reactivityConfig.reportError = previousReportError;
		});
		const initError = new Error("scope initialization");
		const cleanupError = new Error("scope cleanup");
		const childError = new Error("child cleanup");
		const count = createSignal(0);
		const run = vi.fn(() => count());
		let initializedScope: Scope | undefined;

		expect(() => createScope(scope => {
			initializedScope = scope;
			onTestFinished(scope.dispose);
			onCleanup(() => {
				throw cleanupError;
			});
			createScope(() => {
				onCleanup(() => {
					throw childError;
				});
				createWatch(run);
			});
			throw initError;
		})).toThrow(expect.toSatisfy(error => error === initError));
		expect(reportError).toHaveBeenCalledTimes(2);
		expect(reportError.mock.calls[0][0]).toBe(cleanupError);
		expect(reportError.mock.calls[1][0]).toBe(childError);

		count.set(1);
		flushWatches();
		expect(run).toHaveBeenCalledOnce();
		expect(initializedScope).toBeDefined();
		expect(runInScope(initializedScope!, () => 1)).toBe(1);
	});
});
