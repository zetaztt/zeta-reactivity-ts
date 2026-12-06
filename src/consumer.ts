import { Dependencies } from "./dependencies.js";
import type { ResourceOwner } from "./owner.js";

/**
 * 保存消费者的输入依赖、通知 Epoch 和释放状态。
 */
export abstract class ConsumerNode<Owner extends ResourceOwner | undefined = ResourceOwner | undefined> {
	protected readonly dependencies = new Dependencies(this);
	public disposed = false;
	public lastNotifiedEpoch = 0;

	/**
	 * owner 管理每轮回调登记的资源。
	 */
	protected constructor(protected readonly owner: Owner) {}

	/**
	 * 响应沿活跃订阅投递的失效。
	 */
	public abstract markDirty(): void;

	public dispose(): void {
		if (this.disposed) {
			return;
		}
		this.disposed = true;
		try {
			this.onDispose();
		} finally {
			this.dependencies.release();
			this.owner?.close();
		}
	}

	/**
	 * 在拆除输入链前撤销排队任务或通知下游。
	 */
	protected abstract onDispose(): void;
}
