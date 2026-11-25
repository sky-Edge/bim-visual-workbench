/**
 * 几何构造器：把一堆简单体拼成一个 GeometryData。
 *
 * 三条约定：
 * 1. 原点在**底面中心**，向 +Y 生长。摆放时对象的 y 就是标高，不用记偏移。
 * 2. 全部用面法线（平坦着色）。工程体量要的是棱角，不是圆滑。
 * 3. 输出纯数据，不持有场景状态，不进 GPU。
 */
import { type GeometryData } from '@bimvz/core-types';
type Vec2 = [number, number];
export declare class GeoBuilder {
    private pos;
    private nor;
    private uvs;
    private idx;
    /** 当前顶点数 */
    private get vcount();
    /** 加一个四边形面（p0→p1→p2→p3 逆时针），法线由叉积算 */
    private face;
    /** 加一个三角形面 */
    private tri;
    /** 长方体：底面中心在 (cx, cy, cz)，向 +Y 生长 */
    box(w: number, h: number, d: number, cx?: number, cy?: number, cz?: number, rotY?: number): this;
    /** 圆柱 / 圆台：rTop 缺省等于 r */
    cylinder(r: number, h: number, seg?: number, cx?: number, cy?: number, cz?: number, rTop?: number): this;
    /** 圆锥 */
    cone(r: number, h: number, seg?: number, cx?: number, cy?: number, cz?: number): this;
    /** 球：球心在 (cx, cy + r, cz) */
    sphere(r: number, seg?: number, cx?: number, cy?: number, cz?: number): this;
    /** 胶囊：圆柱 + 上下半球近似（用缩放球） */
    capsule(r: number, h: number, seg?: number, cx?: number, cy?: number, cz?: number): this;
    /** 环体：躺在 XZ 平面上 */
    torus(R: number, r: number, seg?: number, ringSeg?: number, cx?: number, cy?: number, cz?: number): this;
    /** 圆盘：水平单面 */
    disc(r: number, seg?: number, cx?: number, cy?: number, cz?: number): this;
    /** 水平矩形面（Plane） */
    plane(w: number, d: number, cx?: number, cy?: number, cz?: number, rotY?: number): this;
    /** 任意多边形沿 +Y 拉伸 */
    prism(points: Vec2[], h: number, cx?: number, cy?: number, cz?: number, rotY?: number): this;
    /** 楔形：底面矩形，顶面收成一条边（沿 x 方向） */
    wedge(w: number, h: number, d: number, cx?: number, cy?: number, cz?: number, rotY?: number): this;
    /** 四棱锥 */
    pyramid(w: number, h: number, d: number, cx?: number, cy?: number, cz?: number, rotY?: number): this;
    /** 空心圆管：内外两层 + 上下环面 */
    tube(rOuter: number, rInner: number, h: number, seg?: number, cx?: number, cy?: number, cz?: number): this;
    /** 当前是否已经有几何 */
    get isEmpty(): boolean;
    build(): GeometryData;
}
export {};
//# sourceMappingURL=builder.d.ts.map