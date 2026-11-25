/**
 * 关键帧采样。
 *
 * 归属写死在引擎：时间轴界面（C6）只负责给时间，插值、缓动、四元数球面插值
 * 全在这里做。这样离线渲染（C7）和预览走同一套采样，不会出现"预览和成片不一样"。
 */
import type { Animation, Easing, Quat, Vec3 } from '@bimvz/core-types';
/** 某个对象在当前时刻被关键帧覆盖后的状态 */
export interface SampledState {
    position?: Vec3;
    rotation?: Quat;
    scale?: Vec3;
    visible?: boolean;
    opacity?: number;
    fov?: number;
    intensity?: number;
}
export declare function ease(kind: Easing, t: number, bezier?: [number, number, number, number]): number;
/**
 * 采样整条动画。返回「对象 ID → 被覆盖的属性」，没被任何关键帧碰过的对象不在表里。
 * 同一条 path 上有多个关键帧时按时间排序后找相邻两帧。
 */
export declare function sampleAnimation(anim: Animation, time: number): Map<string, SampledState>;
//# sourceMappingURL=sample.d.ts.map