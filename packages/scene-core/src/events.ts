/**
 * 事件总线。同步派发，订阅者抛异常不影响其它订阅者。
 * 不做异步队列：B 线刷新界面需要「改完立刻拿到通知」，延后会引发状态不一致。
 */

import type { SceneEvents } from '@bimvz/core-types'

type Handler<K extends keyof SceneEvents> = (payload: SceneEvents[K]) => void

export class EventBus {
  private map = new Map<string, Set<Handler<never>>>()

  on<K extends keyof SceneEvents>(event: K, cb: Handler<K>): () => void {
    const set = (this.map.get(event) ?? new Set()) as Set<Handler<K>>
    set.add(cb)
    this.map.set(event, set as unknown as Set<Handler<never>>)
    return () => this.off(event, cb)
  }

  off<K extends keyof SceneEvents>(event: K, cb: Handler<K>): void {
    const set = this.map.get(event) as Set<Handler<K>> | undefined
    if (!set) return
    set.delete(cb)
    if (!set.size) this.map.delete(event)
  }

  emit<K extends keyof SceneEvents>(event: K, payload: SceneEvents[K]): void {
    const set = this.map.get(event) as Set<Handler<K>> | undefined
    if (!set) return
    for (const cb of [...set]) {
      try {
        cb(payload)
      } catch {
        // 订阅者自己的问题不该让写操作失败
      }
    }
  }

  clear(): void {
    this.map.clear()
  }
}
