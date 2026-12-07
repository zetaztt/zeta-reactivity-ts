import { microtaskWatchScheduler, reactivityConfig } from "@zeta/reactivity";
import { aroundEach } from "vitest";

aroundEach(async runTest => {
	try {
		// 等待用例和资源清理完成，再恢复全局配置。
		await runTest();
	} finally {
		reactivityConfig.setReportError();
		reactivityConfig.setValueEqualsFn();
		reactivityConfig.setWatchScheduler(microtaskWatchScheduler);
	}
});
