import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
import type { Scope } from "@zeta/reactivity";

describe("Watch", () => {
	let scope: Scope;
	const defaultReportError = reactivityConfig.reportError;

	beforeEach(() => {
		reactivityConfig.setWatchScheduler(manualWatchScheduler);
		scope = createScope();
	});

	afterEach(() => {
		scope.dispose();
		reactivityConfig.reportError = defaultReportError;
		reactivityConfig.setWatchScheduler(microtaskWatchScheduler);
	});

	it("runs synchronously once without dependencies", () => {
		const run = vi.fn();
		runInScope(scope, () => createWatch(run));
		expect(run).toHaveBeenCalledOnce();

		flushWatches();
		expect(run).toHaveBeenCalledOnce();
	});

	it("merges writes before a flush and observes the latest value", () => {
		const count = createSignal(0);
		const seen: number[] = [];
		runInScope(scope, () => createWatch(() => seen.push(count())));

		count.set(1);
		count.set(2);
		expect(seen).toEqual([0]);
		flushWatches();
		expect(seen).toEqual([0, 2]);
	});

	it("tracks newly read Signals and stops reacting to previous dependencies", () => {
		const chooseLeft = createSignal(true);
		const left = createSignal(0);
		const right = createSignal(10);
		const seen: number[] = [];
		runInScope(scope, () => createWatch(() => seen.push(chooseLeft() ? left() : right())));

		right.set(11);
		flushWatches();
		expect(seen).toEqual([0]);
		left.set(1);
		flushWatches();
		expect(seen).toEqual([0, 1]);

		chooseLeft.set(false);
		flushWatches();
		expect(seen).toEqual([0, 1, 11]);
		left.set(2);
		flushWatches();
		expect(seen).toEqual([0, 1, 11]);
		right.set(12);
		flushWatches();
		expect(seen).toEqual([0, 1, 11, 12]);
	});

	it("keeps tracking later reads when a previous dependency is removed", () => {
		const includeFee = createSignal(true);
		const fee = createSignal(1);
		const price = createSignal(10);
		const quantity = createSignal(2);
		const seen: number[] = [];
		runInScope(scope, () => createWatch(() => {
			const extra = includeFee() ? fee() : 0;
			seen.push(extra + price() * quantity());
		}));
		expect(seen).toEqual([21]);

		includeFee.set(false);
		flushWatches();
		expect(seen).toEqual([21, 20]);

		fee.set(2);
		flushWatches();
		expect(seen).toEqual([21, 20]);
		price.set(15);
		flushWatches();
		expect(seen).toEqual([21, 20, 30]);
	});

	it("runs the previous cleanup once, before the next callback", () => {
		const count = createSignal(0);
		const events: string[] = [];
		runInScope(scope, () => createWatch(() => {
			const value = count();
			events.push(`run ${value}`);
			if (value === 0) {
				onCleanup(() => events.push("cleanup 0"));
			}
		}));

		count.set(1);
		expect(events).toEqual(["run 0"]);
		flushWatches();
		expect(events).toEqual(["run 0", "cleanup 0", "run 1"]);

		count.set(2);
		flushWatches();
		expect(events).toEqual(["run 0", "cleanup 0", "run 1", "run 2"]);
	});

	it("consumes queued work on manual invocation and can run again without an input change", () => {
		const count = createSignal(0);
		const seen: number[] = [];
		const watch = runInScope(scope, () => createWatch(() => seen.push(count()), { defer: true }));

		expect(seen).toEqual([]);
		watch();
		expect(seen).toEqual([0]);
		flushWatches();
		expect(seen).toEqual([0]);

		watch();
		expect(seen).toEqual([0, 0]);
		count.set(1);
		watch();
		flushWatches();
		expect(seen).toEqual([0, 0, 1]);
	});

	it("disposes the previous run's Computed when it reruns and the current one on disposal", () => {
		const computedValues: (() => object)[] = [];
		const watch = runInScope(scope, () => createWatch(() => {
			computedValues.push(createComputed(() => ({})));
		}));
		const first = computedValues[0];
		expect(first()).toBe(first());

		watch();
		expect(first()).not.toBe(first());
		const latest = computedValues[1];
		expect(latest()).toBe(latest());

		watch.dispose();
		expect(latest()).not.toBe(latest());
	});

	it("drops pending work on disposal and never resumes automatic listening", () => {
		const count = createSignal(0);
		const seen: number[] = [];
		const watch = runInScope(scope, () => createWatch(() => seen.push(count())));

		count.set(1);
		watch.dispose();
		watch.dispose();
		flushWatches();
		expect(seen).toEqual([0]);

		count.set(2);
		flushWatches();
		expect(seen).toEqual([0]);
	});

	it("allows a manual run after disposal and immediately cleans up that run", () => {
		const reportError = vi.fn();
		reactivityConfig.reportError = reportError;
		const count = createSignal(0);
		const seen: number[] = [];
		const cleanup = vi.fn();
		const watch = runInScope(scope, () => createWatch(() => {
			const value = count();
			seen.push(value);
			if (value > 0) {
				onCleanup(cleanup);
			}
		}));

		watch.dispose();
		count.set(1);
		watch();
		expect(seen).toEqual([0, 1]);
		expect(cleanup).toHaveBeenCalledOnce();
		expect(reportError).toHaveBeenCalled();

		count.set(2);
		flushWatches();
		expect(seen).toEqual([0, 1]);
	});

	describe("errors", () => {
		it("releases partial resources and rethrows the original synchronous initialization error", () => {
			const reportError = vi.fn();
			reactivityConfig.reportError = reportError;
			const trigger = createSignal(0);
			const failure = new Error("watch initialization failed");
			const cleanupError = new Error("cleanup failed");
			const run = vi.fn(() => {
				trigger();
				onCleanup(() => {
					throw cleanupError;
				});
				throw failure;
			});

			expect(() => runInScope(scope, () => createWatch(run)))
				.toThrow(expect.toSatisfy(error => error === failure));
			expect(reportError).toHaveBeenCalledOnce();
			expect(reportError.mock.calls[0][0]).toBe(cleanupError);

			trigger.set(1);
			flushWatches();
			expect(run).toHaveBeenCalledOnce();
		});

		it("throws the original error from a manual run", () => {
			const count = createSignal(0);
			const failure = new Error("watch run failed");
			const reportError = vi.fn();
			reactivityConfig.reportError = reportError;
			const watch = runInScope(scope, () => createWatch(() => {
				if (count() === 1) {
					throw failure;
				}
			}));

			count.set(1);
			expect(watch).toThrow(expect.toSatisfy(error => error === failure));
			flushWatches();
			expect(reportError).not.toHaveBeenCalled();
		});

		it("reports a scheduled error, continues the round and allows the failing Watch to recover", () => {
			const count = createSignal(0);
			const failure = new Error("watch run failed");
			const seen: unknown[] = [];
			const runs: number[] = [];
			reactivityConfig.reportError = error => seen.push(error);
			runInScope(scope, () => {
				createWatch(() => {
					const value = count();
					runs.push(value);
					if (value === 1) {
						throw failure;
					}
				});
				createScope(() => createWatch(() => seen.push(count())));
			});

			count.set(1);
			flushWatches();
			expect(seen).toEqual([0, failure, 1]);
			expect(seen[1]).toBe(failure);

			count.set(2);
			flushWatches();
			expect(runs).toEqual([0, 1, 2]);
			expect(seen).toEqual([0, failure, 1, 2]);
		});
	});

	describe("writes during execution", () => {
		it("notifies other Watches of a self-write through a Computed and lets external writes wake the writer", () => {
			const source = createSignal(0);
			const derived = createComputed(() => source() * 10);
			const writer: number[] = [];
			const observer: number[] = [];
			runInScope(scope, () => {
				createWatch(() => {
					const value = derived();
					writer.push(value);
					if (value === 10) {
						source.set(2);
					}
				});
				createScope(() => createWatch(() => observer.push(derived())));
			});

			source.set(1);
			flushWatches();
			expect(writer).toEqual([0, 10]);
			expect(observer).toEqual([0, 20]);
			flushWatches();
			expect(writer).toEqual([0, 10]);

			source.set(3);
			flushWatches();
			expect(writer).toEqual([0, 10, 30]);
		});

		it("wakes the sole Watch of a Computed on an external write after a self-write", () => {
			const source = createSignal(0);
			const derived = createComputed(() => source() * 10);
			const seen: number[] = [];
			runInScope(scope, () => createWatch(() => {
				const value = derived();
				seen.push(value);
				if (value === 10) {
					source.set(2);
				}
			}));

			source.set(1);
			flushWatches();
			expect(seen).toEqual([0, 10]);
			flushWatches();
			expect(source()).toBe(2);
			expect(seen).toEqual([0, 10]);

			source.set(3);
			flushWatches();
			expect(seen).toEqual([0, 10, 30]);
		});

		it("absorbs a nested Watch's write on the first lazy read of a Computed", () => {
			const source = createSignal(0);
			const seen: number[] = [];
			let shouldWrite = false;
			const write = runInScope(scope, () => createWatch(() => {
				if (shouldWrite) {
					source.set(1);
				}
			}));
			const derived = createComputed(() => {
				const value = source();
				write();
				return value;
			});

			shouldWrite = true;
			runInScope(scope, () => createWatch(() => seen.push(derived())));
			expect(source()).toBe(1);
			expect(seen).toEqual([0]);
			flushWatches();
			expect(seen).toEqual([0]);
		});

		it("absorbs a nested Watch's write even if the nested Watch flushes immediately", () => {
			const source = createSignal(0);
			const seen: number[] = [];
			let shouldWrite = false;
			const write = runInScope(scope, () => createWatch(() => {
				if (shouldWrite) {
					source.set(1);
					flushWatches();
				}
			}));

			shouldWrite = true;
			runInScope(scope, () => createWatch(() => {
				seen.push(source());
				write();
			}));
			expect(seen).toEqual([0]);
			flushWatches();
			expect(seen).toEqual([0]);

			source.set(2);
			flushWatches();
			expect(seen).toEqual([0, 2]);
		});
	});
});
