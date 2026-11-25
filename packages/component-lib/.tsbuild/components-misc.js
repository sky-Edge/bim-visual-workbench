/**
 * 附属五种 + 临建机械五种 + 通用三种。
 */
import { SceneError } from '@bimvz/core-types';
import { GeoBuilder } from './builder.js';
const need = (name, v) => {
    if (!Number.isFinite(v) || v <= 0) {
        throw new SceneError('E_INVALID_ARGUMENT', `${name} must be positive`, { name, v });
    }
    return v;
};
/** 防撞护栏：墙体 + 顶部收窄的扶手 */
export function makeParapet(p) {
    const L = need('length', p.length);
    const H = need('height', p.height);
    const T = need('thickness', p.thickness);
    return new GeoBuilder()
        .box(L, H * 0.72, T)
        .box(L, H * 0.28, T * 1.25, 0, H * 0.72, 0)
        .build();
}
/** 挡墙：梯形截面（重力式） */
export function makeRetainingWall(p) {
    const L = need('length', p.length);
    const H = need('height', p.height);
    const B = need('baseWidth', p.baseWidth);
    const T = need('topWidth', p.topWidth);
    if (T > B)
        throw new SceneError('E_INVALID_ARGUMENT', 'topWidth cannot exceed baseWidth', { T, B });
    // 重力式挡墙：下部全宽、上部收窄。用两段箱体近似梯形截面
    const lowerH = H * 0.55;
    return new GeoBuilder()
        .box(L, lowerH, B)
        .box(L, H - lowerH, T, 0, lowerH, (B - T) / 2)
        .build();
}
/** 边坡：楔形体 */
export function makeSlope(p) {
    const L = need('length', p.length);
    const H = need('height', p.height);
    const R = need('run', p.run);
    return new GeoBuilder().prism([
        [-L / 2, 0],
        [L / 2, 0],
        [L / 2, -R],
        [-L / 2, -R * 0.15],
    ], H).build();
}
/** 排水沟：U 形槽（两侧壁 + 底板） */
export function makeDrainage(p) {
    const L = need('length', p.length);
    const W = need('width', p.width);
    const D = need('depth', p.depth);
    const t = Math.max(0.06, p.wallThickness ?? W * 0.18);
    return new GeoBuilder()
        .box(L, D * 0.3, W)
        .box(L, D * 0.7, t, 0, D * 0.3, -W / 2 + t / 2)
        .box(L, D * 0.7, t, 0, D * 0.3, W / 2 - t / 2)
        .build();
}
/** 涵洞：方涵，四壁 + 顶板 */
export function makeCulvert(p) {
    const L = need('length', p.length);
    const W = need('width', p.width);
    const H = need('height', p.height);
    const t = Math.max(0.12, p.wallThickness ?? Math.min(W, H) * 0.12);
    return new GeoBuilder()
        .box(L, t, W) // 底板
        .box(L, H - t, t, 0, t, -W / 2 + t / 2)
        .box(L, H - t, t, 0, t, W / 2 - t / 2)
        .box(L, t, W, 0, H - t, 0) // 顶板
        .build();
}
/** 施工围挡：彩钢面板 + 立柱 */
export function makeSiteFence(p) {
    const L = need('length', p.length);
    const H = need('height', p.height);
    const T = need('thickness', p.thickness);
    const sp = Math.max(1.5, p.postSpacing ?? 3.2);
    const b = new GeoBuilder().box(L, H * 0.92, T, 0, H * 0.08, 0);
    const n = Math.max(1, Math.round(L / sp));
    for (let i = 0; i <= n; i++) {
        const x = -L / 2 + (L * i) / n;
        b.box(0.1, H, 0.1, x, 0, 0);
    }
    return b.build();
}
/** 办公板房：箱体 + 出檐屋顶 */
export function makeSiteOffice(p) {
    const L = need('length', p.length);
    const W = need('width', p.width);
    const H = need('height', p.height);
    return new GeoBuilder()
        .box(L, H, W)
        .box(L * 1.04, H * 0.06, W * 1.08, 0, H, 0)
        .build();
}
/** 施工便道 */
export function makeTemporaryRoad(p) {
    return new GeoBuilder().box(need('length', p.length), need('thickness', p.thickness), need('width', p.width)).build();
}
/** 龙门吊：四条腿 + 两侧主梁 + 横联 */
export function makeGantryCrane(p) {
    const S = need('span', p.span);
    const H = need('height', p.height);
    const L = need('length', p.length);
    const lw = Math.max(0.4, p.legWidth ?? Math.min(S, H) * 0.04);
    const b = new GeoBuilder();
    const hx = L / 2 - lw / 2;
    const hz = S / 2 - lw / 2;
    for (const x of [-hx, hx]) {
        for (const z of [-hz, hz])
            b.box(lw, H, lw, x, 0, z);
    }
    // 两侧主梁（沿桥长方向），顶面与总高对齐
    for (const z of [-hz, hz])
        b.box(L, lw * 1.2, lw, 0, H - lw * 1.2, z);
    // 横联
    b.box(lw * 1.1, lw, S, 0, H - lw * 1.4, 0);
    return b.build();
}
/** 架桥机：单主梁 + 前后支腿 */
export function makeLaunchingGantry(p) {
    const L = need('length', p.length);
    const W = need('width', p.width);
    const H = need('height', p.height);
    const bw = W * 0.12;
    const b = new GeoBuilder();
    b.box(L, bw, W * 0.18, 0, H - bw, 0); // 主梁
    for (const x of [-L / 2 + 3, 0, L / 2 - 3]) {
        b.box(bw, H - bw, bw, x, 0, -W / 2 + bw / 2);
        b.box(bw, H - bw, bw, x, 0, W / 2 - bw / 2);
    }
    return b.build();
}
/** 柱：方柱或圆柱 */
export function makeColumn(p) {
    const H = need('height', p.height);
    if (p.diameter && p.diameter > 0)
        return new GeoBuilder().cylinder(need('diameter', p.diameter) / 2, H, 16).build();
    return new GeoBuilder().box(need('width', p.width), H, need('depth', p.depth)).build();
}
export function makeWall(p) {
    return new GeoBuilder().box(need('length', p.length), need('height', p.height), need('thickness', p.thickness)).build();
}
export function makeBeam(p) {
    return new GeoBuilder().box(need('length', p.length), need('height', p.height), need('width', p.width)).build();
}
//# sourceMappingURL=components-misc.js.map