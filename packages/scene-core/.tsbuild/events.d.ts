/**
 * 事件总线。同步派发，订阅者抛异常不影响其它订阅者。
 * 不做异步队列：B 线刷新界面需要「改完立刻拿到通知」，延后会引发状态不一致。
 */
import type { SceneEvents } from '@bimvz/core-types';
type Handler<K extends keyof SceneEvents> = (payload: SceneEvents[K]) => void;
export declare class EventBus {
    private map;
    on<K extends keyof SceneEvents>(event: K, cb: Handler<K>): () => void;
    off<K extends keyof SceneEvents>(event: K, cb: Handler<K>): void;
    emit<K extends keyof SceneEvents>(event: K, payload: SceneEvents[K]): void;
    clear(): void;
}
export {};
//# sourceMappingURL=events.d.ts.map