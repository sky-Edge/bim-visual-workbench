/**
 * 几何构造器：把一堆简单体拼成一个 GeometryData。
 *
 * 三条约定：
 * 1. 原点在**底面中心**，向 +Y 生长。摆放时对象的 y 就是标高，不用记偏移。
 * 2. 全部用面法线（平坦着色）。工程体量要的是棱角，不是圆滑。
 * 3. 输出纯数据，不持有场景状态，不进 GPU。
 */

import { boundsFromPositions, type Bounds3, type GeometryData } from '@bimvz/core-types'

type Vec2 = [number, number]
type Vec3 = [number, number, number]
export type Axis3 = 'x' | 'y' | 'z'

export class GeoBuilder {
  private pos: number[] = []
  private nor: number[] = []
  private uvs: number[] = []
  private idx: number[] = []

  /** 当前顶点数 */
  private get vcount(): number {
    return this.pos.length / 3
  }

  /** 加一个四边形面（p0→p1→p2→p3 逆时针），法线由叉积算 */
  private face(p0: number[], p1: number[], p2: number[], p3: number[]): void {
    this.faceRaw(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2])
  }

  private faceRaw(
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
    x3: number, y3: number, z3: number,
  ): void {
    const base = this.vcount
    const ux = x1 - x0, uy = y1 - y0, uz = z1 - z0
    const vx = x2 - x0, vy = y2 - y0, vz = z2 - z0
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz) || 1
    nx /= len
    ny /= len
    nz /= len
    this.pos.push(x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3)
    this.nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz)
    this.uvs.push(0, 0, 1, 0, 1, 1, 0, 1)
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }

  /** 加一个三角形面 */
  private tri(p0: number[], p1: number[], p2: number[]): void {
    this.triRaw(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2])
  }

  private triRaw(
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
  ): void {
    const base = this.vcount
    const ux = x1 - x0, uy = y1 - y0, uz = z1 - z0
    const vx = x2 - x0, vy = y2 - y0, vz = z2 - z0
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz) || 1
    nx /= len
    ny /= len
    nz /= len
    this.pos.push(x0, y0, z0, x1, y1, z1, x2, y2, z2)
    this.nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz)
    this.uvs.push(0, 0, 1, 0, 0.5, 1)
    this.idx.push(base, base + 1, base + 2)
  }

  /** 长方体：底面中心在 (cx, cy, cz)，向 +Y 生长 */
  box(w: number, h: number, d: number, cx = 0, cy = 0, cz = 0, rotY = 0): this {
    const hw = w / 2
    const hd = d / 2
    const c = Math.cos(rotY)
    const s = Math.sin(rotY)
    const hc = hw * c
    const hs = hw * s
    const dc = hd * c
    const ds = hd * s
    // 4 个水平角点（a: -hw,-hd; b: hw,-hd; cc: hw,hd; dd: -hw,hd）
    const ax = cx - hc + ds, az = cz - hs - dc
    const bx = cx + hc + ds, bz = cz + hs - dc
    const cxp = cx + hc - ds, czp = cz + hs + dc
    const dx = cx - hc - ds, dz = cz - hs + dc
    const y0 = cy
    const y1 = cy + h
    this.faceRaw(dx, y0, dz, cxp, y0, czp, cxp, y1, czp, dx, y1, dz) // 前 +z
    this.faceRaw(bx, y0, bz, ax, y0, az, ax, y1, az, bx, y1, bz) // 后 -z
    this.faceRaw(cxp, y0, czp, bx, y0, bz, bx, y1, bz, cxp, y1, czp) // 右 +x
    this.faceRaw(ax, y0, az, dx, y0, dz, dx, y1, dz, ax, y1, az) // 左 -x
    this.faceRaw(dx, y1, dz, cxp, y1, czp, bx, y1, bz, ax, y1, az) // 顶
    this.faceRaw(ax, y0, az, bx, y0, bz, cxp, y0, czp, dx, y0, dz) // 底
    return this
  }

  /** 圆柱 / 圆台：rTop 缺省等于 r */
  cylinder(r: number, h: number, seg = 16, cx = 0, cy = 0, cz = 0, rTop?: number): this {
    const rt = rTop ?? r
    // 分段取 4 的倍数：这样 ±x、±z 四个方向都有顶点落在圆上，
    // 包围盒才等于直径。用 14 段时 z 方向会短 2.5%，量尺寸会量错。
    const s = Math.max(4, Math.round(seg / 4) * 4)
    const step = (Math.PI * 2) / s
    const y1 = cy + h
    let prevCos = 1
    let prevSin = 0
    for (let i = 0; i < s; i++) {
      const a1 = (i + 1) * step
      const curCos = i === s - 1 ? 1 : Math.cos(a1)
      const curSin = i === s - 1 ? 0 : Math.sin(a1)
      const b0x = cx + prevCos * r, b0z = cz + prevSin * r
      const b1x = cx + curCos * r, b1z = cz + curSin * r
      if (rt < 1e-6) {
        this.triRaw(b1x, cy, b1z, b0x, cy, b0z, cx, y1, cz)
      } else {
        const t0x = cx + prevCos * rt, t0z = cz + prevSin * rt
        const t1x = cx + curCos * rt, t1z = cz + curSin * rt
        this.faceRaw(b1x, cy, b1z, b0x, cy, b0z, t0x, y1, t0z, t1x, y1, t1z)
        this.triRaw(cx, y1, cz, t1x, y1, t1z, t0x, y1, t0z)
      }
      // 底盖（法线朝 -Y）
      this.triRaw(cx, cy, cz, b0x, cy, b0z, b1x, cy, b1z)
      prevCos = curCos
      prevSin = curSin
    }
    return this
  }

  /** 圆锥 */
  cone(r: number, h: number, seg = 16, cx = 0, cy = 0, cz = 0): this {
    return this.cylinder(r, h, seg, cx, cy, cz, 0)
  }

  /** 球：球心在 (cx, cy + r, cz) */
  sphere(r: number, seg = 16, cx = 0, cy = 0, cz = 0): this {
    const segs = Math.max(4, Math.round(seg / 4) * 4)
    const rings = Math.max(4, Math.floor(segs / 2))
    for (let j = 0; j < rings; j++) {
      const v0 = (j / rings) * Math.PI
      const v1 = ((j + 1) / rings) * Math.PI
      for (let i = 0; i < segs; i++) {
        const u0 = (i / segs) * Math.PI * 2
        const u1 = ((i + 1) / segs) * Math.PI * 2
        const p = (u: number, v: number): number[] => [
          cx + Math.sin(v) * Math.cos(u) * r,
          cy + r + Math.cos(v) * r,
          cz + Math.sin(v) * Math.sin(u) * r,
        ]
        this.face(p(u0, v0), p(u1, v0), p(u1, v1), p(u0, v1))
      }
    }
    return this
  }

  /** 胶囊：圆柱 + 上下半球近似（用缩放球） */
  capsule(r: number, h: number, seg = 12, cx = 0, cy = 0, cz = 0): this {
    const bodyH = Math.max(0, h - r * 2)
    this.cylinder(r, bodyH, seg, cx, cy + r, cz)
    this.sphere(r, seg, cx, cy, cz)
    this.sphere(r, seg, cx, cy + h - r * 2, cz)
    return this
  }

  /** 环体：躺在 XZ 平面上 */
  torus(R: number, r: number, seg = 16, ringSeg = 8, cx = 0, cy = 0, cz = 0): this {
    for (let i = 0; i < seg; i++) {
      const u0 = (i / seg) * Math.PI * 2
      const u1 = ((i + 1) / seg) * Math.PI * 2
      for (let j = 0; j < ringSeg; j++) {
        const v0 = (j / ringSeg) * Math.PI * 2
        const v1 = ((j + 1) / ringSeg) * Math.PI * 2
        const p = (u: number, v: number): number[] => [
          cx + (R + r * Math.cos(v)) * Math.cos(u),
          cy + r + r * Math.sin(v),
          cz + (R + r * Math.cos(v)) * Math.sin(u),
        ]
        this.face(p(u0, v0), p(u1, v0), p(u1, v1), p(u0, v1))
      }
    }
    return this
  }

  /** 圆盘：水平单面 */
  disc(r: number, seg = 24, cx = 0, cy = 0, cz = 0): this {
    const step = (Math.PI * 2) / seg
    for (let i = 0; i < seg; i++) {
      const a0 = i * step
      const a1 = (i + 1) * step
      this.tri(
        [cx, cy, cz],
        [cx + Math.cos(a1) * r, cy, cz + Math.sin(a1) * r],
        [cx + Math.cos(a0) * r, cy, cz + Math.sin(a0) * r],
      )
    }
    return this
  }

  /** 水平矩形面（Plane） */
  plane(w: number, d: number, cx = 0, cy = 0, cz = 0, rotY = 0): this {
    const hw = w / 2
    const hd = d / 2
    const c = Math.cos(rotY)
    const s = Math.sin(rotY)
    const P = (x: number, z: number): number[] => [cx + x * c - z * s, cy, cz + x * s + z * c]
    this.face(P(-hw, hd), P(hw, hd), P(hw, -hd), P(-hw, -hd))
    return this
  }

  /** 任意多边形沿 +Y 拉伸（自动统一绕序，确保侧面与顶底法线均严格朝外） */
  prism(points: Vec2[], h: number, cx = 0, cy = 0, cz = 0, rotY = 0): this {
    if (points.length < 3) return this
    // XZ 平面自上而下看（+Y 朝向观察者）：面积和 sum(x_i*z_{i+1} - x_{i+1}*z_i) < 0 为逆时针
    let signed2 = 0
    for (let i = 0; i < points.length; i++) {
      const a = points[i]
      const b = points[(i + 1) % points.length]
      signed2 += a[0] * b[1] - b[0] * a[1]
    }
    const pts = signed2 > 0 ? [...points].reverse() : points
    const c = Math.cos(rotY)
    const s = Math.sin(rotY)
    const P = (p: Vec2, y: number): number[] => [
      cx + p[0] * c - p[1] * s,
      cy + y,
      cz + p[0] * s + p[1] * c,
    ]
    // 侧面（法线严格朝外）
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]
      const b = pts[(i + 1) % pts.length]
      this.face(P(a, 0), P(b, 0), P(b, h), P(a, h))
    }
    // 顶面（法线朝 +Y）与底面（法线朝 -Y）
    for (let i = 1; i < pts.length - 1; i++) {
      this.tri(P(pts[0], h), P(pts[i], h), P(pts[i + 1], h))
      this.tri(P(pts[0], 0), P(pts[i + 1], 0), P(pts[i], 0))
    }
    return this
  }

  /** 楔形：底面矩形，顶面收成一条边（沿 x 方向） */
  wedge(w: number, h: number, d: number, cx = 0, cy = 0, cz = 0, rotY = 0): this {
    const hw = w / 2
    const hd = d / 2
    const c = Math.cos(rotY)
    const s = Math.sin(rotY)
    const P = (x: number, y: number, z: number): number[] => [
      cx + x * c - z * s,
      cy + y,
      cz + x * s + z * c,
    ]
    const a = P(-hw, 0, -hd)
    const b = P(hw, 0, -hd)
    const cc = P(hw, 0, hd)
    const dd = P(-hw, 0, hd)
    const e = P(0, h, -hd)
    const f = P(0, h, hd)
    this.face(a, b, e, e) // 背面（退化四边形 → 三角形）
    this.face(cc, dd, f, f) // 前面
    this.face(dd, a, e, f) // 左斜面
    this.face(b, cc, f, e) // 右斜面
    this.face(a, dd, cc, b) // 底
    return this
  }

  /** 四棱锥 */
  pyramid(w: number, h: number, d: number, cx = 0, cy = 0, cz = 0, rotY = 0): this {
    const hw = w / 2
    const hd = d / 2
    const c = Math.cos(rotY)
    const s = Math.sin(rotY)
    const P = (x: number, y: number, z: number): number[] => [
      cx + x * c - z * s,
      cy + y,
      cz + x * s + z * c,
    ]
    const a = P(-hw, 0, -hd)
    const b = P(hw, 0, -hd)
    const cc = P(hw, 0, hd)
    const dd = P(-hw, 0, hd)
    const apex = P(0, h, 0)
    this.tri(a, b, apex)
    this.tri(b, cc, apex)
    this.tri(cc, dd, apex)
    this.tri(dd, a, apex)
    this.face(a, dd, cc, b)
    return this
  }

  /** 空心圆管：内外两层 + 上下环面 */
  tube(rOuter: number, rInner: number, h: number, seg = 20, cx = 0, cy = 0, cz = 0): this {
    const s = Math.max(4, Math.round(seg / 4) * 4)
    const step = (Math.PI * 2) / s
    for (let i = 0; i < s; i++) {
      const a0 = i * step
      const a1 = (i + 1) * step
      const o0b = [cx + Math.cos(a0) * rOuter, cy, cz + Math.sin(a0) * rOuter]
      const o1b = [cx + Math.cos(a1) * rOuter, cy, cz + Math.sin(a1) * rOuter]
      const o0t = [cx + Math.cos(a0) * rOuter, cy + h, cz + Math.sin(a0) * rOuter]
      const o1t = [cx + Math.cos(a1) * rOuter, cy + h, cz + Math.sin(a1) * rOuter]
      const i0b = [cx + Math.cos(a0) * rInner, cy, cz + Math.sin(a0) * rInner]
      const i1b = [cx + Math.cos(a1) * rInner, cy, cz + Math.sin(a1) * rInner]
      const i0t = [cx + Math.cos(a0) * rInner, cy + h, cz + Math.sin(a0) * rInner]
      const i1t = [cx + Math.cos(a1) * rInner, cy + h, cz + Math.sin(a1) * rInner]
      this.face(o1b, o0b, o0t, o1t) // 外壁（法线朝外）
      this.face(i0b, i1b, i1t, i0t) // 内壁（法线朝内）
      this.face(i1t, i0t, o0t, o1t) // 顶环（法线朝 +Y）
      this.face(i0b, i1b, o1b, o0b) // 底环（法线朝 -Y）
    }
    return this
  }

  /**
   * 写入单个自定义法线与 UV 的顶点，返回顶点索引。
   * 供圆润平滑原语与高复用机械部件构造平滑网格使用。
   */
  pushVertex(
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number,
  ): number {
    const idx = this.vcount
    const len = Math.hypot(nx, ny, nz)
    const inv = len > 1e-9 ? 1 / len : 0
    this.pos.push(px, py, pz)
    this.nor.push(inv > 0 ? nx * inv : 0, inv > 0 ? ny * inv : 1, inv > 0 ? nz * inv : 0)
    this.uvs.push(u, v)
    return idx
  }

  /** 按右手定则（外法线 CCW）追加一个索引三角形 */
  pushTriIdx(i0: number, i1: number, i2: number): this {
    this.idx.push(i0, i1, i2)
    return this
  }

  /** 按右手定则（外法线 CCW）追加一个索引四边形（拆分为 2 个三角形） */
  pushQuadIdx(i0: number, i1: number, i2: number, i3: number): this {
    this.idx.push(i0, i1, i2, i0, i2, i3)
    return this
  }

  /** 追加带平滑顶点法线与自定义 UV 的三角形 */
  pushSmoothTri(
    p0: Vec3,
    n0: Vec3,
    uv0: Vec2,
    p1: Vec3,
    n1: Vec3,
    uv1: Vec2,
    p2: Vec3,
    n2: Vec3,
    uv2: Vec2,
  ): this {
    const i0 = this.pushVertex(p0[0], p0[1], p0[2], n0[0], n0[1], n0[2], uv0[0], uv0[1])
    const i1 = this.pushVertex(p1[0], p1[1], p1[2], n1[0], n1[1], n1[2], uv1[0], uv1[1])
    const i2 = this.pushVertex(p2[0], p2[1], p2[2], n2[0], n2[1], n2[2], uv2[0], uv2[1])
    return this.pushTriIdx(i0, i1, i2)
  }

  /** 追加带平滑顶点法线与自定义 UV 的四边形 */
  pushSmoothQuad(
    p0: Vec3,
    n0: Vec3,
    uv0: Vec2,
    p1: Vec3,
    n1: Vec3,
    uv1: Vec2,
    p2: Vec3,
    n2: Vec3,
    uv2: Vec2,
    p3: Vec3,
    n3: Vec3,
    uv3: Vec2,
  ): this {
    const i0 = this.pushVertex(p0[0], p0[1], p0[2], n0[0], n0[1], n0[2], uv0[0], uv0[1])
    const i1 = this.pushVertex(p1[0], p1[1], p1[2], n1[0], n1[1], n1[2], uv1[0], uv1[1])
    const i2 = this.pushVertex(p2[0], p2[1], p2[2], n2[0], n2[1], n2[2], uv2[0], uv2[1])
    const i3 = this.pushVertex(p3[0], p3[1], p3[2], n3[0], n3[1], n3[2], uv3[0], uv3[1])
    return this.pushQuadIdx(i0, i1, i2, i3)
  }

  /**
   * 12 棱 8 角全圆润平滑长方体（中心在 (cx, cy, cz)，尺寸 w × h × d）。
   *
   * 算法：将 6 个细分立方体面按精确解析投影映射到「内芯长方体 + 半径 r 球」的闵可夫斯基和表面，
   * 法线即精确解析球面/柱面外法线，相邻面 45° 接缝处位置与法线逐位一致，C∞ 平滑无折痕，
   * UV 按世界米数做各面主方向盒投影，杜绝烤漆与贴图拉伸。
   */
  addRoundedBox(
    cx: number,
    cy: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    r = 0.1,
    seg = 4,
  ): this {
    const hx = w / 2
    const hy = h / 2
    const hz = d / 2
    const maxR = Math.min(hx, hy, hz) * 0.98
    const rad = Math.max(0, Math.min(r, maxR))
    const s = Math.max(1, Math.min(16, Math.round(seg)))

    // 半径极小时退化为带世界米数 UV 的洁净长方体
    if (rad < 1e-5) {
      const faces: Array<{ U: Vec3; V: Vec3; W: Vec3; hu: number; hv: number; hw: number }> = [
        { U: [1, 0, 0], V: [0, 1, 0], W: [0, 0, 1], hu: hx, hv: hy, hw: hz },
        { U: [-1, 0, 0], V: [0, 1, 0], W: [0, 0, -1], hu: hx, hv: hy, hw: hz },
        { U: [0, 0, -1], V: [0, 1, 0], W: [1, 0, 0], hu: hz, hv: hy, hw: hx },
        { U: [0, 0, 1], V: [0, 1, 0], W: [-1, 0, 0], hu: hz, hv: hy, hw: hx },
        { U: [1, 0, 0], V: [0, 0, -1], W: [0, 1, 0], hu: hx, hv: hz, hw: hy },
        { U: [1, 0, 0], V: [0, 0, 1], W: [0, -1, 0], hu: hx, hv: hz, hw: hy },
      ]
      for (const f of faces) {
        const pt = (su: number, sv: number): Vec3 => [
          cx + su * f.hu * f.U[0] + sv * f.hv * f.V[0] + f.hw * f.W[0],
          cy + su * f.hu * f.U[1] + sv * f.hv * f.V[1] + f.hw * f.W[1],
          cz + su * f.hu * f.U[2] + sv * f.hv * f.V[2] + f.hw * f.W[2],
        ]
        this.pushSmoothQuad(
          pt(-1, -1), f.W, [0, 0],
          pt(1, -1), f.W, [f.hu * 2, 0],
          pt(1, 1), f.W, [f.hu * 2, f.hv * 2],
          pt(-1, 1), f.W, [0, f.hv * 2],
        )
      }
      return this
    }

    const ix = hx - rad
    const iy = hy - rad
    const iz = hz - rad

    // 六个面的右手局部基 (U × V = W，W 严格朝外)
    const faces: Array<{
      U: Vec3
      V: Vec3
      W: Vec3
      cu: number
      cv: number
      cw: number
      hu: number
      hv: number
    }> = [
      { U: [1, 0, 0], V: [0, 1, 0], W: [0, 0, 1], cu: ix, cv: iy, cw: iz, hu: hx, hv: hy }, // +Z
      { U: [-1, 0, 0], V: [0, 1, 0], W: [0, 0, -1], cu: ix, cv: iy, cw: iz, hu: hx, hv: hy }, // -Z
      { U: [0, 0, -1], V: [0, 1, 0], W: [1, 0, 0], cu: iz, cv: iy, cw: ix, hu: hz, hv: hy }, // +X
      { U: [0, 0, 1], V: [0, 1, 0], W: [-1, 0, 0], cu: iz, cv: iy, cw: ix, hu: hz, hv: hy }, // -X
      { U: [1, 0, 0], V: [0, 0, -1], W: [0, 1, 0], cu: ix, cv: iz, cw: iy, hu: hx, hv: hz }, // +Y
      { U: [1, 0, 0], V: [0, 0, 1], W: [0, -1, 0], cu: ix, cv: iz, cw: iy, hu: hx, hv: hz }, // -Y
    ]

    // 1D 采样：前 s+1 点覆盖 [-45°, 0°] 倒圆，后 s+1 点覆盖 [0°, +45°] 倒圆，中间跨度为平坦面
    const count = 2 * s + 2
    const qSamples: number[] = new Array(count)
    const signSamples: number[] = new Array(count)
    for (let i = 0; i <= s; i++) {
      const t = (s - i) / s // 1 -> 0
      qSamples[i] = -Math.tan((t * Math.PI) / 4)
      signSamples[i] = -1
    }
    for (let i = 0; i <= s; i++) {
      const t = i / s // 0 -> 1
      qSamples[s + 1 + i] = Math.tan((t * Math.PI) / 4)
      signSamples[s + 1 + i] = 1
    }

    for (const f of faces) {
      const grid: number[] = new Array(count * count)
      for (let j = 0; j < count; j++) {
        const qv = qSamples[j]
        const coreV = signSamples[j] * f.cv
        for (let i = 0; i < count; i++) {
          const qu = qSamples[i]
          const coreU = signSamples[i] * f.cu
          const invLen = 1 / Math.hypot(qu, qv, 1)
          const nu = qu * invLen
          const nv = qv * invLen
          const nw = invLen

          const nx = nu * f.U[0] + nv * f.V[0] + nw * f.W[0]
          const ny = nu * f.U[1] + nv * f.V[1] + nw * f.W[1]
          const nz = nu * f.U[2] + nv * f.V[2] + nw * f.W[2]

          const lx = coreU * f.U[0] + coreV * f.V[0] + f.cw * f.W[0] + rad * nx
          const ly = coreU * f.U[1] + coreV * f.V[1] + f.cw * f.W[1] + rad * ny
          const lz = coreU * f.U[2] + coreV * f.V[2] + f.cw * f.W[2] + rad * nz

          // 按该面主方向世界米数投影 UV
          const uCoord = lx * f.U[0] + ly * f.U[1] + lz * f.U[2] + f.hu
          const vCoord = lx * f.V[0] + ly * f.V[1] + lz * f.V[2] + f.hv

          grid[j * count + i] = this.pushVertex(
            cx + lx,
            cy + ly,
            cz + lz,
            nx,
            ny,
            nz,
            uCoord,
            vCoord,
          )
        }
      }

      for (let j = 0; j < count - 1; j++) {
        for (let i = 0; i < count - 1; i++) {
          const v00 = grid[j * count + i]
          const v10 = grid[j * count + i + 1]
          const v11 = grid[(j + 1) * count + i + 1]
          const v01 = grid[(j + 1) * count + i]
          this.pushQuadIdx(v00, v10, v11, v01)
        }
      }
    }
    return this
  }

  /**
   * 旋转体生成器（Lathe）：将 2D 截面 profile: Array<[radius, axisPos]> 绕 axis 旋转 360°。
   *
   * 约定：
   * - 原点在 (cx, cy, cz)，axisPos 为沿 axis 的偏移，radius >= 0 为径向距离。
   * - 开放截面推荐按 axisPos 从小到大排列（闭合截面在 (r, a) 平面内逆时针 CCW），外法线自动朝外。
   * - 截面平滑弧段自动插值平滑法线，遇到重复点或折角 > 52° 时自动拆缝保留清晰折线。
   * - 极点 (r ≈ 0) 发出无退化扇形三角，连续环向 UV：u = theta / (2π), v = arcLen（米）。
   */
  addLathe(
    cx: number,
    cy: number,
    cz: number,
    profile: Array<[number, number]>,
    radialSeg = 24,
    axis: Axis3 = 'y',
    closedEnds = false,
  ): this {
    if (profile.length < 2) return this

    // 整理截面点，支持 closedEnds 自动补封底/顶
    const pts: Array<[number, number]> = []
    if (closedEnds && profile[0][0] > 1e-6) {
      pts.push([0, profile[0][1]])
      pts.push([profile[0][0], profile[0][1]]) // 重复角点确保平盖与外壁法线分缝
    }
    for (const p of profile) {
      pts.push([Math.max(0, p[0]), p[1]])
    }
    if (closedEnds && profile[profile.length - 1][0] > 1e-6) {
      const last = profile[profile.length - 1]
      pts.push([last[0], last[1]])
      pts.push([0, last[1]])
    }

    // 判定是否首尾闭合的环形截面（如轮胎断面），若是且绕序为顺时针则自动翻转确保正体积
    const isClosedLoop =
      !closedEnds &&
      pts.length >= 4 &&
      Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-5
    if (isClosedLoop) {
      let area2 = 0
      for (let k = 0; k < pts.length - 1; k++) {
        area2 += pts[k][0] * pts[k + 1][1] - pts[k + 1][0] * pts[k][1]
      }
      if (area2 < 0) pts.reverse()
    }

    // 右手局部基：E1 × E2 = Axis
    let E1: Vec3
    let E2: Vec3
    let AX: Vec3
    if (axis === 'y') {
      E1 = [1, 0, 0]
      E2 = [0, 0, -1]
      AX = [0, 1, 0]
    } else if (axis === 'x') {
      E1 = [0, 1, 0]
      E2 = [0, 0, 1]
      AX = [1, 0, 0]
    } else {
      E1 = [1, 0, 0]
      E2 = [0, 1, 0]
      AX = [0, 0, 1]
    }

    // 计算每段长度与法线 (nr, na) = normalize(da, -dr)
    const segCount = pts.length - 1
    const segLen: number[] = new Array(segCount)
    const segNor: Array<[number, number] | null> = new Array(segCount)
    for (let k = 0; k < segCount; k++) {
      const dr = pts[k + 1][0] - pts[k][0]
      const da = pts[k + 1][1] - pts[k][1]
      const len = Math.hypot(dr, da)
      segLen[k] = len
      if (len > 1e-7) {
        segNor[k] = [da / len, -dr / len]
      } else {
        segNor[k] = null
      }
    }

    // 计算累计弧长
    const arcLen: number[] = new Array(pts.length)
    arcLen[0] = 0
    for (let k = 1; k < pts.length; k++) {
      arcLen[k] = arcLen[k - 1] + segLen[k - 1]
    }

    // 为每条有效线段构造起止双端法线（平滑处取邻段均值，折角 > 52° 或遇零长拆缝点则保留单段法线）
    const creaseCos = Math.cos((52 * Math.PI) / 180)
    const smoothPair = (nA: [number, number] | null, nB: [number, number] | null): [number, number] | null => {
      if (!nA || !nB) return null
      if (nA[0] * nB[0] + nA[1] * nB[1] < creaseCos) return null
      const mx = nA[0] + nB[0]
      const my = nA[1] + nB[1]
      const ml = Math.hypot(mx, my)
      return ml > 1e-7 ? [mx / ml, my / ml] : null
    }

    // 找到首尾有效段，用于闭合截面首尾平滑
    let firstValid = -1
    let lastValid = -1
    for (let k = 0; k < segCount; k++) {
      if (segNor[k]) {
        if (firstValid < 0) firstValid = k
        lastValid = k
      }
    }
    if (firstValid < 0) return this

    const s = Math.max(8, Math.round(radialSeg / 4) * 4)
    const step = (Math.PI * 2) / s
    const cosArr: number[] = new Array(s + 1)
    const sinArr: number[] = new Array(s + 1)
    for (let i = 0; i <= s; i++) {
      const ang = i === s ? 0 : i * step
      cosArr[i] = Math.cos(ang)
      sinArr[i] = Math.sin(ang)
    }

    const emitPoint = (r: number, a: number, nr: number, na: number, cosT: number, sinT: number, u: number, v: number): number => {
      const rx = cosT * E1[0] + sinT * E2[0]
      const ry = cosT * E1[1] + sinT * E2[1]
      const rz = cosT * E1[2] + sinT * E2[2]
      const px = cx + r * rx + a * AX[0]
      const py = cy + r * ry + a * AX[1]
      const pz = cz + r * rz + a * AX[2]
      const nx = nr * rx + na * AX[0]
      const ny = nr * ry + na * AX[1]
      const nz = nr * rz + na * AX[2]
      return this.pushVertex(px, py, pz, nx, ny, nz, u, v)
    }

    // 逐条有效剖面段生成网格，若上下段法线共享则复用顶点行
    let prevTopRing: number[] | null = null
    let prevTopNormal: [number, number] | null = null
    let prevTopIndex = -1

    for (let k = 0; k < segCount; k++) {
      const nCur = segNor[k]
      if (!nCur) {
        prevTopRing = null
        continue
      }

      const [r0, a0] = pts[k]
      const [r1, a1] = pts[k + 1]
      const v0 = arcLen[k]
      const v1 = arcLen[k + 1]

      const nPrev = k > 0 ? segNor[k - 1] : isClosedLoop ? segNor[lastValid] : null
      const nNext = k + 1 < segCount ? segNor[k + 1] : isClosedLoop ? segNor[firstValid] : null

      const nStart: [number, number] = smoothPair(nPrev, nCur) ?? nCur
      const nEnd: [number, number] = smoothPair(nCur, nNext) ?? nCur

      const pole0 = r0 < 1e-6
      const pole1 = r1 < 1e-6
      if (pole0 && pole1) {
        prevTopRing = null
        continue
      }

      if (pole0) {
        // 下端为极点：发出 s 个无退化三角形 (pole_i, top_{i+1}, top_i)
        const topRing: number[] = new Array(s + 1)
        for (let i = 0; i <= s; i++) {
          topRing[i] = emitPoint(r1, a1, nEnd[0], nEnd[1], cosArr[i], sinArr[i], i / s, v1)
        }
        for (let i = 0; i < s; i++) {
          const midAng = (i + 0.5) * step
          const pIdx = emitPoint(
            0,
            a0,
            nStart[0],
            nStart[1],
            Math.cos(midAng),
            Math.sin(midAng),
            (i + 0.5) / s,
            v0,
          )
          this.pushTriIdx(pIdx, topRing[i + 1], topRing[i])
        }
        prevTopRing = topRing
        prevTopNormal = nEnd
        prevTopIndex = k + 1
      } else if (pole1) {
        // 上端为极点：发出 s 个无退化三角形 (bot_i, bot_{i+1}, pole_i)
        let botRing: number[]
        if (
          prevTopRing &&
          prevTopIndex === k &&
          prevTopNormal &&
          Math.abs(prevTopNormal[0] - nStart[0]) < 1e-6 &&
          Math.abs(prevTopNormal[1] - nStart[1]) < 1e-6
        ) {
          botRing = prevTopRing
        } else {
          botRing = new Array(s + 1)
          for (let i = 0; i <= s; i++) {
            botRing[i] = emitPoint(r0, a0, nStart[0], nStart[1], cosArr[i], sinArr[i], i / s, v0)
          }
        }
        for (let i = 0; i < s; i++) {
          const midAng = (i + 0.5) * step
          const pIdx = emitPoint(
            0,
            a1,
            nEnd[0],
            nEnd[1],
            Math.cos(midAng),
            Math.sin(midAng),
            (i + 0.5) / s,
            v1,
          )
          this.pushTriIdx(botRing[i], botRing[i + 1], pIdx)
        }
        prevTopRing = null
        prevTopNormal = null
        prevTopIndex = -1
      } else {
        // 常规环带：复用平滑共享的底行顶点
        let botRing: number[]
        if (
          prevTopRing &&
          prevTopIndex === k &&
          prevTopNormal &&
          Math.abs(prevTopNormal[0] - nStart[0]) < 1e-6 &&
          Math.abs(prevTopNormal[1] - nStart[1]) < 1e-6
        ) {
          botRing = prevTopRing
        } else {
          botRing = new Array(s + 1)
          for (let i = 0; i <= s; i++) {
            botRing[i] = emitPoint(r0, a0, nStart[0], nStart[1], cosArr[i], sinArr[i], i / s, v0)
          }
        }
        const topRing: number[] = new Array(s + 1)
        for (let i = 0; i <= s; i++) {
          topRing[i] = emitPoint(r1, a1, nEnd[0], nEnd[1], cosArr[i], sinArr[i], i / s, v1)
        }
        for (let i = 0; i < s; i++) {
          this.pushQuadIdx(botRing[i], botRing[i + 1], topRing[i + 1], topRing[i])
        }
        prevTopRing = topRing
        prevTopNormal = nEnd
        prevTopIndex = k + 1
      }
    }

    return this
  }

  /**
   * 端面倒圆光滑圆柱/圆台（中心在 (cx, cy, cz)，沿 axis 跨度 [-h/2, +h/2]）。
   * 基于 addLathe 实现，两端为平滑 1/4 圆弧倒角，适合液压缸、钢轮、排气管、支腿、回转支承。
   */
  addChamferCylinder(
    cx: number,
    cy: number,
    cz: number,
    rTop: number,
    rBot: number,
    h: number,
    bevel = 0.06,
    radialSeg = 24,
    axis: Axis3 = 'y',
  ): this {
    const hh = h / 2
    const rt = Math.max(0, rTop)
    const rb = Math.max(0, rBot)
    const minPosR =
      rt > 1e-5 && rb > 1e-5 ? Math.min(rt, rb) : Math.max(rt, rb)
    const b = Math.max(0, Math.min(bevel, h * 0.45, minPosR * 0.45))

    const profile: Array<[number, number]> = []
    const bevelSteps = 4

    // 下端
    if (rb <= 1e-5) {
      profile.push([0, -hh])
    } else if (b < 1e-5) {
      profile.push([0, -hh], [rb, -hh], [rb, -hh])
    } else {
      profile.push([0, -hh])
      const bBot = Math.min(b, rb * 0.85)
      for (let i = 0; i <= bevelSteps; i++) {
        const phi = (i / bevelSteps) * (Math.PI / 2)
        profile.push([rb - bBot + bBot * Math.sin(phi), -hh + bBot * (1 - Math.cos(phi))])
      }
    }

    // 上端
    if (rt <= 1e-5) {
      profile.push([0, hh])
    } else if (b < 1e-5) {
      profile.push([rt, hh], [rt, hh], [0, hh])
    } else {
      const bTop = Math.min(b, rt * 0.85)
      for (let i = 0; i <= bevelSteps; i++) {
        const phi = (i / bevelSteps) * (Math.PI / 2)
        profile.push([rt - bTop + bTop * Math.cos(phi), hh - bTop * (1 - Math.sin(phi))])
      }
      profile.push([0, hh])
    }

    return this.addLathe(cx, cy, cz, profile, radialSeg, axis, false)
  }

  /**
   * 带双端圆弧倒角的 2D 闭合轮廓挤出体（中心在 (cx, cy, cz)，沿 axis 跨度 [-extrudeLen/2, +extrudeLen/2]）。
   *
   * 局部 2D 平面坐标约定：
   * - axis = 'x'：outline2D 为 [z, y]（侧剖面：+Z 前、+Y 上，沿 X 宽出）
   * - axis = 'y'：outline2D 为 [x, z]（俯视剖面：+X 右、+Z 前，沿 Y 挤出）
   * - axis = 'z'：outline2D 为 [x, y]（正视剖面：+X 右、+Y 上，沿 Z 挤出）
   *
   * 支持任意简单凸/凹多边形（端面采用耳切法三角剖分），自动统一外法线绕向，
   * 轮廓圆弧段保持平滑法线、锐角处自动拆缝，前后两端生成 2~3 段圆润倒角。
   */
  addBevelExtrude(
    cx: number,
    cy: number,
    cz: number,
    outline2D: Array<[number, number]>,
    extrudeLen: number,
    bevel = 0.05,
    axis: Axis3 = 'x',
    bevelSeg = 3,
  ): this {
    // 清理连续重合点
    const clean: Vec2[] = []
    for (const p of outline2D) {
      if (clean.length === 0) {
        clean.push([p[0], p[1]])
      } else {
        const prev = clean[clean.length - 1]
        if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 1e-6) {
          clean.push([p[0], p[1]])
        }
      }
    }
    if (clean.length >= 2) {
      const first = clean[0]
      const last = clean[clean.length - 1]
      if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-6) {
        clean.pop()
      }
    }
    if (clean.length < 3 || extrudeLen <= 1e-7) return this

    // 统一为 2D 逆时针 CCW（有向面积 > 0），保证每条边外法线固定为 normalize(dv, -du)
    const origArea = polygonSignedArea2D(clean)
    if (Math.abs(origArea) < 1e-10) return this
    const pts: Vec2[] = origArea < 0 ? [...clean].reverse() : clean
    const n = pts.length

    // 局部三维基：(U, V, W)，s = sign((U × V) · W)
    let U: Vec3
    let V: Vec3
    let W: Vec3
    let basisSign: number
    if (axis === 'x') {
      U = [0, 0, 1]
      V = [0, 1, 0]
      W = [1, 0, 0]
      basisSign = -1
    } else if (axis === 'y') {
      U = [1, 0, 0]
      V = [0, 0, 1]
      W = [0, 1, 0]
      basisSign = -1
    } else {
      U = [1, 0, 0]
      V = [0, 1, 0]
      W = [0, 0, 1]
      basisSign = 1
    }

    const to3D = (u: number, v: number, w: number): Vec3 => [
      cx + u * U[0] + v * V[0] + w * W[0],
      cy + u * U[1] + v * V[1] + w * W[1],
      cz + u * U[2] + v * V[2] + w * W[2],
    ]
    const nTo3D = (nu: number, nv: number, nw: number): Vec3 => [
      nu * U[0] + nv * V[0] + nw * W[0],
      nu * U[1] + nv * V[1] + nw * W[1],
      nu * U[2] + nv * V[2] + nw * W[2],
    ]

    // 每条边的 2D 外法线与长度
    const edgeNor: Vec2[] = new Array(n)
    const edgeLen: number[] = new Array(n)
    for (let i = 0; i < n; i++) {
      const a = pts[i]
      const b = pts[(i + 1) % n]
      const du = b[0] - a[0]
      const dv = b[1] - a[1]
      const len = Math.hypot(du, dv) || 1
      edgeLen[i] = len
      edgeNor[i] = [dv / len, -du / len]
    }

    // 计算每个顶点的斜接内缩向量（用于端面倒角内缩，钳制尖角倍率防外刺）
    const miterVec: Vec2[] = new Array(n)
    for (let i = 0; i < n; i++) {
      const nPrev = edgeNor[(i - 1 + n) % n]
      const nNext = edgeNor[i]
      let mx = nPrev[0] + nNext[0]
      let my = nPrev[1] + nNext[1]
      const ml = Math.hypot(mx, my)
      if (ml < 1e-6) {
        miterVec[i] = [nNext[0], nNext[1]]
      } else {
        mx /= ml
        my /= ml
        const denom = Math.max(0.45, mx * nNext[0] + my * nNext[1])
        const scale = Math.min(2.2, 1 / denom)
        miterVec[i] = [mx * scale, my * scale]
      }
    }

    // 安全倒角深度：确保内缩多边形不翻转不自交
    let b = Math.max(0, Math.min(bevel, extrudeLen * 0.45))
    const makeInsetPoly = (inset: number): Vec2[] =>
      pts.map((p, i) => [p[0] - miterVec[i][0] * inset, p[1] - miterVec[i][1] * inset])
    if (b > 1e-5) {
      const targetArea = Math.abs(origArea) * 0.05
      for (let attempt = 0; attempt < 8; attempt++) {
        const insetPts = makeInsetPoly(b)
        const areaInset = polygonSignedArea2D(insetPts)
        let edgeFlipped = false
        for (let i = 0; i < n; i++) {
          const a0 = pts[i]
          const b0 = pts[(i + 1) % n]
          const a1 = insetPts[i]
          const b1 = insetPts[(i + 1) % n]
          const dot = (b0[0] - a0[0]) * (b1[0] - a1[0]) + (b0[1] - a0[1]) * (b1[1] - a1[1])
          if (dot <= 1e-9) {
            edgeFlipped = true
            break
          }
        }
        if (areaInset > targetArea && !edgeFlipped) break
        b *= 0.5
        if (b < 1e-5) {
          b = 0
          break
        }
      }
    }

    // 构造沿轴向的圆润倒角环序列：(wPos, inset, nw, n2Scale, vArc)
    const halfL = extrudeLen / 2
    const bSeg = Math.max(2, Math.min(8, Math.round(bevelSeg)))
    interface ExtrudeRing {
      w: number
      inset: number
      nw: number
      n2Scale: number
      vArc: number
    }
    const rings: ExtrudeRing[] = []
    if (b < 1e-5) {
      rings.push({ w: -halfL, inset: 0, nw: 0, n2Scale: 1, vArc: 0 })
      rings.push({ w: halfL, inset: 0, nw: 0, n2Scale: 1, vArc: extrudeLen })
    } else {
      let accV = 0
      const arcStep = (b * Math.PI) / (2 * bSeg)
      // -W 端倒角（从端面边缘平滑转入柱面）
      for (let k = 0; k <= bSeg; k++) {
        const phi = (k / bSeg) * (Math.PI / 2)
        rings.push({
          w: -halfL + b * (1 - Math.cos(phi)),
          inset: b * (1 - Math.sin(phi)),
          nw: -Math.cos(phi),
          n2Scale: Math.sin(phi),
          vArc: accV,
        })
        if (k < bSeg) accV += arcStep
      }
      // 中间直身段
      const bodyLen = Math.max(0, extrudeLen - 2 * b)
      accV += bodyLen
      // +W 端倒角（从柱面平滑转入端面边缘）
      for (let k = 0; k <= bSeg; k++) {
        const phi = (k / bSeg) * (Math.PI / 2)
        if (k === 0 && bodyLen < 1e-6) {
          // 跳过重合环，直接由后半倒角承接
          continue
        }
        rings.push({
          w: halfL - b * (1 - Math.sin(phi)),
          inset: b * (1 - Math.cos(phi)),
          nw: Math.sin(phi),
          n2Scale: Math.cos(phi),
          vArc: accV,
        })
        if (k < bSeg) accV += arcStep
      }
    }

    // 展开周长顶点：平滑拐角共享顶点法线，硬折角（夹角 > 42°）拆为双顶点保清晰棱线
    const smoothCos = Math.cos((42 * Math.PI) / 180)
    interface PerimSample {
      ptIdx: number
      n2: Vec2
      uArc: number
    }
    const perimStart: PerimSample[] = new Array(n)
    const perimEnd: PerimSample[] = new Array(n)
    const cumArc: number[] = new Array(n + 1)
    cumArc[0] = 0
    for (let i = 0; i < n; i++) cumArc[i + 1] = cumArc[i] + edgeLen[i]

    const vertSmoothNor: Array<Vec2 | null> = new Array(n)
    for (let i = 0; i < n; i++) {
      const nPrev = edgeNor[(i - 1 + n) % n]
      const nNext = edgeNor[i]
      if (nPrev[0] * nNext[0] + nPrev[1] * nNext[1] >= smoothCos) {
        const mx = nPrev[0] + nNext[0]
        const my = nPrev[1] + nNext[1]
        const ml = Math.hypot(mx, my) || 1
        vertSmoothNor[i] = [mx / ml, my / ml]
      } else {
        vertSmoothNor[i] = null
      }
    }

    for (let i = 0; i < n; i++) {
      const nextI = (i + 1) % n
      perimStart[i] = {
        ptIdx: i,
        n2: vertSmoothNor[i] ?? edgeNor[i],
        uArc: cumArc[i],
      }
      perimEnd[i] = {
        ptIdx: nextI,
        n2: vertSmoothNor[nextI] ?? edgeNor[i],
        uArc: cumArc[i + 1],
      }
    }

    // 逐条边生成全部倒角+直身环带
    const emitQuad = (i0: number, i1: number, i2: number, i3: number): void => {
      if (basisSign > 0) this.pushQuadIdx(i0, i1, i2, i3)
      else this.pushQuadIdx(i0, i3, i2, i1)
    }

    for (let i = 0; i < n; i++) {
      const sA = perimStart[i]
      const sB = perimEnd[i]
      const pA = pts[sA.ptIdx]
      const mA = miterVec[sA.ptIdx]
      const pB = pts[sB.ptIdx]
      const mB = miterVec[sB.ptIdx]

      const colA: number[] = new Array(rings.length)
      const colB: number[] = new Array(rings.length)
      for (let r = 0; r < rings.length; r++) {
        const rg = rings[r]
        const posA = to3D(pA[0] - mA[0] * rg.inset, pA[1] - mA[1] * rg.inset, rg.w)
        const norA = nTo3D(sA.n2[0] * rg.n2Scale, sA.n2[1] * rg.n2Scale, rg.nw)
        colA[r] = this.pushVertex(posA[0], posA[1], posA[2], norA[0], norA[1], norA[2], sA.uArc, rg.vArc)

        const posB = to3D(pB[0] - mB[0] * rg.inset, pB[1] - mB[1] * rg.inset, rg.w)
        const norB = nTo3D(sB.n2[0] * rg.n2Scale, sB.n2[1] * rg.n2Scale, rg.nw)
        colB[r] = this.pushVertex(posB[0], posB[1], posB[2], norB[0], norB[1], norB[2], sB.uArc, rg.vArc)
      }

      for (let r = 0; r < rings.length - 1; r++) {
        emitQuad(colA[r], colB[r], colB[r + 1], colA[r + 1])
      }
    }

    // 前后两个平坦端面（采用耳切法三角剖分，完美支持凹轮廓）
    const capPoly = b > 1e-5 ? makeInsetPoly(b) : pts
    const capTris = earClip2D(capPoly)

    // +W 端盖（法线朝 +W）
    const plusCapVerts: number[] = new Array(n)
    for (let i = 0; i < n; i++) {
      const p3 = to3D(capPoly[i][0], capPoly[i][1], halfL)
      plusCapVerts[i] = this.pushVertex(p3[0], p3[1], p3[2], W[0], W[1], W[2], capPoly[i][0], capPoly[i][1])
    }
    for (let t = 0; t < capTris.length; t += 3) {
      const a = plusCapVerts[capTris[t]]
      const bIdx = plusCapVerts[capTris[t + 1]]
      const c = plusCapVerts[capTris[t + 2]]
      if (basisSign > 0) this.pushTriIdx(a, bIdx, c)
      else this.pushTriIdx(a, c, bIdx)
    }

    // -W 端盖（法线朝 -W）
    const minusCapVerts: number[] = new Array(n)
    for (let i = 0; i < n; i++) {
      const p3 = to3D(capPoly[i][0], capPoly[i][1], -halfL)
      minusCapVerts[i] = this.pushVertex(p3[0], p3[1], p3[2], -W[0], -W[1], -W[2], capPoly[i][0], capPoly[i][1])
    }
    for (let t = 0; t < capTris.length; t += 3) {
      const a = minusCapVerts[capTris[t]]
      const bIdx = minusCapVerts[capTris[t + 1]]
      const c = minusCapVerts[capTris[t + 2]]
      if (basisSign > 0) this.pushTriIdx(a, c, bIdx)
      else this.pushTriIdx(a, bIdx, c)
    }

    return this
  }

  /** 当前是否已经有几何 */
  get isEmpty(): boolean {
    return this.idx.length === 0
  }

  build(): GeometryData {
    const positions = new Float32Array(this.pos)
    const bounds: Bounds3 = boundsFromPositions(positions)
    return {
      positions,
      indices: new Uint32Array(this.idx),
      normals: new Float32Array(this.nor),
      uvs: new Float32Array(this.uvs),
      bounds,
    }
  }
}

