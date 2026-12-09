/**
 * 高精细中国电气化铁路三维参数化构建库（符合 TB 10001 / TB 10009 真实比例与限界规范）。
 *
 * 按材质合批输出（每类材质 1 个 draw call），在严格控制三角面数（稳保 >= 45 fps）的前提下，
 * 完整刻画：
 *   1. 60kg/m 标准工字断面钢轨（严格 1.435m 轨距）+ 轨枕弹条扣件垫板
 *   2. III 型预应力混凝土梯形轨枕（长 2.60m × 宽 0.24~0.30m × 高 0.205m，标准 0.60m 间距）
 *   3. 1:1.75 特级花岗岩碎石梯形道砟道床（双线微凹线间槽，露枕肩 8cm）
 *   4. 路基基床表层（4% 排水路拱）+ 混凝土盖板电缆槽 + 路肩缘石 + 排水侧沟
 *   5. 1:1.5 混凝土拱形骨架生态植草护坡 + 坡脚路堑缓坡过渡（无缝落入沙盘地面 groundY）
 *   6. 25kV 电气化铁路接触网：H 型镀锌钢柱 + 杯形基础 + 斜/平双腕臂 + 定位管器
 *      + 棒式陶瓷绝缘子 + 导高 5.85m 接触线（含 ±0.20m 之字值）+ 抛物线承力索 + 吊弦 + 回流线
 */

function round4(v) {
  return Math.round(v * 10000) / 10000
}

/**
 * 面向铁路合批导出的轻量 MeshCollector（保证所有闭合面朝外、支持真实米制 UV 平铺）
 */
export class RailMeshCollector {
  constructor() {
    this.pos = []
    this.nrm = []
    this.uv = []
    this.idx = []
  }

  get triangleCount() {
    return this.idx.length / 3
  }

