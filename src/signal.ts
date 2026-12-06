import { activeDependencies, reactiveNode } from "./context.js";
import { checkValueEquals } from "./equality.js";
import type { ValueEqualsFn } from "./equality.js";
import { producerChanged } from "./producer.js";
import type { ProducerNode } from "./producer.js";
import type { ReactiveLinkList } from "./reactive-link.js";

/**
 * 可读写的响应值。调用或读取 value 时收集依赖。
 */
export interface Signal<T> {
	(): T;
	value: T;
	/**
	 * 读取当前值，跳过外层依赖收集。
	 */
	peek(): T;
	/**
	 * 写入不等价的新值，通知依赖方。
	 */
	set(value: T): void;
	/**
	 * 就地修改当前值，成功时将其标记为变化并返回当前值。
	 */
	upsert(fn: (value: T) => void): T;
}

/**
 * 创建可读写的响应值，可指定符合 {@link ValueEqualsFn} 约定的实例比较函数。
 */
export function createSignal<T>(initialValue: T, equalsFn?: ValueEqualsFn<NoInfer<T>>): Signal<T> {
	const node = new SignalNode(initialValue, equalsFn);
	const read = () => node.get();
	const set = (newValue: T) => node.set(newValue);
	const signal = Object.assign(read, {
		peek: () => node.value,
		set,
		upsert: (fn: (value: T) => void) => node.upsert(fn),
	});
	Object.defineProperties(signal, {
		value: { get: read, set, enumerable: true },
		[reactiveNode]: { value: node },
	});
	return signal as Signal<T>;
}

/**
 * 保存源值和订阅它的活跃计算。
 */
class SignalNode<T> implements ProducerNode {
	public version = 0;
	public readonly consumers: ReactiveLinkList = { head: undefined, tail: undefined };

	public constructor(public value: T, private readonly equal?: ValueEqualsFn<T>) {}

	public get disposed(): false {
		return false;
	}

	public get(): T {
		activeDependencies?.producerAccessed(this);
		return this.value;
	}

	public set(newValue: T): void {
		if (!checkValueEquals(this.value, newValue, this.equal)) {
			this.value = newValue;
			producerChanged(this);
		}
	}

	public upsert(fn: (value: T) => void): T {
		fn(this.value);
		producerChanged(this);
		return this.value;
	}
}