/**
 * 2D 闭合多边形转角圆弧倒圆工具：在每个角点插入切线连续圆弧，返回平滑 2D 轮廓。
 * 供驾驶室侧剖面、机舱罩剖面、配重俯视图等圆润部件复用。
 */
export function filletPolygon2D(
  points: Array<[number, number]>,
  radius: number,
  arcSeg = 4,
): Array<[number, number]> {
  const n = points.length
  if (n < 3 || radius <= 1e-5) return points.map((p) => [p[0], p[1]])

  // 确保 CCW 计算转角一致，输出保留原方向
  const area = polygonSignedArea2D(points)
  const pts: Vec2[] = area < 0 ? [...points].reverse() : points
  const seg = Math.max(1, Math.min(16, Math.round(arcSeg)))
  const out: Vec2[] = []

  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n]
    const curr = pts[i]
    const next = pts[(i + 1) % n]

    const v1x = prev[0] - curr[0]
    const v1y = prev[1] - curr[1]
    const v2x = next[0] - curr[0]
    const v2y = next[1] - curr[1]
    const l1 = Math.hypot(v1x, v1y)
    const l2 = Math.hypot(v2x, v2y)
    if (l1 < 1e-6 || l2 < 1e-6) {
      out.push([curr[0], curr[1]])
      continue
    }

    const u1x = v1x / l1
    const u1y = v1y / l1
    const u2x = v2x / l2
    const u2y = v2y / l2

    const dot = Math.max(-1, Math.min(1, u1x * u2x + u1y * u2y))
    const angle = Math.acos(dot)
    if (angle > Math.PI - 0.03 || angle < 0.03) {
      out.push([curr[0], curr[1]])
      continue
    }

    const halfAng = angle / 2
    const tanHalf = Math.tan(halfAng)
    const maxDist = Math.min(l1, l2) * 0.45
    const dist = Math.min(radius / tanHalf, maxDist)
    const effR = dist * tanHalf
    if (effR < 1e-5) {
      out.push([curr[0], curr[1]])
      continue
    }

    // 切点 t1（入边）与 t2（出边）
    const t1x = curr[0] + u1x * dist
    const t1y = curr[1] + u1y * dist
    const t2x = curr[0] + u2x * dist
    const t2y = curr[1] + u2y * dist

    // 圆心沿角平分线向内偏移 effR / sin(halfAng)
    let bx = u1x + u2x
    let by = u1y + u2y
    const bl = Math.hypot(bx, by) || 1
    bx /= bl
    by /= bl
    const centerDist = effR / Math.sin(halfAng)
    const ocx = curr[0] + bx * centerDist
    const ocy = curr[1] + by * centerDist

    const a1 = Math.atan2(t1y - ocy, t1x - ocx)
    const a2 = Math.atan2(t2y - ocy, t2x - ocx)
    let delta = a2 - a1
    while (delta > Math.PI) delta -= Math.PI * 2
    while (delta < -Math.PI) delta += Math.PI * 2

    for (let k = 0; k <= seg; k++) {
      const ang = a1 + (delta * k) / seg
      out.push([ocx + Math.cos(ang) * effR, ocy + Math.sin(ang) * effR])
    }
  }

  return area < 0 ? out.reverse() : out
}

