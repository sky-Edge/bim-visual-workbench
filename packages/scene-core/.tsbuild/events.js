/**
 * 事件总线。同步派发，订阅者抛异常不影响其它订阅者。
 * 不做异步队列：B 线刷新界面需要「改完立刻拿到通知」，延后会引发状态不一致。
 */
export class EventBus {
    map = new Map();
    on(event, cb) {
        const set = (this.map.get(event) ?? new Set());
        set.add(cb);
        this.map.set(event, set);
        return () => this.off(event, cb);
    }
    off(event, cb) {
        const set = this.map.get(event);
        if (!set)
            return;
        set.delete(cb);
        if (!set.size)
            this.map.delete(event);
    }
    emit(event, payload) {
        const set = this.map.get(event);
        if (!set)
            return;
        for (const cb of [...set]) {
            try {
                cb(payload);
            }
            catch {
                // 订阅者自己的问题不该让写操作失败
            }
        }
    }
    clear() {
        this.map.clear();
    }
}
//# sourceMappingURL=events.js.map