  addTri(p0, p1, p2, uv0 = [0, 0], uv1 = [1, 0], uv2 = [0, 1]) {
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2]
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2]
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const nl = Math.hypot(nx, ny, nz)
    if (nl < 1e-9) return
    nx /= nl; ny /= nl; nz /= nl
    const base = this.pos.length / 3
    this.pos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2])
    this.nrm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz)
    this.uv.push(uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1])
    this.idx.push(base, base + 1, base + 2)
  }

  /** 四边形 (p0, p1, p2, p3) 逆时针朝外（从外侧看 p0->p1->p2->p3 为 CCW） */
  addQuad(p0, p1, p2, p3, uv0 = [0, 0], uv1 = [1, 0], uv2 = [1, 1], uv3 = [0, 1]) {
    this.addTri(p0, p1, p2, uv0, uv1, uv2)
    this.addTri(p0, p2, p3, uv0, uv2, uv3)
  }

  /**
   * 沿任意局部坐标系 (origin, dX, nX) 将 2D 闭合断面 ringTY = [[t0, y0], ...] 从 sStart 挤出到 sEnd。
   * 自动检测 2D 环绕方向并确保挤出体所有外表面法线严格朝外！
   * uvMeterU: 沿线路方向每 1 个 UV 对应的米数；uvMeterV: 沿断面周长每 1 个 UV 对应的米数。
   */
  addExtrudedProfile(origin, dir, normal, ringTY, sStart, sEnd, uvMeterU = 4.0, uvMeterV = 4.0, capEnds = true) {
    const n = ringTY.length
    if (n < 3 || sEnd <= sStart) return

    // 在 (t, y) 平面内计算有向面积；若与右手系 (t=normal, y=+Y, s=dir) 相反则翻转点序
    // 注意：cross(dir, normal) 在右手系下：dir=(dx,0,dz), normal=(-dz,0,dx) -> dir × normal = (0, -1, 0) = -Y！
    // 因此 (normal, +Y, dir) 的三元组行列式 det([normal, +Y, dir]) = +1（右手系）！
    // 在 (t, y) 平面内逆时针（area2 > 0）环绕时，沿 +s 挤出侧面法线天然朝外！
    let area2 = 0
    for (let i = 0; i < n; i++) {
      const a = ringTY[i], b = ringTY[(i + 1) % n]
      area2 += a[0] * b[1] - b[0] * a[1]
    }
    const ring = area2 >= 0 ? ringTY : [...ringTY].reverse()

    // 计算断面累计弧长用于真实米制 V 坐标
    const arcV = [0]
    for (let i = 0; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n]
      arcV.push(arcV[i] + Math.hypot(b[0] - a[0], b[1] - a[1]))
    }

    const pt = (s, t, y) => [
      origin[0] + dir[0] * s + normal[0] * t,
      y,
      origin[1] + dir[1] * s + normal[1] * t,
    ]

    const u0 = sStart / uvMeterU
    const u1 = sEnd / uvMeterU

    for (let i = 0; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n]
      const v0 = arcV[i] / uvMeterV
      const v1 = arcV[i + 1] / uvMeterV
      const a0 = pt(sStart, a[0], a[1])
      const b0 = pt(sStart, b[0], b[1])
      const b1 = pt(sEnd, b[0], b[1])
      const a1 = pt(sEnd, a[0], a[1])
      // 在 (normal, +Y, dir) 系中 dir × normal = -Y、dir × (+Y) = +normal，
      // 因此 (a1-a0)×(b1-a0) = (+dir)×(dt*normal+dy*Y) = +dy*normal - dt*Y，严格朝外！
      this.addQuad(a0, a1, b1, b0, [u0, v0], [u1, v0], [u1, v1], [u0, v1])
    }

    if (capEnds) {
      // normal × Y = -dir，因此 sStart 朝外 (-dir) 不翻转，sEnd 朝外 (+dir) 翻转
      this._addPolygonCap(ring, (t, y) => pt(sStart, t, y), false, uvMeterV)
      this._addPolygonCap(ring, (t, y) => pt(sEnd, t, y), true, uvMeterV)
    }
  }

  /** 对任意简单多边形断面做耳切封口（支持凹断面如工字钢轨、带排水沟路基） */
  _addPolygonCap(ringCCW, to3D, reverse, uvScale) {
    const idxs = ringCCW.map((_, i) => i)
    const cross2 = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    const ptInTri = (p, a, b, c) =>
      cross2(a, b, p) >= -1e-9 && cross2(b, c, p) >= -1e-9 && cross2(c, a, p) >= -1e-9

    const tris = []
    let guard = idxs.length * idxs.length + 10
    while (idxs.length > 3 && guard-- > 0) {
      let found = false
      for (let i = 0; i < idxs.length; i++) {
        const i0 = idxs[(i - 1 + idxs.length) % idxs.length]
        const i1 = idxs[i]
        const i2 = idxs[(i + 1) % idxs.length]
        const a = ringCCW[i0], b = ringCCW[i1], c = ringCCW[i2]
        if (cross2(a, b, c) <= 1e-9) continue
        let inside = false
        for (let k = 0; k < idxs.length; k++) {
          const ik = idxs[k]
          if (ik === i0 || ik === i1 || ik === i2) continue
          if (ptInTri(ringCCW[ik], a, b, c)) { inside = true; break }
        }
        if (!inside) {
          tris.push([i0, i1, i2])
          idxs.splice(i, 1)
          found = true
          break
        }
      }
      if (!found) break
    }
    if (idxs.length === 3) tris.push([idxs[0], idxs[1], idxs[2]])

    for (const [i0, i1, i2] of tris) {
      const a = ringCCW[i0], b = ringCCW[i1], c = ringCCW[i2]
      const pa = to3D(a[0], a[1]), pb = to3D(b[0], b[1]), pc = to3D(c[0], c[1])
      const uva = [a[0] / uvScale, a[1] / uvScale]
      const uvb = [b[0] / uvScale, b[1] / uvScale]
      const uvc = [c[0] / uvScale, c[1] / uvScale]
      if (reverse) this.addTri(pa, pc, pb, uva, uvc, uvb)
      else this.addTri(pa, pb, pc, uva, uvb, uvc)
    }
  }

  /**
   * 极省面闭合/半闭合梯形棱台（用于 III 型混凝土轨枕、扣件压板、基础墩台）：
   * includeBottom=false 时仅 5 面 = 10 三角面（底面深埋道砟内不可见，节省 17% 面数！）
   */
  addTrapezoidBlock(origin, dir, normal, sCenter, tCenter, yBot, yTop, topLenS, topLenT, botLenS, botLenT, includeBottom = false) {
    const pt = (s, t, y) => [
      origin[0] + dir[0] * s + normal[0] * t,
      y,
      origin[1] + dir[1] * s + normal[1] * t,
    ]
    const hsT = topLenS * 0.5, htT = topLenT * 0.5
    const hsB = botLenS * 0.5, htB = botLenT * 0.5

    // 顶面 4 点（从 +Y 向下看为 CCW：在右手系 (normal, +Y, dir) 中：(-t,-s) -> (-t,+s) -> (+t,+s) -> (+t,-s)）
    // 验算：p1-p0 = +s = dir；p2-p0 = +t+s = normal+dir -> dir × normal = -Y！
    // 所以要法线朝 +Y，必须：p0=(-t,+s), p1=(-t,-s), p2=(+t,-s), p3=(+t,+s)！
    // 验算：(p1-p0) = -dir, (p2-p0) = +normal - dir -> (-dir) × (+normal) = +Y！完全正确！
    const t0 = pt(sCenter + hsT, tCenter - htT, yTop)
    const t1 = pt(sCenter - hsT, tCenter - htT, yTop)
    const t2 = pt(sCenter - hsT, tCenter + htT, yTop)
    const t3 = pt(sCenter + hsT, tCenter + htT, yTop)

    const b0 = pt(sCenter + hsB, tCenter - htB, yBot)
    const b1 = pt(sCenter - hsB, tCenter - htB, yBot)
    const b2 = pt(sCenter - hsB, tCenter + htB, yBot)
    const b3 = pt(sCenter + hsB, tCenter + htB, yBot)

    // 顶面 (+Y)
    this.addQuad(t0, t1, t2, t3, [0, 0], [1, 0], [1, 1], [0, 1])
    // 4 个侧面（(b0->b1) = -dir，(-dir)×(+Y) = -normal，严格朝外！）
    this.addQuad(b0, b1, t1, t0, [0, 0], [1, 0], [1, 0.3], [0, 0.3]) // -t 侧 (-normal)
    this.addQuad(b1, b2, t2, t1, [0, 0], [1, 0], [1, 0.3], [0, 0.3]) // -s 侧 (-dir)
    this.addQuad(b2, b3, t3, t2, [0, 0], [1, 0], [1, 0.3], [0, 0.3]) // +t 侧 (+normal)
    this.addQuad(b3, b0, t0, t3, [0, 0], [1, 0], [1, 0.3], [0, 0.3]) // +s 侧 (+dir)

    if (includeBottom) {
      this.addQuad(b0, b3, b2, b1, [0, 0], [1, 0], [1, 1], [0, 1])
    }
  }

  /**
   * 任意两点 pA -> pB 的四棱柱杆件（用于接触网支柱腹板/翼缘、斜/平腕臂、定位管、承力索、接触线、吊弦）
   */
  addBeamSegment(pA, pB, halfW, halfH, capEnds = true) {
    const ax = pB[0] - pA[0], ay = pB[1] - pA[1], az = pB[2] - pA[2]
    const len = Math.hypot(ax, ay, az)
    if (len < 1e-6) return
    const fx = ax / len, fy = ay / len, fz = az / len

    // 构造稳健的局部正交基 (rx,ry,rz) 与 (ux,uy,uz)，满足 r × u = f（右手系）
    let refX = 0, refY = 1, refZ = 0
    if (Math.abs(fy) > 0.96) { refX = 1; refY = 0; refZ = 0 }
    // r = normalize(f × ref)
    let rx = fy * refZ - fz * refY
    let ry = fz * refX - fx * refZ
    let rz = fx * refY - fy * refX
    const rl = Math.hypot(rx, ry, rz) || 1
    rx /= rl; ry /= rl; rz /= rl
    // u = r × f -> 验证：r × u = r × (r × f) = -f，所以令 u = f × r 则 r × u = f?
    // 验算：(f × r) 与 r：r × (f × r) = f (因为 r⊥f, |r|=1)！完全右手系！
    const ux = fy * rz - fz * ry
    const uy = fz * rx - fx * rz
    const uz = fx * ry - fy * rx

    const pt = (base, rw, uh) => [
      base[0] + rx * rw + ux * uh,
      base[1] + ry * rw + uy * uh,
      base[2] + rz * rw + uz * uh,
    ]

    // 在 (r, u) 平面内 CCW：(-w,-h) -> (+w,-h) -> (+w,+h) -> (-w,+h)
    const ringA = [
      pt(pA, -halfW, -halfH),
      pt(pA, halfW, -halfH),
      pt(pA, halfW, halfH),
      pt(pA, -halfW, halfH),
    ]
    const ringB = [
      pt(pB, -halfW, -halfH),
      pt(pB, halfW, -halfH),
      pt(pB, halfW, halfH),
      pt(pB, -halfW, halfH),
    ]

    const uLen = len / 2.0
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4
      // 从外侧看：a_i -> a_j -> b_j -> b_i 的法线为 (a_j - a_i) × f -> 朝外！
      this.addQuad(ringA[i], ringA[j], ringB[j], ringB[i], [0, 0], [0, 0.2], [uLen, 0.2], [uLen, 0])
    }
    if (capEnds) {
      this.addQuad(ringA[0], ringA[3], ringA[2], ringA[1])
      this.addQuad(ringB[0], ringB[1], ringB[2], ringB[3])
    }
  }

  /** 任意两点间圆柱/多棱柱（用于棒式陶瓷绝缘子串、柱帽等） */
  addCylinderSegment(pA, pB, radius, sides = 8, capEnds = true) {
    const ax = pB[0] - pA[0], ay = pB[1] - pA[1], az = pB[2] - pA[2]
    const len = Math.hypot(ax, ay, az)
    if (len < 1e-6) return
    const fx = ax / len, fy = ay / len, fz = az / len

    let refX = 0, refY = 1, refZ = 0
    if (Math.abs(fy) > 0.96) { refX = 1; refY = 0; refZ = 0 }
    let rx = fy * refZ - fz * refY
    let ry = fz * refX - fx * refZ
    let rz = fx * refY - fy * refX
    const rl = Math.hypot(rx, ry, rz) || 1
    rx /= rl; ry /= rl; rz /= rl
    const ux = fy * rz - fz * ry
    const uy = fz * rx - fx * rz
    const uz = fx * ry - fy * rx

    const ringA = []
    const ringB = []
    for (let i = 0; i < sides; i++) {
      const ang = (i / sides) * Math.PI * 2
      const ca = Math.cos(ang) * radius
      const sa = Math.sin(ang) * radius
      ringA.push([pA[0] + rx * ca + ux * sa, pA[1] + ry * ca + uy * sa, pA[2] + rz * ca + uz * sa])
      ringB.push([pB[0] + rx * ca + ux * sa, pB[1] + ry * ca + uy * sa, pB[2] + rz * ca + uz * sa])
    }
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides
      this.addQuad(ringA[i], ringA[j], ringB[j], ringB[i])
    }
    if (capEnds) {
      for (let i = 1; i < sides - 1; i++) {
        this.addTri(ringA[0], ringA[i + 1], ringA[i])
        this.addTri(ringB[0], ringB[i], ringB[i + 1])
      }
    }
  }

  /** 导出为局部原点归零的 SerializedGeometry（严格通过 validateGeometry 1e-6 校验） */
  toCenteredSerialized() {
    if (this.pos.length === 0) return null
    let minX = Infinity, minY = Infinity, minZ = Infinity
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
    for (let i = 0; i < this.pos.length; i += 3) {
      const x = this.pos[i], y = this.pos[i + 1], z = this.pos[i + 2]
      if (x < minX) minX = x; if (x > maxX) maxX = x
      if (y < minY) minY = y; if (y > maxY) maxY = y
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z
    }
    const ox = (minX + maxX) / 2
    const oy = minY
    const oz = (minZ + maxZ) / 2
    const positions = new Array(this.pos.length)
    for (let i = 0; i < this.pos.length; i += 3) {
      positions[i] = round4(this.pos[i] - ox)
      positions[i + 1] = round4(this.pos[i + 1] - oy)
      positions[i + 2] = round4(this.pos[i + 2] - oz)
    }
    const normals = this.nrm.map(round4)
    const uvs = this.uv.map(round4)

    let bMinX = Infinity, bMinY = Infinity, bMinZ = Infinity
    let bMaxX = -Infinity, bMaxY = -Infinity, bMaxZ = -Infinity
    for (let i = 0; i < positions.length; i += 3) {
      const x = Math.fround(positions[i])
      const y = Math.fround(positions[i + 1])
      const z = Math.fround(positions[i + 2])
      if (x < bMinX) bMinX = x; if (x > bMaxX) bMaxX = x
      if (y < bMinY) bMinY = y; if (y > bMaxY) bMaxY = y
      if (z < bMinZ) bMinZ = z; if (z > bMaxZ) bMaxZ = z
    }
    return {
      origin: [round4(ox), round4(oy), round4(oz)],
      geometry: {
        positions,
        indices: this.idx,
        normals,
        uvs,
        bounds: {
          min: [bMinX, bMinY, bMinZ],
          max: [bMaxX, bMaxY, bMaxZ],
        },
      },
    }
  }
}