function polygonSignedArea2D(pts: Vec2[]): number {
  let s = 0
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    s += a[0] * b[1] - b[0] * a[1]
  }
  return s * 0.5
}

/** 2D 简单逆时针多边形耳切法三角剖分（返回索引三元组列表） */
function earClip2D(pts: Vec2[]): number[] {
  const n = pts.length
  if (n < 3) return []
  if (n === 3) return [0, 1, 2]

  const cross = (a: Vec2, b: Vec2, c: Vec2): number =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

  const pointInTri = (p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean => {
    const c1 = cross(a, b, p)
    const c2 = cross(b, c, p)
    const c3 = cross(c, a, p)
    return c1 >= -1e-9 && c2 >= -1e-9 && c3 >= -1e-9
  }

  const rem: number[] = []
  for (let i = 0; i < n; i++) rem.push(i)
  const tris: number[] = []

  let guard = n * n + 10
  while (rem.length > 3 && guard-- > 0) {
    const m = rem.length
    let earFound = false

    for (let i = 0; i < m; i++) {
      const iPrev = rem[(i - 1 + m) % m]
      const iCurr = rem[i]
      const iNext = rem[(i + 1) % m]
      const a = pts[iPrev]
      const b = pts[iCurr]
      const c = pts[iNext]

      if (cross(a, b, c) <= 1e-10) continue

      let hasInside = false
      for (let j = 0; j < m; j++) {
        const idx = rem[j]
        if (idx === iPrev || idx === iCurr || idx === iNext) continue
        if (pointInTri(pts[idx], a, b, c)) {
          hasInside = true
          break
        }
      }
      if (!hasInside) {
        tris.push(iPrev, iCurr, iNext)
        rem.splice(i, 1)
        earFound = true
        break
      }
    }

    if (!earFound) {
      // 数值退化兜底：挑最大正叉积角切出，确保终止
      let bestIdx = 0
      let bestCross = -Infinity
      for (let i = 0; i < m; i++) {
        const cVal = cross(pts[rem[(i - 1 + m) % m]], pts[rem[i]], pts[rem[(i + 1) % m]])
        if (cVal > bestCross) {
          bestCross = cVal
          bestIdx = i
        }
      }
      const iPrev = rem[(bestIdx - 1 + m) % m]
      const iCurr = rem[bestIdx]
      const iNext = rem[(bestIdx + 1) % m]
      tris.push(iPrev, iCurr, iNext)
      rem.splice(bestIdx, 1)
    }
  }

  if (rem.length === 3) {
    tris.push(rem[0], rem[1], rem[2])
  }
  return tris
}
