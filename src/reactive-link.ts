import type { ConsumerNode } from "./consumer.js";
import { epoch } from "./producer.js";
import type { ProducerNode } from "./producer.js";

/**
 * 已登记的边按读取顺序连接到消费者，活跃时也链接到生产者。
 * 结构参照 Angular Signals 的 ReactiveLink：
 * https://github.com/angular/angular/blob/63fa515ec74cb3690c2c48587d627c0c3120d0f0/packages/core/primitives/signals/src/graph.ts
 */
export class ReactiveLink {
	public prevConsumer: ReactiveLink | undefined;
	public nextConsumer: ReactiveLink | undefined;
	public lastReadVersion: number;
	public knownValidAtEpoch: number | undefined;

	public constructor(
		public readonly producer: ProducerNode,
		public readonly consumer: ConsumerNode,
		public nextProducer: ReactiveLink | undefined,
	) {
		this.lastReadVersion = producer.version;
		this.knownValidAtEpoch = epoch;
	}

	public pollProducerForChange(): boolean {
		// 刷新可能执行用户代码，本次比较沿用刷新前记录的版本。
		const lastReadVersion = this.lastReadVersion;
		if (lastReadVersion !== this.producer.version) {
			return true;
		}
		if (!this.producer.disposed) {
			this.producer.updateValue?.();
		}
		return lastReadVersion !== this.producer.version;
	}

	/**
	 * 挂到生产者的反向订阅链，返回需要继续挂接的上游输入链。
	 */
	public attachToProducer(): ReactiveLink | undefined {
		if (this.producer.disposed) {
			return;
		}

		this.prevConsumer = this.producer.consumers.tail;
		this.producer.consumers.tail = this;
		if (this.prevConsumer) {
			this.prevConsumer.nextConsumer = this;
			return;
		}

		this.producer.consumers.head = this;
		return this.producer.setLive?.(true);
	}

	/**
	 * 从生产者的反向订阅链摘除，返回需要继续摘除订阅的上游输入链。
	 */
	public detachFromProducer(): ReactiveLink | undefined {
		// 生产者释放时已解除反向链接，旧输入边仍可用其版本检测释放。
		if (!this.prevConsumer && this.producer.consumers.head !== this) {
			return;
		}

		if (this.prevConsumer) {
			this.prevConsumer.nextConsumer = this.nextConsumer;
		} else {
			this.producer.consumers.head = this.nextConsumer;
		}
		if (this.nextConsumer) {
			this.nextConsumer.prevConsumer = this.prevConsumer;
		} else {
			this.producer.consumers.tail = this.prevConsumer;
		}
		this.prevConsumer = this.nextConsumer = undefined;
		if (!this.producer.consumers.head) {
			return this.producer.setLive?.(false);
		}
	}
}

/**
 * 保存响应式边链表的头尾。空链的头尾均为 undefined。
 */
export interface ReactiveLinkList {
	head: ReactiveLink | undefined;
	tail: ReactiveLink | undefined;
}

/**
 * 挂接一条活跃边，沿上游传播首个活跃订阅。
 */
export function producerAddLiveConsumer(link: ReactiveLink): void {
	propagateLinkLiveness(link.attachToProducer(), true);
}

/**
 * 摘除一段输入链上的反向订阅，并沿上游传播最后一个订阅的移除。
 */
export function producerRemoveLiveConsumerLinks(first: ReactiveLink | undefined): void {
	propagateLinkLiveness(first, false);
}

/** 首入或末出的连锁切换沿输入传播，同一次操作只会向同一方向变化。 */
function propagateLinkLiveness(first: ReactiveLink | undefined, live: boolean): void {
	if (!first) {
		return;
	}

	const pending = [first];
	for (const head of pending) {
		for (let link: ReactiveLink | undefined = head; link; link = link.nextProducer) {
			const next = live ? link.attachToProducer() : link.detachFromProducer();
			if (next) {
				pending.push(next);
			}
		}
	}
}

/**
 * 释放生产者对活跃消费者的反向引用。
 */
export function producerClearConsumerLinks(producer: ProducerNode): void {
	let link = producer.consumers.head;
	producer.consumers.head = producer.consumers.tail = undefined;
	while (link) {
		const next = link.nextConsumer;
		link.prevConsumer = link.nextConsumer = undefined;
		link = next;
	}
}
