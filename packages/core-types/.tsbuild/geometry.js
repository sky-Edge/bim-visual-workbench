/**
 * 几何数据：场景里所有可见形状的统一表示。
 *
 * 硬约束：这里不出现任何 Three.js 类型。引擎只生产数据，B 线负责把它转成
 * BufferGeometry。好处是几何可以在 Node 里算、在单测里断言、在插件沙箱里传递，
 * 都不需要 WebGL 上下文。
 */
import { boundsCenter, boundsSize, emptyBounds } from './math.js';
/** 顶点数 */
export function vertexCount(g) {
    return g.positions.length / 3;
}
/** 三角面数 */
export function triangleCount(g) {
    return g.indices.length / 3;
}
/** 从 position 数组直接算包围盒 */
export function boundsFromPositions(positions) {
    const b = emptyBounds();
    for (let i = 0; i < positions.length; i += 3) {
        const x = positions[i];
        const y = positions[i + 1];
        const z = positions[i + 2];
        if (x < b.min[0])
            b.min[0] = x;
        if (y < b.min[1])
            b.min[1] = y;
        if (z < b.min[2])
            b.min[2] = z;
        if (x > b.max[0])
            b.max[0] = x;
        if (y > b.max[1])
            b.max[1] = y;
        if (z > b.max[2])
            b.max[2] = z;
    }
    return b;
}
/**
 * 几何自检：索引越界、数组长度不是 3/2 的整数倍、包围盒对不上。
 * 单测里用它兜底，生成函数写错了当场就能发现，不会等到渲染时花屏。
 */
export function validateGeometry(g) {
    const problems = [];
    const vc = vertexCount(g);
    if (g.positions.length % 3 !== 0)
        problems.push('positions 长度不是 3 的整数倍');
    if (g.normals.length % 3 !== 0)
        problems.push('normals 长度不是 3 的整数倍');
    if (g.uvs.length % 2 !== 0)
        problems.push('uvs 长度不是 2 的整数倍');
    if (g.indices.length % 3 !== 0)
        problems.push('indices 长度不是 3 的整数倍');
    if (g.normals.length !== g.positions.length)
        problems.push('normals 顶点数与 positions 不一致');
    if (g.uvs.length !== vc * 2)
        problems.push('uvs 数量与顶点数不一致');
    for (let i = 0; i < g.indices.length; i++) {
        if (g.indices[i] >= vc) {
            problems.push(`索引越界：第 ${i} 个索引 ${g.indices[i]} ≥ 顶点数 ${vc}`);
            break;
        }
    }
    const computed = boundsFromPositions(g.positions);
    const eps = 1e-6;
    const same = Math.abs(computed.min[0] - g.bounds.min[0]) < eps &&
        Math.abs(computed.min[1] - g.bounds.min[1]) < eps &&
        Math.abs(computed.min[2] - g.bounds.min[2]) < eps &&
        Math.abs(computed.max[0] - g.bounds.max[0]) < eps &&
        Math.abs(computed.max[1] - g.bounds.max[1]) < eps &&
        Math.abs(computed.max[2] - g.bounds.max[2]) < eps;
    if (!same)
        problems.push('bounds 与 positions 实际范围不一致');
    return problems;
}
/** 包围盒尺寸，写单测时最常用 */
export { boundsSize, boundsCenter };
//# sourceMappingURL=geometry.js.map