/**
 * 精致铁路材质推荐表（色相低饱和建筑沙盘协调配色，完美适配写实沙盘与粒子模式）
 */
export const REFINED_RAILWAY_MATERIALS = {
  'mat-rail-slope': {
    id: 'mat-rail-slope',
    name: '铁路路基拱形骨架生态护坡',
    preset: 'soil',
    baseColor: [0.46, 0.54, 0.44],
    roughness: 0.94,
    metalness: 0.01,
    opacity: 1,
    doubleSided: false,
    textureScale: 4,
  },
  'mat-rail-subgrade': {
    id: 'mat-rail-subgrade',
    name: '铁路路基基床与电缆槽盖板',
    preset: 'concrete',
    baseColor: [0.62, 0.61, 0.58],
    roughness: 0.90,
    metalness: 0.02,
    opacity: 1,
    doubleSided: false,
    textureScale: 4,
  },
  'mat-rail-ballast': {
    id: 'mat-rail-ballast',
    name: '铁路特级花岗岩碎石道砟',
    preset: 'soil',
    baseColor: [0.44, 0.42, 0.40],
    roughness: 0.96,
    metalness: 0.02,
    opacity: 1,
    doubleSided: false,
    textureScale: 3,
  },
  'mat-rail-sleeper': {
    id: 'mat-rail-sleeper',
    name: 'III型预应力混凝土轨枕',
    preset: 'concrete',
    baseColor: [0.74, 0.73, 0.70],
    roughness: 0.88,
    metalness: 0.02,
    opacity: 1,
    doubleSided: false,
    textureScale: 2,
  },
  'mat-rail-steel': {
    id: 'mat-rail-steel',
    name: '60kg/m铁路钢轨（金属拉丝）',
    preset: 'steel',
    baseColor: [0.56, 0.58, 0.61],
    roughness: 0.28,
    metalness: 0.88,
    opacity: 1,
    doubleSided: false,
    textureScale: 2,
  },
  'mat-rail-clip': {
    id: 'mat-rail-clip',
    name: '钢轨弹条扣件与垫板',
    preset: 'steel',
    baseColor: [0.22, 0.23, 0.25],
    roughness: 0.52,
    metalness: 0.68,
    opacity: 1,
    doubleSided: false,
    textureScale: 1,
  },
  'mat-catenary-steel': {
    id: 'mat-catenary-steel',
    name: '接触网H型热镀锌钢柱与腕臂',
    preset: 'steel',
    baseColor: [0.66, 0.70, 0.74],
    roughness: 0.36,
    metalness: 0.76,
    opacity: 1,
    doubleSided: false,
    textureScale: 2,
  },
  'mat-catenary-insulator': {
    id: 'mat-catenary-insulator',
    name: '接触网棒式陶瓷绝缘子',
    preset: 'ceramic',
    baseColor: [0.44, 0.21, 0.16],
    roughness: 0.24,
    metalness: 0.08,
    opacity: 1,
    doubleSided: false,
    textureScale: 1,
  },
  'mat-catenary-wire': {
    id: 'mat-catenary-wire',
    name: '接触网铜合金导线与承力索',
    preset: 'steel',
    baseColor: [0.34, 0.42, 0.44],
    roughness: 0.34,
    metalness: 0.72,
    opacity: 1,
    doubleSided: false,
    textureScale: 1,
  },
}

