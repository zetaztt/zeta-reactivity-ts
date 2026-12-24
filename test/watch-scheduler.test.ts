import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	createComputed,
	createScope,
	createSignal,
	createWatch,
	flushWatches,
	microtaskWatchScheduler,
	onCleanup,
	reactivityConfig,
	runInScope,
	untracked,
} from "@zeta/reactivity";
import type { Scope } from "@zeta/reactivity";

describe("Watch scheduling", () => {
	let scope: Scope;

	beforeEach(() => {
		scope = createScope();
	});

	afterEach(() => {
		scope.dispose();
	});

	describe("explicit flushes", () => {
		beforeEach(() => {
			reactivityConfig.setWatchScheduler();
		});

		it("defers new work at the current and shallower depths while continuing to deeper work", () => {
			const seen: string[] = [];
			runInScope(scope, () => createWatch(() => {
				const inner = createScope();
				createWatch(() => {
					seen.push("current");
					runInScope(scope, () => createWatch(() => seen.push("shallower"), { defer: true }));
					runInScope(inner, () => createWatch(() => seen.push("same"), { defer: true }));
				}, { defer: true });
				createWatch(() => createWatch(() => seen.push("deeper"), { defer: true }));
			}));

			flushWatches();
			expect(seen).toEqual(["current", "deeper"]);
			flushWatches();
			expect(seen).toEqual(["current", "deeper", "shallower", "same"]);
		});

		it("visits newly queued depths between and beyond the initial depths in the same round", () => {
			const seen: number[] = [];
			runInScope(scope, () => {
				createWatch(() => {
					seen.push(0);
					createWatch(() => seen.push(1), { defer: true });
				}, { defer: true });
				createWatch(() => createWatch(() =>
					createWatch(() => {
						seen.push(2);
						createWatch(() => seen.push(3), { defer: true });
					}, { defer: true })
				));
			});

			flushWatches();
			expect(seen).toEqual([0, 1, 2, 3]);
		});

		it("keeps a Watch in a re-entered nested Scope at the same depth as its peers", () => {
			const seen: string[] = [];
			const outer = runInScope(scope, () => createScope());
			const inner = runInScope(outer, () => createScope());
			runInScope(scope, () =>
				createWatch(() => {
					seen.push("current");
					runInScope(inner, () => createWatch(() => seen.push("peer"), { defer: true }));
				}, { defer: true }));

			flushWatches();
			expect(seen).toEqual(["current"]);
			flushWatches();
			expect(seen).toEqual(["current", "peer"]);
		});

		it("runs a child through nested Scopes in the same round as its parent", () => {
			const seen: string[] = [];
			runInScope(scope, () =>
				createWatch(() => {
					seen.push("parent");
					createScope(() => createScope(() => createWatch(() => seen.push("child"), { defer: true })));
				}, { defer: true }));

			flushWatches();
			expect(seen).toEqual(["parent", "child"]);
		});

		it("schedules a Watch created with untracked at the root depth", () => {
			const seen: string[] = [];
			runInScope(scope, () =>
				createWatch(() => {
					seen.push("current");
					const root = untracked(() => createWatch(() => seen.push("root"), { defer: true }));
					onCleanup(root.dispose);
				}, { defer: true }));

			flushWatches();
			expect(seen).toEqual(["current"]);
			flushWatches();
			expect(seen).toEqual(["current", "root"]);
		});

		it("runs a queued Watch with writes made earlier in the same round", () => {
			const input = createSignal(0);
			const output = createSignal(0);
			const seen: number[] = [];
			runInScope(scope, () => {
				createWatch(() => output.set(input() * 2));
				createWatch(() => createWatch(() => seen.push(output())));
			});

			output.set(1);
			input.set(1);
			flushWatches();
			expect(seen).toEqual([0, 2]);
			flushWatches();
			expect(seen).toEqual([0, 2]);
		});

		it("leaves feedback for the next round when the receiving Watch has already run", () => {
			const input = createSignal(0);
			const output = createSignal(0);
			const seen: number[] = [];
			runInScope(scope, () => {
				createWatch(() => seen.push(output()));
				createWatch(() => createWatch(() => {
					const value = input();
					if (value > 0) {
						output.set(value * 2);
						flushWatches();
					}
				}));
			});

			input.set(2);
			output.set(3);
			flushWatches();
			expect(seen).toEqual([0, 3]);
			flushWatches();
			expect(seen).toEqual([0, 3, 4]);
		});

		it("processes the parent first and reruns the queued child only if it remains owned", () => {
			const source = createSignal(0);
			const parity = createComputed(() => source() % 2);
			const childSource = createSignal(0);
			const seen: string[] = [];
			runInScope(scope, () => createWatch(() => {
				const parent = parity();
				seen.push(`parent ${parent}`);
				createScope(() => createWatch(() => {
					const child = childSource();
					seen.push(`child ${parent}:${child}`);
					onCleanup(() => seen.push(`cleanup ${parent}:${child}`));
				}));
			}));

			childSource.set(1);
			source.set(1);
			flushWatches();
			expect(seen).toEqual(["parent 0", "child 0:0", "cleanup 0:0", "parent 1", "child 1:1"]);

			childSource.set(2);
			source.set(3);
			flushWatches();
			expect(seen).toEqual([
				"parent 0",
				"child 0:0",
				"cleanup 0:0",
				"parent 1",
				"child 1:1",
				"cleanup 1:1",
				"child 1:2",
			]);
		});
	});

	describe("microtasks", () => {
		it("hands deferred work to the new scheduler", async () => {
			const seen: string[] = [];
			runInScope(scope, () => createWatch(() => seen.push("start"), { defer: true }));

			reactivityConfig.setWatchScheduler();
			await Promise.resolve();
			expect(seen).toEqual([]);

			reactivityConfig.setWatchScheduler(microtaskWatchScheduler);
			expect(seen).toEqual([]);
			await Promise.resolve();
			expect(seen).toEqual(["start"]);
		});

		it("does not let an early flush's retired microtask consume newly queued work", async () => {
			const source = createSignal(0);
			const seen: (number | string)[] = [];
			runInScope(scope, () => createWatch(() => seen.push(source())));

			source.set(1);
			const marker = Promise.resolve().then(() => seen.push("marker"));
			flushWatches();
			expect(seen).toEqual([0, 1]);

			source.set(2);
			await marker;
			expect(seen).toEqual([0, 1, "marker", 2]);
		});

		it("does not let a canceled microtask run work scheduled after a strategy change", async () => {
			const source = createSignal(0);
			const seen: (number | string)[] = [];
			runInScope(scope, () => createWatch(() => seen.push(source())));

			source.set(1);
			reactivityConfig.setWatchScheduler();
			const marker = Promise.resolve().then(() => seen.push("marker"));
			source.set(2);
			reactivityConfig.setWatchScheduler(microtaskWatchScheduler);
			await marker;
			expect(seen).toEqual([0, "marker", 2]);
		});

		it("finishes the current round and keeps the next round pending after switching to manual", async () => {
			const source = createSignal(0);
			const failure = new Error("automatic watch failed");
			const reports: unknown[] = [];
			const first: number[] = [];
			const second: number[] = [];
			reactivityConfig.setReportError(error => reports.push(error));
			runInScope(scope, () => {
				createWatch(() => {
					const value = source();
					first.push(value);
					if (value === 1) {
						reactivityConfig.setWatchScheduler();
						throw failure;
					}
				});
				createWatch(() => createWatch(() => {
					if (source() === 1) {
						source.set(2);
					}
					second.push(source.peek());
				}));
			});

			source.set(1);
			await Promise.resolve();
			expect(reports).toEqual([failure]);
			expect(reports[0]).toBe(failure);
			expect(first).toEqual([0, 1]);
			expect(second).toEqual([0, 2]);

			await Promise.resolve();
			expect(first).toEqual([0, 1]);
			expect(second).toEqual([0, 2]);
			flushWatches();
			expect(first).toEqual([0, 1, 2]);
			expect(second).toEqual([0, 2]);
		});
	});
});
