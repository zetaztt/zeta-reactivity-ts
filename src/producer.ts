import type { ConsumerNode } from "./consumer.js";
import type { ReactiveLink, ReactiveLinkList } from "./reactive-link.js";
import { scheduleWatchFlush } from "./watch-scheduler.js";

/**
 * 生产者节点直接持有当前版本和反向订阅链。
 * 派生节点还支持拉取与冷热切换。
 */
export interface ProducerNode {
	version: number;
	readonly consumers: ReactiveLinkList;
	readonly disposed: boolean;
	updateValue?(): void;
	setLive?(live: boolean): ReactiveLink | undefined;
}

// 全局 Epoch 从 1 开始，0 表示消费者尚未执行。
export let epoch = 1;

/**
 * 源写入和计算释放推进全局时钟。
 * 派生求值只更新自身版本。
 */
export function producerChanged(producer: ProducerNode): void {
	producer.version++;
	const notificationEpoch = ++epoch;
	if (!producer.consumers.head) {
		return;
	}

	producerNotifyConsumers(producer, notificationEpoch);
	scheduleWatchFlush();
}

/**
 * 将读取期间收到的失效补发给接链后的消费者，沿用原写入的 Epoch。
 */
export function consumerReplayNotification(consumer: ConsumerNode, notificationEpoch: number): void {
	if (!consumerCanReceiveNotification(consumer, notificationEpoch)) {
		return;
	}
	consumerMarkDirty(consumer, notificationEpoch);
	if (isProducer(consumer)) {
		producerNotifyConsumers(consumer, notificationEpoch);
	}
	scheduleWatchFlush();
}

function producerNotifyConsumers(producer: ProducerNode, notificationEpoch: number): void {
	for (let link = producer.consumers.head; link; link = link.nextConsumer) {
		const consumer = link.consumer;
		if (!consumerCanReceiveNotification(consumer, notificationEpoch)) {
			continue;
		}

		consumerMarkDirty(consumer, notificationEpoch);
		if (isProducer(consumer)) {
			producerNotifyConsumers(consumer, notificationEpoch);
		}
	}
}

function consumerCanReceiveNotification(consumer: ConsumerNode, notificationEpoch: number): boolean {
	// 补发时可能已经交付了更新的通知，不能让节点的通知 Epoch 倒退。
	return !consumer.disposed && consumer.lastNotifiedEpoch < notificationEpoch;
}

function consumerMarkDirty(consumer: ConsumerNode, notificationEpoch: number): void {
	consumer.lastNotifiedEpoch = notificationEpoch;
	consumer.markDirty();
}

function isProducer(consumer: ConsumerNode): consumer is ConsumerNode & ProducerNode {
	return "consumers" in consumer;
}
