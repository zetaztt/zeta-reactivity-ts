import { reactivityConfig } from "./config.js";
import { activeOwner, assertOutsideComputed, untracked } from "./context.js";

interface ResourceLinkList {
	head: ResourceLink | undefined;
	tail: ResourceLink | undefined;
}

/**
 * 记录一个已登记的资源。注销时断开所属链表及相邻节点的引用。
 */
class ResourceLink {
	private list: ResourceLinkList | undefined;
	private previous: ResourceLink | undefined;
	private next: ResourceLink | undefined;

	public constructor(list: ResourceLinkList, public readonly dispose: () => void) {
		this.list = list;
		this.previous = list.tail;
		if (this.previous) {
			this.previous.next = this;
		} else {
			list.head = this;
		}
		list.tail = this;
	}

	public remove(): void {
		if (!this.list) {
			return;
		}

		if (this.previous) {
			this.previous.next = this.next;
		} else {
			this.list.head = this.next;
		}
		if (this.next) {
			this.next.previous = this.previous;
		} else {
			this.list.tail = this.previous;
		}

		this.list = this.previous = this.next = undefined;
	}
}

export type { ResourceLink };

function runCleanup(dispose: () => void): void {
	try {
		dispose();
	} catch (error) {
		reactivityConfig.reportError(error);
	}
}

/**
 * 管理 Scope 或 Watch 持有的资源，支持清理本轮及永久关闭。
 * 根所有者的深度为 0，每个子所有者的深度比父级大 1。
 */
export class ResourceOwner {
	public readonly depth: number;
	private resources?: ResourceLinkList;
	private parentRegistration?: ResourceLink;
	private executionCount = 0;
	public closed = false;

	public constructor(parent: ResourceOwner | undefined, dispose: () => void) {
		this.depth = parent ? parent.depth + 1 : 0;
		this.parentRegistration = parent?.register(dispose);
	}

	public enter(): void {
		this.executionCount++;
	}

	public exit(): void {
		this.executionCount--;
		if (this.closed && this.executionCount === 0) {
			this.cleanup();
		}
	}

	/**
	 * 关闭且空闲时立即执行清理，只有实际登记的资源才返回注销句柄。
	 */
	public register(dispose: () => void): ResourceLink | undefined {
		if (this.closed && this.executionCount === 0) {
			untracked(runCleanup, dispose);
			return undefined;
		}
		const resources = (this.resources ??= { head: undefined, tail: undefined });
		return new ResourceLink(resources, dispose);
	}

	public cleanup(): void {
		const resources = this.resources;
		if (!resources) {
			return;
		}

		// 先换出本轮资源，清理期间的新登记留给下一轮。
		this.resources = undefined;
		if (!resources.head) {
			return;
		}

		untracked(() => {
			// 每次回调可能摘掉其他节点，下一次从当前链头读取。
			while (resources.head) {
				const registration = resources.head;
				registration.remove();
				runCleanup(registration.dispose);
			}
		});
	}

	public close(): void {
		if (this.closed) {
			return;
		}

		this.closed = true;
		this.parentRegistration?.remove();
		this.parentRegistration = undefined;
		if (this.executionCount === 0) {
			this.cleanup();
		}
	}
}

export function requireOwner(): ResourceOwner | undefined {
	const owner = activeOwner;
	if (!owner) {
		reactivityConfig.reportError("This operation requires a Scope or Watch context.");
	} else if (owner.closed) {
		reactivityConfig.reportError("Registering a resource in a disposed Scope or Watch context.");
	}
	return owner;
}

export function getParentOwner(): ResourceOwner | undefined {
	return activeOwner ? requireOwner() : undefined;
}

/**
 * 在当前 Scope 或 Watch 释放或替换本轮资源时运行清理函数。
 * 没有当前所有者时发出警告。直接在 Computed 求值中调用会抛错。
 */
export function onCleanup(fn: () => void): void {
	assertOutsideComputed();
	requireOwner()?.register(fn);
}
