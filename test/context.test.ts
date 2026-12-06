import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
	createComputed,
	createScope,
	createSignal,
	createWatch,
	flushWatches,
	manualWatchScheduler,
	microtaskWatchScheduler,
	onCleanup,
	reactivityConfig,
	runInScope,
	untracked,
	untrackedApply,
} from "@zeta/reactivity";

describe("peek", () => {
	it("reads the current Signal value without subscribing the enclosing Computed", () => {
		const count = createSignal(1);
		const refresh = createSignal(0);
		const snapshot = createComputed(() => refresh() + count.peek());

		expect(snapshot()).toBe(1);
		count.set(2);
		expect(count.peek()).toBe(2);
		expect(snapshot()).toBe(1);
		refresh.set(10);
		expect(snapshot()).toBe(12);
	});

	it("keeps the peeked Computed's dependencies without subscribing the enclosing Computed", () => {
		const count = createSignal(1);
		const refresh = createSignal(0);
		const doubled = createComputed(() => count() * 2);
		const snapshot = createComputed(() => refresh() + doubled.peek());

		expect(snapshot()).toBe(2);
		count.set(2);
		expect(snapshot()).toBe(2);
		expect(doubled.peek()).toBe(4);
		refresh.set(10);
		expect(snapshot()).toBe(14);
	});
});

describe("untracked", () => {
	it("lets a Watch read the latest value of a Computed without subscribing to it", () => {
		const count = createSignal(1);
		const refresh = createSignal(0);
		const doubled = createComputed(() => count() * 2);
		const seen: number[] = [];
		reactivityConfig.setWatchScheduler(manualWatchScheduler);
		onTestFinished(() => reactivityConfig.setWatchScheduler(microtaskWatchScheduler));
		const watch = createWatch(() => seen.push(refresh() + untracked(doubled)));
		onTestFinished(watch.dispose);

		expect(seen).toEqual([2]);
		count.set(2);
		flushWatches();
		expect(seen).toEqual([2]);

		refresh.set(10);
		flushWatches();
		expect(seen).toEqual([2, 14]);
	});

	it("restores dependency tracking after its callback throws", () => {
		const ignored = createSignal(0);
		const count = createSignal(1);
		const failure = new Error("untracked callback failed");
		const calculate = vi.fn(() => {
			expect(() => untracked(() => {
				ignored();
				throw failure;
			})).toThrow(expect.toSatisfy(error => error === failure));
			return count();
		});
		const result = createComputed(calculate);
		expect(result()).toBe(1);

		ignored.set(2);
		expect(result()).toBe(1);
		expect(calculate).toHaveBeenCalledOnce();

		count.set(3);
		expect(result()).toBe(3);
	});

	it("isolates the enclosing Scope and restores it after the callback", () => {
		const previousReportError = reactivityConfig.reportError;
		const reportError = vi.fn();
		reactivityConfig.reportError = reportError;
		onTestFinished(() => {
			reactivityConfig.reportError = previousReportError;
		});
		const scope = createScope();
		onTestFinished(scope.dispose);
		const ignoredCleanup = vi.fn();
		const ownedCleanup = vi.fn();
		const failure = new Error("untracked callback failed");

		runInScope(scope, () => {
			expect(() => untracked(() => {
				onCleanup(ignoredCleanup);
				runInScope(scope, () => onCleanup(ownedCleanup));
				throw failure;
			})).toThrow(expect.toSatisfy(error => error === failure));
			onCleanup(ownedCleanup);
		});
		expect(reportError).toHaveBeenCalledOnce();

		scope.dispose();
		expect(ignoredCleanup).not.toHaveBeenCalled();
		expect(ownedCleanup).toHaveBeenCalledTimes(2);
	});

	it("passes the receiver and arguments through untrackedApply", () => {
		const receiver = { base: 1 };
		function sum(this: typeof receiver, left: number, right: number) {
			return this.base + left + right;
		}

		expect(untrackedApply(sum, receiver, 2, 3)).toBe(6);
	});
});

describe("while a Computed is evaluating", () => {
	it("rejects direct Scope and Watch creation and cleanup registration", () => {
		const result = createComputed(() => {
			expect(() => createScope().dispose()).toThrow(/Computed/);
			expect(() => createWatch(() => {}).dispose()).toThrow(/Computed/);
			expect(() => onCleanup(() => {})).toThrow(/Computed/);
			return 1;
		});

		expect(result()).toBe(1);
	});

	it("does not track a comparator's reads in either the Computed or its consumer", () => {
		const source = createSignal(10);
		const tolerance = createSignal(5);
		const limit = createComputed(() => tolerance() * 2);
		const equals = vi.fn((previous: number, next: number) => Math.abs(previous - next) < limit());
		const value = createComputed(source, { equalsFn: equals });
		const format = vi.fn(() => `Value: ${value()}`);
		const label = createComputed(format);
		expect(label()).toBe("Value: 10");
		source.set(15);
		expect(label()).toBe("Value: 10");

		tolerance.set(1);
		expect(label()).toBe("Value: 10");
		expect(format).toHaveBeenCalledTimes(1);
		expect(equals).toHaveBeenCalledTimes(1);
		expect(limit()).toBe(2);

		source.set(16);
		expect(label()).toBe("Value: 16");
	});

	it("allows resource creation in a comparator and honors an explicitly chosen Scope", () => {
		const previousReportError = reactivityConfig.reportError;
		const reportError = vi.fn();
		reactivityConfig.reportError = reportError;
		onTestFinished(() => {
			reactivityConfig.reportError = previousReportError;
		});
		const scope = createScope();
		onTestFinished(scope.dispose);
		const cleanup = vi.fn();
		const source = createSignal(0);
		const result = createComputed(source, {
			equalsFn: () => {
				createScope().dispose();
				createWatch(() => {}).dispose();
				onCleanup(cleanup);
				runInScope(scope, () => onCleanup(cleanup));
				return false;
			},
		});
		expect(result()).toBe(0);
		source.set(1);
		expect(result()).toBe(1);
		expect(reportError).toHaveBeenCalledOnce();

		scope.dispose();
		expect(cleanup).toHaveBeenCalledOnce();
	});
});
