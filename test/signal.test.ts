import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
	checkValueEquals,
	createComputed,
	createSignal,
	createWatch,
	flushWatches,
	manualWatchScheduler,
	microtaskWatchScheduler,
	reactivityConfig,
} from "@zeta/reactivity";

describe("Signal", () => {
	it("reads the value written through set or value", () => {
		const count = createSignal(0);
		expect(count()).toBe(0);

		count.set(1);
		expect(count.value).toBe(1);

		count.value = 2;
		expect(count()).toBe(2);
		expect(count.peek()).toBe(2);
	});

	it("keeps the original reference when a custom comparator considers the new value equal", () => {
		const original = { count: 1 };
		const value = createSignal(original, (previous, next) => previous.count === next.count);

		value.value = { count: 1 };
		expect(value()).toBe(original);

		const next = { count: 2 };
		value.set(next);
		expect(value()).toBe(next);
	});

	it("does not recompute a dependent when an equal value is written", () => {
		const name = createSignal("Ada", (previous, next) => previous.length === next.length);
		const formatName = vi.fn(() => name().toUpperCase());
		const label = createComputed(formatName);

		expect(label()).toBe("ADA");

		name.set("Bob");
		expect(label()).toBe("ADA");
		expect(formatName).toHaveBeenCalledTimes(1);

		name.set("Grace");
		expect(label()).toBe("GRACE");
	});

	it("bypasses the custom comparator when either value is nullish", () => {
		const equals = vi.fn((previous: number, next: number) => previous === next);
		const value = createSignal<number | null | undefined>(1, equals);

		value.set(2);
		value.set(null);
		expect(value()).toBeNull();
		value.set(undefined);
		expect(value()).toBeUndefined();
		value.set(3);
		expect(value()).toBe(3);

		expect(equals.mock.calls).toEqual([[1, 2]]);
	});

	it("uses the current global comparator for an existing Signal", () => {
		const previous = reactivityConfig.valueEqualsFn;
		onTestFinished(() => {
			reactivityConfig.valueEqualsFn = previous;
		});
		const value = createSignal(1);

		reactivityConfig.valueEqualsFn = () => true;
		value.set(2);
		expect(value()).toBe(1);
	});

	it("keeps the old value and propagates the original comparator error", () => {
		const failure = new Error("comparison failed");
		const value = createSignal(1, () => {
			throw failure;
		});

		expect(() => value.set(2)).toThrow(expect.toSatisfy(error => error === failure));
		expect(value()).toBe(1);
	});

	describe("upsert", () => {
		it("notifies a Watch about an in-place change and keeps the original object", () => {
			const original = { count: 0 };
			const state = createSignal(original);
			const seen: number[] = [];
			reactivityConfig.setWatchScheduler(manualWatchScheduler);
			onTestFinished(() => reactivityConfig.setWatchScheduler(microtaskWatchScheduler));
			const watch = createWatch(() => seen.push(state.value.count));
			onTestFinished(watch.dispose);

			const result = state.upsert(current => {
				current.count = 1;
				return { count: 2 };
			});
			expect(result).toBe(original);
			expect(state()).toBe(original);
			expect(seen).toEqual([0]);

			flushWatches();
			expect(seen).toEqual([0, 1]);
		});

		it("propagates a mutation error without notifying a Watch or rolling back the change", () => {
			const state = createSignal({ count: 0 });
			const seen: number[] = [];
			const failure = new Error("incomplete mutation");
			reactivityConfig.setWatchScheduler(manualWatchScheduler);
			onTestFinished(() => reactivityConfig.setWatchScheduler(microtaskWatchScheduler));
			const watch = createWatch(() => seen.push(state.value.count));
			onTestFinished(watch.dispose);

			expect(() => state.upsert(current => {
				current.count = 1;
				throw failure;
			})).toThrow(expect.toSatisfy(error => error === failure));
			expect(state.peek().count).toBe(1);

			flushWatches();
			expect(seen).toEqual([0]);
		});
	});
});

describe("checkValueEquals", () => {
	it("uses Object.is before consulting a custom comparator", () => {
		const equals = vi.fn(() => false);

		expect(checkValueEquals(NaN, NaN, equals)).toBe(true);
		expect(equals).not.toHaveBeenCalled();
		expect(checkValueEquals(0, -0)).toBe(false);
	});

	it("treats null and undefined as distinct without calling a custom comparator", () => {
		const equals = vi.fn(() => true);

		expect(checkValueEquals(null, undefined, equals)).toBe(false);
		expect(equals).not.toHaveBeenCalled();
	});
});