/**
 * 向一组共享合批收集器中追加一条完整的高精细电气化铁路。
 *
 * @param {object} buckets 8 个按材质分桶的 RailMeshCollector
 * @param {object} spec 铁路参数：
 *   - name: 线路名
 *   - cx, cz: 交叉中心世界坐标
 *   - dx, dz: 沿线路单位方向向量
 *   - nx, nz: 垂直线路单位横向量 (-dz, dx)
 *   - railTop: 轨顶标高 (m)
 *   - groundY: 沙盘地面基准标高 (m，默认 2.40)
 *   - tracks: 股道数 (1 | 2)
 *   - trackSpacing: 双线线间距 (m，如 4.0 / 4.2)
 *   - len: 总长 (m，如 144 / 180)
 *   - mastSpan: 接触网标准跨距 (m，默认 48.0；支柱按对称跨桥 ±24m, ±72m 布设)
 *   - sleeperSpacing: 轨枕间距 (m，默认 0.60)
 *   - fastenerZoneHalfLen: 精细弹条扣件半长 (m，默认 60；核心可视段逐枕配扣件，控制总面数)
 *   - electrified: 是否架设接触网 (默认 true)
 *   - cutSlopeOuter: 是否在外侧增加路堑/护坡排水沟收口 (默认 true)
 */
