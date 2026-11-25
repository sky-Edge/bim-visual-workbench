/**
 * 几何构造器：把一堆简单体拼成一个 GeometryData。
 *
 * 三条约定：
 * 1. 原点在**底面中心**，向 +Y 生长。摆放时对象的 y 就是标高，不用记偏移。
 * 2. 全部用面法线（平坦着色）。工程体量要的是棱角，不是圆滑。
 * 3. 输出纯数据，不持有场景状态，不进 GPU。
 */
import { boundsFromPositions } from '@bimvz/core-types';
export class GeoBuilder {
    pos = [];
    nor = [];
    uvs = [];
    idx = [];
    /** 当前顶点数 */
    get vcount() {
        return this.pos.length / 3;
    }
    /** 加一个四边形面（p0→p1→p2→p3 逆时针），法线由叉积算 */
    face(p0, p1, p2, p3) {
        const base = this.vcount;
        const n = normalOf(p0, p1, p2);
        for (const p of [p0, p1, p2, p3]) {
            this.pos.push(p[0], p[1], p[2]);
            this.nor.push(n[0], n[1], n[2]);
        }
        this.uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
        this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    /** 加一个三角形面 */
    tri(p0, p1, p2) {
        const base = this.vcount;
        const n = normalOf(p0, p1, p2);
        for (const p of [p0, p1, p2]) {
            this.pos.push(p[0], p[1], p[2]);
            this.nor.push(n[0], n[1], n[2]);
        }
        this.uvs.push(0, 0, 1, 0, 0.5, 1);
        this.idx.push(base, base + 1, base + 2);
    }
    /** 长方体：底面中心在 (cx, cy, cz)，向 +Y 生长 */
    box(w, h, d, cx = 0, cy = 0, cz = 0, rotY = 0) {
        const hw = w / 2;
        const hd = d / 2;
        const c = Math.cos(rotY);
        const s = Math.sin(rotY);
        const P = (x, y, z) => [
            cx + x * c - z * s,
            cy + y,
            cz + x * s + z * c,
        ];
        const a = P(-hw, 0, -hd);
        const b = P(hw, 0, -hd);
        const cc = P(hw, 0, hd);
        const dd = P(-hw, 0, hd);
        const e = P(-hw, h, -hd);
        const f = P(hw, h, -hd);
        const g = P(hw, h, hd);
        const hh = P(-hw, h, hd);
        this.face(dd, cc, g, hh); // 前 +z
        this.face(b, a, e, f); // 后 -z
        this.face(cc, b, f, g); // 右 +x
        this.face(a, dd, hh, e); // 左 -x
        this.face(hh, g, f, e); // 顶
        this.face(a, b, cc, dd); // 底
        return this;
    }
    /** 圆柱 / 圆台：rTop 缺省等于 r */
    cylinder(r, h, seg = 16, cx = 0, cy = 0, cz = 0, rTop) {
        const rt = rTop ?? r;
        // 分段取 4 的倍数：这样 ±x、±z 四个方向都有顶点落在圆上，
        // 包围盒才等于直径。用 14 段时 z 方向会短 2.5%，量尺寸会量错。
        const s = Math.max(4, Math.round(seg / 4) * 4);
        const step = (Math.PI * 2) / s;
        for (let i = 0; i < s; i++) {
            const a0 = i * step;
            const a1 = (i + 1) * step;
            const b0 = [cx + Math.cos(a0) * r, cy, cz + Math.sin(a0) * r];
            const b1 = [cx + Math.cos(a1) * r, cy, cz + Math.sin(a1) * r];
            const t0 = [cx + Math.cos(a0) * rt, cy + h, cz + Math.sin(a0) * rt];
            const t1 = [cx + Math.cos(a1) * rt, cy + h, cz + Math.sin(a1) * rt];
            if (rt < 1e-6)
                this.tri(b0, b1, [cx, cy + h, cz]);
            else
                this.face(b0, b1, t1, t0);
            // 底盖
            this.tri([cx, cy, cz], b1, b0);
            if (rt >= 1e-6)
                this.tri([cx, cy + h, cz], t0, t1);
        }
        return this;
    }
    /** 圆锥 */
    cone(r, h, seg = 16, cx = 0, cy = 0, cz = 0) {
        return this.cylinder(r, h, seg, cx, cy, cz, 0);
    }
    /** 球：球心在 (cx, cy + r, cz) */
    sphere(r, seg = 16, cx = 0, cy = 0, cz = 0) {
        const segs = Math.max(4, Math.round(seg / 4) * 4);
        const rings = Math.max(4, Math.floor(segs / 2));
        for (let j = 0; j < rings; j++) {
            const v0 = (j / rings) * Math.PI;
            const v1 = ((j + 1) / rings) * Math.PI;
            for (let i = 0; i < segs; i++) {
                const u0 = (i / segs) * Math.PI * 2;
                const u1 = ((i + 1) / segs) * Math.PI * 2;
                const p = (u, v) => [
                    cx + Math.sin(v) * Math.cos(u) * r,
                    cy + r + Math.cos(v) * r,
                    cz + Math.sin(v) * Math.sin(u) * r,
                ];
                this.face(p(u0, v0), p(u1, v0), p(u1, v1), p(u0, v1));
            }
        }
        return this;
    }
    /** 胶囊：圆柱 + 上下半球近似（用缩放球） */
    capsule(r, h, seg = 12, cx = 0, cy = 0, cz = 0) {
        const bodyH = Math.max(0, h - r * 2);
        this.cylinder(r, bodyH, seg, cx, cy + r, cz);
        this.sphere(r, seg, cx, cy, cz);
        this.sphere(r, seg, cx, cy + h - r * 2, cz);
        return this;
    }
    /** 环体：躺在 XZ 平面上 */
    torus(R, r, seg = 16, ringSeg = 8, cx = 0, cy = 0, cz = 0) {
        for (let i = 0; i < seg; i++) {
            const u0 = (i / seg) * Math.PI * 2;
            const u1 = ((i + 1) / seg) * Math.PI * 2;
            for (let j = 0; j < ringSeg; j++) {
                const v0 = (j / ringSeg) * Math.PI * 2;
                const v1 = ((j + 1) / ringSeg) * Math.PI * 2;
                const p = (u, v) => [
                    cx + (R + r * Math.cos(v)) * Math.cos(u),
                    cy + r + r * Math.sin(v),
                    cz + (R + r * Math.cos(v)) * Math.sin(u),
                ];
                this.face(p(u0, v0), p(u1, v0), p(u1, v1), p(u0, v1));
            }
        }
        return this;
    }
    /** 圆盘：水平单面 */
    disc(r, seg = 24, cx = 0, cy = 0, cz = 0) {
        const step = (Math.PI * 2) / seg;
        for (let i = 0; i < seg; i++) {
            const a0 = i * step;
            const a1 = (i + 1) * step;
            this.tri([cx, cy, cz], [cx + Math.cos(a1) * r, cy, cz + Math.sin(a1) * r], [cx + Math.cos(a0) * r, cy, cz + Math.sin(a0) * r]);
        }
        return this;
    }
    /** 水平矩形面（Plane） */
    plane(w, d, cx = 0, cy = 0, cz = 0, rotY = 0) {
        const hw = w / 2;
        const hd = d / 2;
        const c = Math.cos(rotY);
        const s = Math.sin(rotY);
        const P = (x, z) => [cx + x * c - z * s, cy, cz + x * s + z * c];
        this.face(P(-hw, hd), P(hw, hd), P(hw, -hd), P(-hw, -hd));
        return this;
    }
    /** 任意多边形沿 +Y 拉伸 */
    prism(points, h, cx = 0, cy = 0, cz = 0, rotY = 0) {
        if (points.length < 3)
            return this;
        const c = Math.cos(rotY);
        const s = Math.sin(rotY);
        const P = (p, y) => [
            cx + p[0] * c - p[1] * s,
            cy + y,
            cz + p[0] * s + p[1] * c,
        ];
        // 侧面
        for (let i = 0; i < points.length; i++) {
            const a = points[i];
            const b = points[(i + 1) % points.length];
            this.face(P(a, 0), P(b, 0), P(b, h), P(a, h));
        }
        // 顶底用扇形三角化（凸多边形足够；凹多边形请拆成多块传进来）
        for (let i = 1; i < points.length - 1; i++) {
            this.tri(P(points[0], h), P(points[i], h), P(points[i + 1], h));
            this.tri(P(points[0], 0), P(points[i + 1], 0), P(points[i], 0));
        }
        return this;
    }
    /** 楔形：底面矩形，顶面收成一条边（沿 x 方向） */
    wedge(w, h, d, cx = 0, cy = 0, cz = 0, rotY = 0) {
        const hw = w / 2;
        const hd = d / 2;
        const c = Math.cos(rotY);
        const s = Math.sin(rotY);
        const P = (x, y, z) => [
            cx + x * c - z * s,
            cy + y,
            cz + x * s + z * c,
        ];
        const a = P(-hw, 0, -hd);
        const b = P(hw, 0, -hd);
        const cc = P(hw, 0, hd);
        const dd = P(-hw, 0, hd);
        const e = P(0, h, -hd);
        const f = P(0, h, hd);
        this.face(a, b, e, e); // 背面（退化四边形 → 三角形）
        this.face(cc, dd, f, f); // 前面
        this.face(dd, a, e, f); // 左斜面
        this.face(b, cc, f, e); // 右斜面
        this.face(a, dd, cc, b); // 底
        return this;
    }
    /** 四棱锥 */
    pyramid(w, h, d, cx = 0, cy = 0, cz = 0, rotY = 0) {
        const hw = w / 2;
        const hd = d / 2;
        const c = Math.cos(rotY);
        const s = Math.sin(rotY);
        const P = (x, y, z) => [
            cx + x * c - z * s,
            cy + y,
            cz + x * s + z * c,
        ];
        const a = P(-hw, 0, -hd);
        const b = P(hw, 0, -hd);
        const cc = P(hw, 0, hd);
        const dd = P(-hw, 0, hd);
        const apex = P(0, h, 0);
        this.tri(a, b, apex);
        this.tri(b, cc, apex);
        this.tri(cc, dd, apex);
        this.tri(dd, a, apex);
        this.face(a, dd, cc, b);
        return this;
    }
    /** 空心圆管：内外两层 + 上下环面 */
    tube(rOuter, rInner, h, seg = 20, cx = 0, cy = 0, cz = 0) {
        const s = Math.max(4, Math.round(seg / 4) * 4);
        const step = (Math.PI * 2) / s;
        for (let i = 0; i < s; i++) {
            const a0 = i * step;
            const a1 = (i + 1) * step;
            const o0b = [cx + Math.cos(a0) * rOuter, cy, cz + Math.sin(a0) * rOuter];
            const o1b = [cx + Math.cos(a1) * rOuter, cy, cz + Math.sin(a1) * rOuter];
            const o0t = [cx + Math.cos(a0) * rOuter, cy + h, cz + Math.sin(a0) * rOuter];
            const o1t = [cx + Math.cos(a1) * rOuter, cy + h, cz + Math.sin(a1) * rOuter];
            const i0b = [cx + Math.cos(a0) * rInner, cy, cz + Math.sin(a0) * rInner];
            const i1b = [cx + Math.cos(a1) * rInner, cy, cz + Math.sin(a1) * rInner];
            const i0t = [cx + Math.cos(a0) * rInner, cy + h, cz + Math.sin(a0) * rInner];
            const i1t = [cx + Math.cos(a1) * rInner, cy + h, cz + Math.sin(a1) * rInner];
            this.face(o0b, o1b, o1t, o0t); // 外壁
            this.face(i1b, i0b, i0t, i1t); // 内壁（法线朝内）
            this.face(i0t, i1t, o1t, o0t); // 顶环
            this.face(i1b, i0b, o0b, o1b); // 底环
        }
        return this;
    }
    /** 当前是否已经有几何 */
    get isEmpty() {
        return this.idx.length === 0;
    }
    build() {
        const positions = new Float32Array(this.pos);
        const bounds = boundsFromPositions(positions);
        return {
            positions,
            indices: new Uint32Array(this.idx),
            normals: new Float32Array(this.nor),
            uvs: new Float32Array(this.uvs),
            bounds,
        };
    }
}
function normalOf(a, b, c) {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    return [nx, ny, nz];
}
//# sourceMappingURL=builder.js.map