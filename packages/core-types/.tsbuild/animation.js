/**
 * 关键帧动画。
 *
 * 设计约束来自原则 5：所有对象都能打关键帧，包括相机和灯光。
 * 所以关键帧的 target 是任意对象 ID，path 是对象上的属性路径，
 * 引擎只存不解释，采样由时间轴（C6）做。
 */
export const ANIMATION_DEFAULTS = {
    duration: 10,
    loop: false,
    keyframes: [],
};
/** 按 target 分组取关键帧，时间轴采样用 */
export function groupKeyframes(anim) {
    const m = new Map();
    for (const kf of anim.keyframes) {
        const arr = m.get(kf.targetId) ?? [];
        arr.push(kf);
        m.set(kf.targetId, arr);
    }
    for (const arr of m.values())
        arr.sort((a, b) => a.time - b.time);
    return m;
}
//# sourceMappingURL=animation.js.map