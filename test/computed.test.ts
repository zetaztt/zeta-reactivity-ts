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
} from "@zeta/reactivity";

describe("Computed", () => {
	it("evaluates on demand and caches results until a dependency changes", () => {
		const count = createSignal(1);
		const calculate = vi.fn(() => count() * 2);
		const doubled = createComputed(calculate);

		count.set(2);
		expect(calculate).not.toHaveBeenCalled();
		expect(doubled()).toBe(4);
		expect(doubled.peek()).toBe(4);
		expect(calculate).toHaveBeenCalledTimes(1);

		count.set(3);
		expect(calculate).toHaveBeenCalledTimes(1);
		expect(doubled()).toBe(6);
		expect(calculate).toHaveBeenCalledTimes(2);
	});

	it("caches an undefined result with no dependencies", () => {
		const calculate = vi.fn(() => undefined);
		const unused = createSignal(0);
		const result = createComputed(calculate);

		expect(result()).toBeUndefined();
		unused.set(1);
		expect(result()).toBeUndefined();
		expect(calculate).toHaveBeenCalledTimes(1);
	});

	it("updates a chain of computed values when its source changes", () => {
		const count = createSignal(1);
		const doubled = createComputed(() => count() * 2);
		const label = createComputed(() => `Total: ${doubled()}`);

		expect(label()).toBe("Total: 2");
		count.set(3);
		expect(label()).toBe("Total: 6");
	});

	it("tracks the current branch and drops previous dependencies", () => {
		const chooseLeft = createSignal(true);
		const left = createSignal(1);
		const right = createSignal(10);
		const select = vi.fn(() => chooseLeft() ? left() : right());
		const selected = createComputed(select);

		expect(selected()).toBe(1);
		right.set(20);
		expect(selected()).toBe(1);
		expect(select).toHaveBeenCalledTimes(1);

		chooseLeft.set(false);
		expect(selected()).toBe(20);
		left.set(2);
		expect(selected()).toBe(20);
		expect(select).toHaveBeenCalledTimes(2);

		right.set(30);
		expect(selected()).toBe(30);
	});

	it("reads consistent branches of a diamond before and during a Watch flush", () => {
		const source = createSignal(1);
		const left = createComputed(() => source() + 1);
		const right = createComputed(() => source() * 2);
		const pair = createComputed(() => [left(), right()]);
		const seen: number[][] = [];
		reactivityConfig.setWatchScheduler(manualWatchScheduler);
		onTestFinished(() => reactivityConfig.setWatchScheduler(microtaskWatchScheduler));
		const watch = createWatch(() => seen.push(pair()));
		onTestFinished(watch.dispose);

		source.set(2);
		expect(pair.peek()).toEqual([3, 4]);
		expect(seen).toEqual([[2, 2]]);
		flushWatches();
		expect(seen).toEqual([[2, 2], [3, 4]]);

		source.set(3);
		flushWatches();
		expect(seen).toEqual([[2, 2], [3, 4], [4, 6]]);
	});

	describe("equality", () => {
		it("preserves an equal result and skips the dependent Watch body and cleanup", () => {
			const count = createSignal(1);
			const parity = createComputed(() => ({ even: count() % 2 === 0 }), {
				equalsFn: (previous, next) => previous.even === next.even,
			});
			const initial = parity();
			const events: string[] = [];
			reactivityConfig.setWatchScheduler(manualWatchScheduler);
			onTestFinished(() => reactivityConfig.setWatchScheduler(microtaskWatchScheduler));
			const watch = createWatch(() => {
				const label = parity().even ? "even" : "odd";
				events.push(label);
				onCleanup(() => events.push(`cleanup ${label}`));
			});
			onTestFinished(watch.dispose);

			count.set(3);
			flushWatches();
			expect(parity()).toBe(initial);
			expect(events).toEqual(["odd"]);

			count.set(4);
			flushWatches();
			expect(events).toEqual(["odd", "cleanup odd", "even"]);
		});

		it("uses a changed global comparator on the next comparison", () => {
			const previous = reactivityConfig.valueEqualsFn;
			onTestFinished(() => {
				reactivityConfig.valueEqualsFn = previous;
			});
			const source = createSignal(1, Object.is);
			const calculate = vi.fn(() => source());
			const derived = createComputed(calculate);

			expect(derived()).toBe(1);
			reactivityConfig.valueEqualsFn = () => true;
			expect(derived()).toBe(1);
			expect(calculate).toHaveBeenCalledTimes(1);

			source.set(2);
			expect(derived()).toBe(1);
			expect(calculate).toHaveBeenCalledTimes(2);
		});

		it("caches a comparator error until the input changes again", () => {
			const source = createSignal(0);
			const failure = new Error("comparison failed");
			const calculate = vi.fn(() => source());
			const equals = vi.fn((previous: number, next: number) => {
				if (next === 1) {
					throw failure;
				}
				return previous === next;
			});
			const derived = createComputed(calculate, { equalsFn: equals });

			expect(derived()).toBe(0);
			expect(equals).not.toHaveBeenCalled();

			source.set(1);
			expect(derived).toThrow(expect.toSatisfy(error => error === failure));
			expect(derived).toThrow(expect.toSatisfy(error => error === failure));
			expect(calculate).toHaveBeenCalledTimes(2);
			expect(equals).toHaveBeenCalledTimes(1);

			source.set(2);
			expect(derived()).toBe(2);
		});
	});

	describe("errors", () => {
		it("caches the original error and lets a dependent recover after a tracked change", () => {
			const input = createSignal(0);
			const unrelated = createSignal(false);
			const failure = new Error("calculation failed");
			const calculate = vi.fn(() => {
				const value = input();
				if (value === 0) {
					throw failure;
				}
				return value;
			});
			const result = createComputed(calculate);
			const recovered = createComputed(() => {
				try {
					return result();
				} catch (error) {
					return error;
				}
			});

			expect(recovered()).toBe(failure);
			unrelated.set(true);
			expect(result.peek).toThrow(expect.toSatisfy(error => error === failure));
			expect(calculate).toHaveBeenCalledTimes(1);

			input.set(1);
			expect(recovered()).toBe(1);
			expect(calculate).toHaveBeenCalledTimes(2);
		});

		it("keeps an error cached if the calculation has no dependencies", () => {
			const unrelated = createSignal(0);
			const failure = new Error("calculation failed");
			const calculate = vi.fn(() => {
				throw failure;
			});
			const result = createComputed(calculate);

			expect(result).toThrow(expect.toSatisfy(error => error === failure));
			unrelated.set(1);
			expect(result).toThrow(expect.toSatisfy(error => error === failure));
			expect(calculate).toHaveBeenCalledTimes(1);
		});

		it("detects a direct cycle", () => {
			const result = createComputed((): number => result());

			expect(result).toThrow(/循环依赖/);
		});

		it("propagates an indirect cycle error and recovers when the cyclic branch is removed", () => {
			const cyclic = createSignal(false);
			const unrelated = createSignal(false);
			const left = createComputed((): number => right());
			const calculateRight = vi.fn((): number => cyclic() ? left() : 1);
			const right = createComputed(calculateRight);

			expect(left()).toBe(1);
			cyclic.set(true);
			let cycleError: unknown;
			try {
				right();
			} catch (error) {
				cycleError = error;
			}
			expect(cycleError).toBeInstanceOf(Error);
			expect(String(cycleError)).toMatch(/循环依赖/);
			expect(left).toThrow(expect.toSatisfy(error => error === cycleError));

			const callsAfterCycle = calculateRight.mock.calls.length;
			unrelated.set(true);
			expect(left).toThrow(expect.toSatisfy(error => error === cycleError));
			expect(calculateRight).toHaveBeenCalledTimes(callsAfterCycle);

			cyclic.set(false);
			expect(left()).toBe(1);
			expect(right()).toBe(1);
		});
	});

	describe("after scope disposal", () => {
		it("reevaluates on each direct read, including peek", () => {
			const owner = createScope();
			onTestFinished(owner.dispose);
			const calculate = vi.fn(() => ({}));
			const result = runInScope(owner, () => createComputed(calculate));

			expect(result()).toBe(result.peek());
			expect(calculate).toHaveBeenCalledTimes(1);

			owner.dispose();
			expect(result()).not.toBe(result.peek());
			expect(calculate).toHaveBeenCalledTimes(3);
		});

		it("invalidates its consumers and leaves a Computed created during evaluation usable", () => {
			const source = createSignal(1);
			const owner = createScope();
			const parent = runInScope(owner, () => createComputed(() => {
				const offset = source();
				return createComputed(() => offset + source());
			}));
			const firstChild = parent();
			const derived = createComputed(() => parent()());
			const seen: number[] = [];
			reactivityConfig.setWatchScheduler(manualWatchScheduler);
			onTestFinished(() => reactivityConfig.setWatchScheduler(microtaskWatchScheduler));
			onTestFinished(owner.dispose);
			const watch = createWatch(() => seen.push(parent()()));
			onTestFinished(watch.dispose);

			expect(derived()).toBe(2);
			expect(firstChild()).toBe(2);
			owner.dispose();
			expect(derived()).toBe(2);
			flushWatches();
			expect(seen).toEqual([2, 2]);

			source.set(2);
			flushWatches();
			expect(seen).toEqual([2, 2, 4]);
			expect(firstChild()).toBe(3);
			expect(derived()).toBe(4);
		});
	});
});