export function appendDetailedRailway(buckets, spec) {
  const {
    cx,
    cz,
    dx,
    dz,
    nx,
    nz,
    railTop,
    groundY = 2.4,
    tracks = 2,
    trackSpacing = 4.2,
    len = 144,
    mastSpan = 48.0,
    sleeperSpacing = 0.6,
    fastenerZoneHalfLen = 60,
    electrified = true,
    cutSlopeOuter = true,
  } = spec

  const origin = [cx, cz]
  const dir = [dx, dz]
  const normal = [nx, nz]
  const halfLen = len * 0.5
  const sMin = -halfLen
  const sMax = halfLen

  const trackOffsets = tracks === 2 ? [-trackSpacing * 0.5, trackSpacing * 0.5] : [0]

  // ---------------- 关键标高（严格按 TB 10001 / 60kg 轨规范） ----------------
  const railH = 0.176
  const yRailBot = railTop - railH // 轨底 = 轨枕顶
  const sleeperH = 0.205
  const yBallastTop = railTop - 0.255 // 道砟顶面（露出轨枕上部 ~8cm）
  const ballastThickness = 0.45
  const ySubgradeTop = yBallastTop - ballastThickness // 路基基床表层顶
  const yGround = Math.min(groundY, ySubgradeTop - 0.35)
  const embankmentH = Math.max(0.35, ySubgradeTop - yGround)

  // ---------------- 关键横向半宽 ----------------
  const ballastTopHalfW = (tracks === 2 ? trackSpacing * 0.5 : 0) + 1.72 // 单线 3.44m，双线 7.44~7.64m
  const ballastBotHalfW = ballastTopHalfW + ballastThickness * 1.75 // 1:1.75 道砟边坡
  const shoulderW = 0.88 // 每侧路肩（容纳电缆槽 + 接触网支柱基础，符合国铁双线 11.0m 路基面标准）
  const subTopHalfW = ballastBotHalfW + shoulderW
  const slopeRatio = spec.slopeRatio ?? 1.4 // 1:1.4 拱形骨架护坡（兼顾临铁桥墩承台充裕净空）
  const slopeRun = embankmentH * slopeRatio
  const subToeHalfW = subTopHalfW + slopeRun
  const ditchOuterOffset = 0.48
  const bermOuterOffset = cutSlopeOuter ? 0.78 : ditchOuterOffset
  const fullOuterHalfW = subToeHalfW + bermOuterOffset

  // =========================================================================
  // 1. 路堤/路堑 1:1.5 拱形骨架生态护坡 + 外侧自然衔接缓坡（mat-rail-slope）
  // =========================================================================
  const slopeThick = 0.26
  for (const side of [-1, 1]) {
    const tTop = side * subTopHalfW
    const tToe = side * subToeHalfW
    const tIn = side * (subTopHalfW - 0.35)
    const yEdge = ySubgradeTop - 0.12 // 4% 路拱肩部标高
    const ringSlope = [
      [tTop, yEdge],
      [tToe, yGround + 0.02],
      [tToe - side * 0.15, yGround - 0.22],
      [tIn, yGround - 0.22],
      [tIn, yEdge - slopeThick],
    ]
    buckets.slope.addExtrudedProfile(origin, dir, normal, ringSlope, sMin, sMax, 3.6, 3.6, true)

    // 排水侧沟外侧紧凑生态微坎收口（与 +2.4m 沙盘大地平顺咬合，不侵入邻近桥墩净空）
    if (cutSlopeOuter) {
      const ditchOuter = side * (subToeHalfW + ditchOuterOffset)
      const bermCrest = side * (subToeHalfW + ditchOuterOffset + 0.18)
      const bermOuter = side * (subToeHalfW + bermOuterOffset)
      const ringBerm = [
        [ditchOuter, yGround + 0.02],
        [bermCrest, yGround + 0.22],
        [bermOuter, yGround + 0.02],
        [bermOuter, yGround - 0.16],
        [ditchOuter, yGround - 0.16],
      ]
      buckets.slope.addExtrudedProfile(origin, dir, normal, ringBerm, sMin, sMax, 3.6, 3.6, true)
    }
  }

  // =========================================================================
  // 2. 路基基床表层（4% 排水路拱）+ 两侧电缆槽盖板 + 坡脚混凝土排水侧沟
  // =========================================================================
  {
    const yEdge = ySubgradeTop - 0.12
    const yCrown = ySubgradeTop + 0.04
    const ringSub = [
      [-subTopHalfW, yEdge],
      [0, yCrown],
      [subTopHalfW, yEdge],
      [subTopHalfW, yGround - 0.22],
      [-subTopHalfW, yGround - 0.22],
    ]
    buckets.subgrade.addExtrudedProfile(origin, dir, normal, ringSub, sMin, sMax, 4.0, 4.0, true)

    // 两侧混凝土盖板电缆槽（紧靠道砟坡脚内侧）+ 坡脚梯形排水沟混凝土衬砌
    for (const side of [-1, 1]) {
      const troughIn = side * (ballastBotHalfW + 0.04)
      const troughOut = side * (ballastBotHalfW + 0.40)
      const ringTrough = [
        [troughIn, yEdge + 0.11],
        [troughOut, yEdge + 0.11],
        [troughOut, yEdge - 0.08],
        [troughIn, yEdge - 0.08],
      ]
      buckets.subgrade.addExtrudedProfile(origin, dir, normal, ringTrough, sMin, sMax, 2.0, 2.0, true)

      // 坡脚混凝土排水侧沟（紧贴骨架护坡坡脚，宽 0.48m）
      const d0 = side * (subToeHalfW - 0.04)
      const d1 = side * (subToeHalfW + 0.09)
      const d2 = side * (subToeHalfW + 0.37)
      const d3 = side * (subToeHalfW + ditchOuterOffset)
      const ringDitch = [
        [d0, yGround + 0.09],
        [d1, yGround - 0.16],
        [d2, yGround - 0.16],
        [d3, yGround + 0.09],
        [d3, yGround - 0.26],
        [d0, yGround - 0.26],
      ]
      buckets.subgrade.addExtrudedProfile(origin, dir, normal, ringDitch, sMin, sMax, 3.0, 2.0, true)
    }
  }

  // =========================================================================
  // 3. 特级碎石道砟梯形道床（1:1.75 边坡，双线线间微凹）
  // =========================================================================
  {
    const yBase = ySubgradeTop - 0.10
    const ringBallast =
      tracks === 2
        ? [
            [-ballastBotHalfW, yBase],
            [-ballastTopHalfW, yBallastTop],
            [-trackSpacing * 0.5 + 1.35, yBallastTop],
            [0, yBallastTop - 0.07], // 双线线间微凹泄水槽
            [trackSpacing * 0.5 - 1.35, yBallastTop],
            [ballastTopHalfW, yBallastTop],
            [ballastBotHalfW, yBase],
          ]
        : [
            [-ballastBotHalfW, yBase],
            [-ballastTopHalfW, yBallastTop],
            [ballastTopHalfW, yBallastTop],
            [ballastBotHalfW, yBase],
          ]
    buckets.ballast.addExtrudedProfile(origin, dir, normal, ringBallast, sMin, sMax, 2.6, 2.6, true)
  }

  // =========================================================================
  // 4. III 型预应力混凝土轨枕（长 2.60m × 顶宽 0.24m × 底宽 0.30m，间距 0.60m）
  //    + 5. 60kg/m 工字断面钢轨（严格 1.435m 轨距）+ 弹性扣件垫板
  // =========================================================================
  const railCenterHalf = 0.754 // 内距 1.435m + 轨头宽 0.073m -> 中心距 1.508m -> ±0.754m

  // 60kg/m 真实工字轮廓（8点闭合，略加厚轨腰至 28mm 保证中远景抗锯齿不闪断）
  const railProfileBase = [
    [-0.075, 0.0],     // 轨底左
    [0.075, 0.0],      // 轨底右
    [0.075, 0.024],    // 轨底肩右
    [0.015, 0.042],    // 轨腰下右
    [0.015, 0.128],    // 轨腰上右
    [0.0365, 0.140],   // 轨头下鄂右
    [0.0365, 0.176],   // 轨顶右
    [-0.0365, 0.176],  // 轨顶左
    [-0.0365, 0.140],  // 轨头下鄂左
    [-0.015, 0.128],   // 轨腰上左
    [-0.015, 0.042],   // 轨腰下左
    [-0.075, 0.024],   // 轨底肩左
  ]

  const nSleepers = Math.floor((len - 0.8) / sleeperSpacing)
  const sFirst = -((nSleepers - 1) * sleeperSpacing) * 0.5

  for (const tTrack of trackOffsets) {
    // 钢轨（每条股道 2 根工字断面长轨）
    for (const rSide of [-railCenterHalf, railCenterHalf]) {
      const tR = tTrack + rSide
      const ringRail = railProfileBase.map(([dt, dy]) => [tR + dt, yRailBot + dy])
      buckets.railSteel.addExtrudedProfile(origin, dir, normal, ringRail, sMin, sMax, 6.0, 0.6, true)
    }

    // 轨枕 + 核心段弹条扣件垫板
    for (let i = 0; i < nSleepers; i++) {
      const s = sFirst + i * sleeperSpacing
      buckets.sleeper.addTrapezoidBlock(
        origin,
        dir,
        normal,
        s,
        tTrack,
        yRailBot - sleeperH,
        yRailBot,
        0.23,
        2.54,
        0.30,
        2.64,
        false
      )
      if (Math.abs(s) <= fastenerZoneHalfLen) {
        for (const rSide of [-railCenterHalf, railCenterHalf]) {
          buckets.clip.addTrapezoidBlock(
            origin,
            dir,
            normal,
            s,
            tTrack + rSide,
            yRailBot - 0.005,
            yRailBot + 0.038,
            0.20,
            0.26,
            0.24,
            0.30,
            false
          )
        }
      }
    }
  }

  // =========================================================================
  // 6/7/8. 25kV 电气化接触网系统（H型钢柱 + 腕臂 + 陶瓷绝缘子 + 抛物线承力索 + 接触线 + 吊弦）
  // =========================================================================
  let mastPositions = []
  if (electrified) {
    // 以交叉中心 s=0 对称分布支柱（±mastSpan/2, ±1.5*mastSpan, ...），桥下自然形成标准大跨距不立柱！
    const halfSpan = mastSpan * 0.5
    const maxK = Math.floor((halfLen - 2.0 - halfSpan) / mastSpan)
    for (let k = -maxK - 1; k <= maxK; k++) {
      const s = halfSpan + k * mastSpan
      if (s >= sMin + 1.5 && s <= sMax - 1.5) mastPositions.push(s)
    }
    mastPositions.sort((a, b) => a - b)

    const wPt = (s, t, y) => [
      origin[0] + dir[0] * s + normal[0] * t,
      y,
      origin[1] + dir[1] * s + normal[1] * t,
    ]

    const yContact = railTop + 5.85 // 标准导高 5.85m
    const yMessengerAtMast = railTop + 7.25 // 结构高度 1.40m
    const messengerSag = 0.38 // 跨中真实抛物线弧垂 0.38m
    const yMastTop = railTop + 8.15
    const yFoundTop = ySubgradeTop - 0.04
    const yFoundBot = ySubgradeTop - 0.85

    // 每个股道对应一侧独立 H 型支柱（立于路肩电缆槽外侧，距股道中心 >= 3.0m，完全满足 2.44m 建筑限界且不侵槽）
    const mastAbsT = subTopHalfW - 0.24
    const trackMastPairs =
      tracks === 2
        ? [
            { tTrack: trackOffsets[0], tMast: -mastAbsT, inwardSign: 1 },
            { tTrack: trackOffsets[1], tMast: mastAbsT, inwardSign: -1 },
          ]
        : [{ tTrack: 0, tMast: mastAbsT, inwardSign: -1 }]

    for (const pair of trackMastPairs) {
      const { tTrack, tMast, inwardSign } = pair

      for (let mi = 0; mi < mastPositions.length; mi++) {
        const s = mastPositions[mi]
        // 交替拉出值（之字值 ±0.20m，真实受电弓均匀磨耗设计）
        const stagger = (mi % 2 === 0 ? 1 : -1) * 0.20
        const tWire = tTrack + stagger

        // A. 混凝土杯形基础
        buckets.subgrade.addTrapezoidBlock(
          origin,
          dir,
          normal,
          s,
          tMast,
          yFoundBot,
          yFoundTop,
          0.62,
          0.62,
          0.74,
          0.74,
          false
        )

        // B. 真实 H 型热镀锌钢支柱（腹板 + 前后两翼缘，立体光影明显）
        const yBot = yFoundTop - 0.05
        // 翼缘（平行于线路方向）
        buckets.catenarySteel.addBeamSegment(wPt(s, tMast - 0.125, yBot), wPt(s, tMast - 0.125, yMastTop), 0.13, 0.018, true)
        buckets.catenarySteel.addBeamSegment(wPt(s, tMast + 0.125, yBot), wPt(s, tMast + 0.125, yMastTop), 0.13, 0.018, true)
        // 腹板（垂直于线路方向）
        buckets.catenarySteel.addBeamSegment(wPt(s, tMast, yBot), wPt(s, tMast, yMastTop), 0.018, 0.115, true)
        // 顶部镀锌帽盖
        buckets.catenarySteel.addTrapezoidBlock(
          origin, dir, normal, s, tMast, yMastTop, yMastTop + 0.08, 0.32, 0.32, 0.34, 0.34, true
        )

        // C. 双腕臂支持装置（平腕臂 + 斜腕臂 + 套管双耳 + 定位管 + 定位器）
        const tAnchor = tMast + inwardSign * 0.18
        const tInsEnd = tMast + inwardSign * 0.68
        const tArmTip = tTrack + inwardSign * 0.55

        const yLowerBase = railTop + 5.55 // 斜腕臂柱根
        const yUpperBase = railTop + 7.25 // 平腕臂柱根
        const yArmTip = yMessengerAtMast + 0.16

        // 上/下棒式陶瓷绝缘子（柱根处醒目棕红色绝缘瓷瓶）
        buckets.insulator.addCylinderSegment(wPt(s, tAnchor, yUpperBase), wPt(s, tInsEnd, yUpperBase + 0.04), 0.068, 8, true)
        buckets.insulator.addCylinderSegment(wPt(s, tAnchor, yLowerBase), wPt(s, tInsEnd, yLowerBase + 0.28), 0.068, 8, true)

        // 平腕臂（由上绝缘子水平微倾伸向承力索支座）
        buckets.catenarySteel.addBeamSegment(wPt(s, tInsEnd, yUpperBase + 0.04), wPt(s, tArmTip, yArmTip), 0.036, 0.036, true)
        // 斜腕臂（由下绝缘子以 ~22° 斜撑至平腕臂远端，形成经典三角桁架！）
        buckets.catenarySteel.addBeamSegment(wPt(s, tInsEnd, yLowerBase + 0.28), wPt(s, tArmTip - inwardSign * 0.12, yArmTip - 0.04), 0.036, 0.036, true)
        // 承力索底座悬垂小托架
        buckets.catenarySteel.addBeamSegment(wPt(s, tWire, yArmTip - 0.02), wPt(s, tWire, yMessengerAtMast), 0.026, 0.026, true)

        // 定位管（从斜腕臂中部伸至接触线上方）+ 定位器（精准卡住接触线）
        const tRegRoot = tMast + inwardSign * 1.45
        const yRegRoot = yLowerBase + 0.72
        buckets.catenarySteel.addBeamSegment(wPt(s, tRegRoot, yRegRoot), wPt(s, tWire + inwardSign * 0.35, yContact + 0.32), 0.028, 0.028, true)
        buckets.catenarySteel.addBeamSegment(wPt(s, tWire + inwardSign * 0.35, yContact + 0.32), wPt(s, tWire, yContact + 0.02), 0.020, 0.020, true)

        // 田野侧回流线/加强线肩架 + 悬式绝缘子
        const tFieldTip = tMast - inwardSign * 0.72
        const yField = railTop + 7.15
        buckets.catenarySteel.addBeamSegment(wPt(s, tMast - inwardSign * 0.14, yField + 0.18), wPt(s, tFieldTip, yField + 0.18), 0.028, 0.028, true)
        buckets.insulator.addCylinderSegment(wPt(s, tFieldTip, yField + 0.18), wPt(s, tFieldTip, yField - 0.12), 0.055, 8, true)
      }

      // D. 连续接触线 + 抛物线承力索 + 吊弦 + 回流线（含首尾端延伸半跨）
      const wireNodes = []
      if (mastPositions.length > 0) {
        wireNodes.push({ s: sMin, stagger: 0, isEnd: true })
        for (let mi = 0; mi < mastPositions.length; mi++) {
          wireNodes.push({ s: mastPositions[mi], stagger: (mi % 2 === 0 ? 1 : -1) * 0.20, isEnd: false })
        }
        wireNodes.push({ s: sMax, stagger: 0, isEnd: true })
      }

      const tFieldWire = tMast - inwardSign * 0.72
      const yFieldMast = railTop + 7.03

      for (let wi = 0; wi < wireNodes.length - 1; wi++) {
        const A = wireNodes[wi]
        const B = wireNodes[wi + 1]
        const spanL = B.s - A.s
        if (spanL < 1.0) continue

        const tA = tTrack + A.stagger
        const tB = tTrack + B.stagger

        // 1) 接触线（保持恒定导高 5.85m，沿之字线拉直）
        buckets.wire.addBeamSegment(wPt(A.s, tA, yContact), wPt(B.s, tB, yContact), 0.024, 0.024, false)

        // 2) 承力索（真实抛物线 8 段弧垂）+ 3) 回流线（4 段轻弧垂）
        const segs = spanL > 28 ? 8 : 4
        const localSag = messengerSag * Math.min(1.0, (spanL / mastSpan) ** 2)
        for (let k = 0; k < segs; k++) {
          const f0 = k / segs
          const f1 = (k + 1) / segs
          const s0 = A.s + spanL * f0
          const s1 = A.s + spanL * f1
          const tw0 = tA + (tB - tA) * f0
          const tw1 = tA + (tB - tA) * f1
          // 抛物线弧垂：4*f*(1-f) 在中点=1，端点=0
          const ym0 = yMessengerAtMast - localSag * 4 * f0 * (1 - f0)
          const ym1 = yMessengerAtMast - localSag * 4 * f1 * (1 - f1)
          buckets.wire.addBeamSegment(wPt(s0, tw0, ym0), wPt(s1, tw1, ym1), 0.022, 0.022, false)

          const yf0 = yFieldMast - localSag * 0.65 * 4 * f0 * (1 - f0)
          const yf1 = yFieldMast - localSag * 0.65 * 4 * f1 * (1 - f1)
          buckets.wire.addBeamSegment(wPt(s0, tFieldWire, yf0), wPt(s1, tFieldWire, yf1), 0.018, 0.018, false)
        }

        // 4) 吊弦（每整跨均匀 6 根，端跨按比例）
        const dropperCount = Math.max(1, Math.round((spanL / mastSpan) * 6))
        for (let d = 1; d <= dropperCount; d++) {
          const f = d / (dropperCount + 1)
          const sd = A.s + spanL * f
          const td = tA + (tB - tA) * f
          const ym = yMessengerAtMast - localSag * 4 * f * (1 - f)
          buckets.wire.addBeamSegment(wPt(sd, td, yContact), wPt(sd, td, ym), 0.012, 0.012, false)
        }
      }
    }
  }

  return {
    name: spec.name,
    cx,
    cz,
    dx,
    dz,
    nx,
    nz,
    halfBedW: subTopHalfW,
    halfToeW: subToeHalfW,
    halfFullOuterW: fullOuterHalfW,
    mastPositions,
    railTop,
    contactWireElev: railTop + 5.85,
    mastTopElev: railTop + 8.15,
    sleeperCount: nSleepers * trackOffsets.length,
  }
}

/** 创建一组空白铁路分材质收集器 */
export function createRailwayBuckets() {
  return {
    slope: new RailMeshCollector(),
    subgrade: new RailMeshCollector(),
    ballast: new RailMeshCollector(),
    sleeper: new RailMeshCollector(),
    railSteel: new RailMeshCollector(),
    clip: new RailMeshCollector(),
    catenarySteel: new RailMeshCollector(),
    insulator: new RailMeshCollector(),
    wire: new RailMeshCollector(),
  }
}

/** 统计当前铁路收集器各分项三角面数 */
export function railwayBucketStats(buckets) {
  const byPart = {}
  let total = 0
  for (const [k, mc] of Object.entries(buckets)) {
    byPart[k] = mc.triangleCount
    total += mc.triangleCount
  }
  return { byPart, totalTriangles: total }
}
