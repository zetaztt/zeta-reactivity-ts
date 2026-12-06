import type { ConsumerNode } from "./consumer.js";
import { tracked } from "./context.js";
import type { ResourceOwner } from "./owner.js";
import { epoch } from "./producer.js";
import type { ProducerNode } from "./producer.js";
import { producerAddLiveConsumer, producerRemoveLiveConsumerLinks, ReactiveLink } from "./reactive-link.js";
import type { ReactiveLinkList } from "./reactive-link.js";

/**
 * 收集时将 producers.tail 用作本轮已确认前缀的游标。
 * 收集结束时裁剪未复用的后缀，使 tail 成为整条输入链的尾节点。
 */
export class Dependencies {
	private readonly producers: ReactiveLinkList = { head: undefined, tail: undefined };
	private live = false;

	public constructor(public readonly consumer: ConsumerNode) {}

	public get isLive(): boolean {
		return this.live;
	}

	private get nextProducerLink(): ReactiveLink | undefined {
		const prevProducerLink = this.producers.tail;
		return prevProducerLink ? prevProducerLink.nextProducer : this.producers.head;
	}

	/**
	 * 同步执行回调并收集输入。回调抛错时仍保留本轮已读依赖。
	 */
	public collect<This>(
		owner: ResourceOwner | undefined,
		computedEvaluation: boolean,
		fn: (this: This) => void,
		thisArg: This,
	): void {
		// 旧边可能在同一 epoch 收集，手动执行时也必须重新确认。
		if (this.producers.tail?.knownValidAtEpoch === epoch) {
			for (let link = this.producers.head; link; link = link.nextProducer) {
				link.knownValidAtEpoch = undefined;
			}
		}
		this.producers.tail = undefined;

		try {
			tracked(this, owner, computedEvaluation, fn, thisArg);
		} finally {
			this.pruneStaleProducerLinks();
		}
	}

	private pruneStaleProducerLinks(): void {
		const staleProducerLinks = this.nextProducerLink;
		if (this.producers.tail) {
			this.producers.tail.nextProducer = undefined;
		} else {
			this.producers.head = undefined;
		}

		if (this.live) {
			producerRemoveLiveConsumerLinks(staleProducerLinks);
		}
	}

	/**
	 * 复用已有依赖边或创建新边，登记实际读取的版本。
	 */
	public producerAccessed(producer: ProducerNode): void {
		if (this.consumer.disposed) {
			return;
		}

		if (this.producers.tail?.producer === producer) {
			return;
		}

		const nextProducerLink = this.nextProducerLink;
		if (nextProducerLink?.producer === producer) {
			nextProducerLink.lastReadVersion = producer.version;
			nextProducerLink.knownValidAtEpoch = epoch;
			this.producers.tail = nextProducerLink;
			return;
		}

		const prevConsumerLink = producer.consumers.tail;
		if (prevConsumerLink?.consumer === this.consumer && prevConsumerLink.knownValidAtEpoch === epoch) {
			return;
		}

		const link = new ReactiveLink(producer, this.consumer, nextProducerLink);
		if (this.live) {
			producerAddLiveConsumer(link);
		}
		this.appendProducerLink(link);
	}

	/**
	 * 刷新前查找可复用的旧边。调用方须在挂接临时边之前查找。
	 */
	public findReusableProducerLink(producer: ProducerNode): ReactiveLink | undefined {
		const prevProducerLink = this.producers.tail;
		if (prevProducerLink?.producer === producer) {
			return prevProducerLink;
		}
		const nextProducerLink = this.nextProducerLink;
		if (nextProducerLink?.producer === producer) {
			return nextProducerLink;
		}

		const prevConsumerLink = producer.consumers.tail;
		if (prevConsumerLink?.consumer === this.consumer && prevConsumerLink.knownValidAtEpoch === epoch) {
			return prevConsumerLink;
		}
	}

	/**
	 * 刷新后登记新边或确认旧边。
	 * 本轮已确认的边保留首次读取的版本和 Epoch。
	 * isPending 表示新边尚未接入输入链，调用方负责在登记前处理反向订阅。
	 */
	public recordProducerRead(link: ReactiveLink, isPending: boolean): void {
		if (!isPending && link !== this.nextProducerLink) {
			return;
		}

		link.lastReadVersion = link.producer.version;
		link.knownValidAtEpoch = epoch;

		if (isPending) {
			link.nextProducer = this.nextProducerLink;
			this.appendProducerLink(link);
		} else {
			this.producers.tail = link;
		}
	}

	private appendProducerLink(link: ReactiveLink): void {
		if (this.producers.tail) {
			this.producers.tail.nextProducer = link;
		} else {
			this.producers.head = link;
		}
		this.producers.tail = link;
	}

	public pollProducersForChange(): boolean {
		for (let link = this.producers.head; link; link = link.nextProducer) {
			if (link.pollProducerForChange()) {
				return true;
			}
		}
		return false;
	}

	/** 切换本节点状态并返回需要更新反向订阅的输入链。 */
	public setLive(live: boolean): ReactiveLink | undefined {
		if (this.live === live) {
			return;
		}

		this.live = live;
		return this.producers.head;
	}

	public release(): void {
		const liveProducerLinks = this.setLive(false);
		this.producers.head = this.producers.tail = undefined;
		// 反向摘链保留 nextProducer，让已开始的依赖校验走完。
		producerRemoveLiveConsumerLinks(liveProducerLinks);
	}
}
