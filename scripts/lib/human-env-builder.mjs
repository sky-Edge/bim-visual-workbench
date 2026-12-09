/**
 * 嘉善县兴善公路全桥周边人文环境精细三维参数化建模库
 *
 * 按材质合批输出（每类材质 1 个 draw call），严格控制在高性能三角面预算内，
 * 并内置全桥 26 座桥墩/承台、桥梁上部投影、三条营业铁路护坡排水沟、嘉善塘航道、晋阳西路的
 * 自动化空间避让校验（SpatialGuard），杜绝任何穿模、悬空或遮挡汇报机位。
 *
 * 空间分区（贴合浙江嘉善江南水乡 + 现代城镇干道 + 临铁产业园真实肌理）：
 *   1. 晋阳西路市政升级：完整路基收口、花岗岩侧石、红褐透水非机动车道、花岗岩人行道、
 *      黄色盲道、斑马线、市政路灯、交通信号悬臂杆、现代玻璃公交候车亭与行道树。
 *   2. 桥下地面辅道与慢行绿廊：沿桥梁南/北侧安全空间延伸的地面辅道、人行步道、树池绿篱与路灯。
 *   3. 嘉善塘 VII 级航道滨水人文带：两岸亲水步道、金属/木质滨水栏杆、垂柳与水杉林带、
 *      江南四角观景亭、亲水木栈道码头与内河货运驳船。
 *   4. 沿线建筑群落（多形态精细构件：勒脚、外墙、凹窗框与反光玻璃、阳台栏杆、门厅雨棚、坡屋顶挑檐与屋脊、马头墙、院墙）：
 *      - 西段：现代商住综合楼与多层住宅社区
 *      - 中段：江南白墙黛瓦水乡民居村落与滨水生态绿园
 *      - 东段：现代轻钢工业厂房（含采光带与装卸卷帘门）、园区玻璃幕墙办公楼与停车场
 *   5. 跨铁安全防护带：铁路外侧防护栅栏、生态隔离防护林带与信号配电值班房。
 */

function round4(v) {
  return Math.round(v * 10000) / 10000
}

/** 确定性伪随机数生成器（保证每次生成 100% 可复现） */
function createRng(seed = 20261202) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ============================================================================
// 1. 通用合批网格收集器（支持任意定向盒体、坡屋顶、多棱柱、有机多面体树冠）
// ============================================================================

// 正二十面体单位顶点与面索引（用于高效有机多瓣树冠，单瓣仅 20 面）
const PHI = (1 + Math.sqrt(5)) / 2
const ICO_RAW_VERTS = [
  [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0],
  [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI],
  [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
].map(([x, y, z]) => {
  const l = Math.hypot(x, y, z)
  return [x / l, y / l, z / l]
})

const ICO_FACES = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
  [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
  [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
]

export class EnvMeshCollector {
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

  addQuad(p0, p1, p2, p3, uv0 = [0, 0], uv1 = [1, 0], uv2 = [1, 1], uv3 = [0, 1]) {
    this.addTri(p0, p1, p2, uv0, uv1, uv2)
    this.addTri(p0, p2, p3, uv0, uv2, uv3)
  }

  /**
   * 任意水平定向长方体：
   *   中心底面 (cx, yBot, cz)，沿 u=(dx,0,dz) 方向总长 len，高 h，沿 w=(-dz,0,dx) 方向总宽 wid。
   *   所有六个外表面严格 CCW 法线朝外。
   */
  addOrientedBox(cx, yBot, cz, dx, dz, len, h, wid, uvScale = 4.0) {
    if (len <= 1e-4 || h <= 1e-4 || wid <= 1e-4) return
    const dl = Math.hypot(dx, dz) || 1
    const ux = dx / dl, uz = dz / dl
    const wx = -uz, wz = ux
    const hl = len * 0.5, hw = wid * 0.5
    const pt = (su, sy, sw) => [
      cx + ux * (su * hl) + wx * (sw * hw),
      yBot + sy * h,
      cz + uz * (su * hl) + wz * (sw * hw),
    ]
    const p000 = pt(-1, 0, -1), p100 = pt(1, 0, -1), p101 = pt(1, 0, 1), p001 = pt(-1, 0, 1)
    const p010 = pt(-1, 1, -1), p110 = pt(1, 1, -1), p111 = pt(1, 1, 1), p011 = pt(-1, 1, 1)

    const ul = len / uvScale, uw = wid / uvScale, vh = h / uvScale
    // Top (+Y)
    this.addQuad(p011, p111, p110, p010, [0, 0], [ul, 0], [ul, uw], [0, uw])
    // Bottom (-Y)
    this.addQuad(p000, p100, p101, p001, [0, 0], [ul, 0], [ul, uw], [0, uw])
    // Front (+w)
    this.addQuad(p001, p101, p111, p011, [0, 0], [ul, 0], [ul, vh], [0, vh])
    // Back (-w)
    this.addQuad(p100, p000, p010, p110, [0, 0], [ul, 0], [ul, vh], [0, vh])
    // Right (+u)
    this.addQuad(p101, p100, p110, p111, [0, 0], [uw, 0], [uw, vh], [0, vh])
    // Left (-u)
    this.addQuad(p000, p001, p011, p010, [0, 0], [uw, 0], [uw, vh], [0, vh])
  }

  /**
   * 任意定向三角山墙（封堵双坡屋顶两端，保证墙体与屋檐无缝咬合）
   */
  addGablePrism(cx, yBot, cz, dx, dz, len, ridgeH, wid, uvScale = 4.0) {
    if (len <= 1e-4 || ridgeH <= 1e-4 || wid <= 1e-4) return
    const dl = Math.hypot(dx, dz) || 1
    const ux = dx / dl, uz = dz / dl
    const wx = -uz, wz = ux
    const hl = len * 0.5, hw = wid * 0.5
    const pt = (su, y, sw) => [
      cx + ux * (su * hl) + wx * (sw * hw),
      y,
      cz + uz * (su * hl) + wz * (sw * hw),
    ]
    const yTop = yBot + ridgeH
    const aL = pt(-1, yBot, -1), aR = pt(-1, yBot, 1), aT = pt(-1, yTop, 0)
    const bL = pt(1, yBot, -1), bR = pt(1, yBot, 1), bT = pt(1, yTop, 0)

    const ul = len / uvScale, uw = wid / uvScale, vh = ridgeH / uvScale
    // Left gable (-u): normal -u -> (aL -> aR -> aT) => (+w) × (+y) = -u
    this.addTri(aL, aR, aT, [0, 0], [uw, 0], [uw * 0.5, vh])
    // Right gable (+u): normal +u -> (bR -> bL -> bT) => (-w) × (+y) = +u
    this.addTri(bR, bL, bT, [0, 0], [uw, 0], [uw * 0.5, vh])
    // Two slopes
    this.addQuad(aR, bR, bT, aT, [0, 0], [ul, 0], [ul, vh], [0, vh])
    this.addQuad(bL, aL, aT, bT, [0, 0], [ul, 0], [ul, vh], [0, vh])
    // Bottom
    this.addQuad(aL, bL, bR, aR, [0, 0], [ul, 0], [ul, uw], [0, uw])
  }

  /**
   * 实体厚板双坡挑檐屋顶（带真实屋面厚度与出檐，杜绝薄片双面闪烁）
   */
  addPitchedRoofSlabs(cx, yEave, cz, dx, dz, len, wid, ridgeH, thick = 0.24, uvScale = 3.0) {
    const dl = Math.hypot(dx, dz) || 1
    const ux = dx / dl, uz = dz / dl
    const wx = -uz, wz = ux
    const hl = len * 0.5, hw = wid * 0.5
    const slopeLen = Math.hypot(hw, ridgeH)
    // 沿两坡面外法向抬高 thick
    const ny = hw / slopeLen
    const nw = ridgeH / slopeLen

    const addOneSlope = (side) => {
      // side = +1 (+w slope), side = -1 (-w slope)
      const pt = (su, fracW, offN) => {
        const sw = side * fracW * hw + side * nw * offN
        const sy = yEave + (1 - fracW) * ridgeH + ny * offN
        return [cx + ux * (su * hl) + wx * sw, sy, cz + uz * (su * hl) + wz * sw]
      }
      // 8 vertices of sloped slab: ridge (fracW=0) to eave (fracW=1), bottom (offN=0) to top (offN=thick)
      const r0b = pt(-1, 0, 0), r1b = pt(1, 0, 0), e1b = pt(1, 1, 0), e0b = pt(-1, 1, 0)
      const r0t = pt(-1, 0, thick), r1t = pt(1, 0, thick), e1t = pt(1, 1, thick), e0t = pt(-1, 1, thick)

      const ul = len / uvScale, vs = slopeLen / uvScale
      if (side > 0) {
        // Top (+n): e0t -> e1t -> r1t -> r0t
        this.addQuad(e0t, e1t, r1t, r0t, [0, 0], [ul, 0], [ul, vs], [0, vs])
        // Bottom (-n)
        this.addQuad(r0b, r1b, e1b, e0b, [0, 0], [ul, 0], [ul, vs], [0, vs])
        // Eave fascia (+w edge)
        this.addQuad(e0b, e1b, e1t, e0t, [0, 0], [ul, 0], [ul, 0.2], [0, 0.2])
        // Ridge edge
        this.addQuad(r1b, r0b, r0t, r1t, [0, 0], [ul, 0], [ul, 0.2], [0, 0.2])
        // End caps (-u and +u)
        this.addQuad(r0b, e0b, e0t, r0t, [0, 0], [vs, 0], [vs, 0.2], [0, 0.2])
        this.addQuad(e1b, r1b, r1t, e1t, [0, 0], [vs, 0], [vs, 0.2], [0, 0.2])
      } else {
        // Top (+n): r0t -> r1t -> e1t -> e0t
        this.addQuad(r0t, r1t, e1t, e0t, [0, 0], [ul, 0], [ul, vs], [0, vs])
        // Bottom (-n)
        this.addQuad(e0b, e1b, r1b, r0b, [0, 0], [ul, 0], [ul, vs], [0, vs])
        // Eave fascia (-w edge)
        this.addQuad(e1b, e0b, e0t, e1t, [0, 0], [ul, 0], [ul, 0.2], [0, 0.2])
        // Ridge edge
        this.addQuad(r0b, r1b, r1t, r0t, [0, 0], [ul, 0], [ul, 0.2], [0, 0.2])
        // End caps (-u and +u)
        this.addQuad(e0b, r0b, r0t, e0t, [0, 0], [vs, 0], [vs, 0.2], [0, 0.2])
        this.addQuad(r1b, e1b, e1t, r1t, [0, 0], [vs, 0], [vs, 0.2], [0, 0.2])
      }
    }
    addOneSlope(1)
    addOneSlope(-1)
    // 屋脊正脊盖瓦
    this.addOrientedBox(cx, yEave + ridgeH + thick * 0.55, cz, ux, uz, len + 0.14, 0.24, 0.34, uvScale)
  }

  /**
   * 任意两点间圆台/圆柱（严格右手系法线朝外：用于树干、枝杈、路灯杆、亭柱、栏杆）
   */
  addTaperedCylinder(pA, pB, rA, rB, sides = 6, capStart = false, capEnd = true) {
    const ax = pB[0] - pA[0], ay = pB[1] - pA[1], az = pB[2] - pA[2]
    const len = Math.hypot(ax, ay, az)
    if (len < 1e-6) return
    const fx = ax / len, fy = ay / len, fz = az / len

    // 选参考向量构造 (rx, ux, f) 严格满足 rx × ux = +f
    let refX = 0, refY = 1, refZ = 0
    if (Math.abs(fy) > 0.94) { refX = 1; refY = 0; refZ = 0 }
    // rx = normalize(ref × f)
    let rx = refY * fz - refZ * fy
    let ry = refZ * fx - refX * fz
    let rz = refX * fy - refY * fx
    const rl = Math.hypot(rx, ry, rz) || 1
    rx /= rl; ry /= rl; rz /= rl
    // ux = f × rx  =>  rx × ux = +f
    const ux = fy * rz - fz * ry
    const uy = fz * rx - fx * rz
    const uz = fx * ry - fy * rx

    const ringA = []
    const ringB = []
    for (let i = 0; i < sides; i++) {
      const ang = (i / sides) * Math.PI * 2
      const c = Math.cos(ang), s = Math.sin(ang)
      ringA.push([
        pA[0] + (rx * c + ux * s) * rA,
        pA[1] + (ry * c + uy * s) * rA,
        pA[2] + (rz * c + uz * s) * rA,
      ])
      ringB.push([
        pB[0] + (rx * c + ux * s) * rB,
        pB[1] + (ry * c + uy * s) * rB,
        pB[2] + (rz * c + uz * s) * rB,
      ])
    }
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides
      // (ringA[j]-ringA[i]) × (ringB[i]-ringA[i]) = (+tangent) × (+f) = OUTWARD
      this.addQuad(ringA[i], ringA[j], ringB[j], ringB[i], [i / sides, 0], [(i + 1) / sides, 0], [(i + 1) / sides, len], [i / sides, len])
    }
    if (capStart && rA > 1e-4) {
      for (let i = 1; i < sides - 1; i++) {
        this.addTri(ringA[0], ringA[i + 1], ringA[i])
      }
    }
    if (capEnd && rB > 1e-4) {
      for (let i = 1; i < sides - 1; i++) {
        this.addTri(ringB[0], ringB[i], ringB[i + 1])
      }
    }
  }

  /**
   * 有机多面体树冠团簇（正二十面体 + 确定性自然扰动 + 椭球缩放 + 严格外法向校验）
   */
  addOrganicCrownLobe(cx, cy, cz, rx, ry, rz, yaw = 0, jitter = 0.14, seed = 1) {
    const cyaw = Math.cos(yaw), syaw = Math.sin(yaw)
    const verts = ICO_RAW_VERTS.map((v, idx) => {
      // 确定性自然起伏，避免呆板纯球体
      const h = Math.sin((seed * 17.31 + idx * 5.73)) * 43758.5453
      const frac = h - Math.floor(h)
      const scale = 1.0 + (frac * 2 - 1) * jitter
      const lx = v[0] * rx * scale
      const ly = v[1] * ry * scale
      const lz = v[2] * rz * scale
      return [
        cx + lx * cyaw - lz * syaw,
        cy + ly,
        cz + lx * syaw + lz * cyaw,
      ]
    })
    for (const [ia, ib, ic] of ICO_FACES) {
      const a = verts[ia], b = verts[ib], c = verts[ic]
      // 校验外法向：dot((b-a)×(c-a), centerToTri) > 0
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2]
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]
      const nx = uy * vz - uz * vy
      const ny = uz * vx - ux * vz
      const nz = ux * vy - uy * vx
      const mx = (a[0] + b[0] + c[0]) / 3 - cx
      const my = (a[1] + b[1] + c[1]) / 3 - cy
      const mz = (a[2] + b[2] + c[2]) / 3 - cz
      if (nx * mx + ny * my + nz * mz >= 0) {
        this.addTri(a, b, c)
      } else {
        this.addTri(a, c, b)
      }
    }
  }

  /** 导出为局部原点归零的 SerializedGeometry（严格通过 scene-core 1e-6 包围盒校验） */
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

// ============================================================================
// 2. 人文环境 PBR 材质库（严格对齐 viewport/src/textures.ts 贴图预设规则）
// ============================================================================

export const HUMAN_ENV_MATERIALS = {
  // 道路与慢行系统
  'mat-env-asphalt': {
    id: 'mat-env-asphalt',
    name: '周边市政辅道与村道沥青路面',
    preset: 'asphalt',
    baseColor: [0.23, 0.24, 0.26],
    roughness: 0.80,
    metalness: 0.03,
    opacity: 1,
    doubleSided: false,
    textureScale: 6,
  },
  'mat-env-bikelane': {
    id: 'mat-env-bikelane',
    name: '非机动车道红褐透水彩铺',
    preset: 'custom',
    baseColor: [0.56, 0.30, 0.24],
    roughness: 0.84,
    metalness: 0.02,
    opacity: 1,
    doubleSided: false,
    textureScale: 4,
  },
  'mat-env-sidewalk': {
    id: 'mat-env-sidewalk',
    name: '人行道花岗岩透水砖（混凝土基）',
    preset: 'concrete',
    baseColor: [0.74, 0.73, 0.70],
    roughness: 0.84,
    metalness: 0.02,
    opacity: 1,
    doubleSided: false,
    textureScale: 3,
  },
  'mat-env-curb': {
    id: 'mat-env-curb',
    name: '花岗岩路缘石与树池石框（混凝土）',
    preset: 'concrete',
    baseColor: [0.81, 0.81, 0.79],
    roughness: 0.78,
    metalness: 0.02,
    opacity: 1,
    doubleSided: false,
    textureScale: 2,
  },
  'mat-env-tactile': {
    id: 'mat-env-tactile',
    name: '人行道黄色盲道引导砖',
    preset: 'custom',
    baseColor: [0.86, 0.68, 0.16],
    roughness: 0.65,
    metalness: 0.03,
    opacity: 1,
    doubleSided: false,
    textureScale: 2,
  },
  'mat-env-wood-deck': {
    id: 'mat-env-wood-deck',
    name: '滨水亲水防腐木栈道与廊凳',
    preset: 'custom',
    baseColor: [0.47, 0.31, 0.20],
    roughness: 0.76,
    metalness: 0.03,
    opacity: 1,
    doubleSided: false,
    textureScale: 3,
  },
  'mat-env-plaza-stone': {
    id: 'mat-env-plaza-stone',
    name: '滨水广场与江南院落青石板（混凝土）',
    preset: 'concrete',
    baseColor: [0.56, 0.59, 0.61],
    roughness: 0.82,
    metalness: 0.02,
    opacity: 1,
    doubleSided: false,
    textureScale: 4,
  },

  // 绿化与多树种植被
  'mat-env-lawn': {
    id: 'mat-env-lawn',
    name: '道路绿化带与滨水生态草皮',
    preset: 'soil',
    baseColor: [0.36, 0.54, 0.28],
    roughness: 0.92,
    metalness: 0.01,
    opacity: 1,
    doubleSided: false,
    textureScale: 6,
  },
  'mat-env-bark': {
    id: 'mat-env-bark',
    name: '乔木树干与枝杈（自然深褐树皮）',
    preset: 'custom',
    baseColor: [0.30, 0.22, 0.16],
    roughness: 0.93,
    metalness: 0.01,
    opacity: 1,
    doubleSided: false,
    textureScale: 2,
  },
  'mat-env-foliage-camphor': {
    id: 'mat-env-foliage-camphor',
    name: '香樟常绿乔木树冠（深翠绿）',
    preset: 'custom',
    baseColor: [0.16, 0.35, 0.17],
    roughness: 0.84,
    metalness: 0.01,
    opacity: 1,
    doubleSided: false,
    textureScale: 2,
  },
  'mat-env-foliage-willow': {
    id: 'mat-env-foliage-willow',
    name: '滨水垂柳与水杉树冠（清雅翠绿）',
    preset: 'custom',
    baseColor: [0.29, 0.48, 0.21],
    roughness: 0.82,
    metalness: 0.01,
    opacity: 1,
    doubleSided: false,
    textureScale: 2,
  },
  'mat-env-foliage-accent': {
    id: 'mat-env-foliage-accent',
    name: '银杏与暖秋点景乔木树冠（金橄榄）',
    preset: 'custom',
    baseColor: [0.58, 0.51, 0.17],
    roughness: 0.82,
    metalness: 0.01,
    opacity: 1,
    doubleSided: false,
    textureScale: 2,
  },
  'mat-env-hedge': {
    id: 'mat-env-hedge',
    name: '市政绿化带修剪灌木绿篱（墨绿）',
    preset: 'custom',
    baseColor: [0.13, 0.27, 0.14],
    roughness: 0.88,
    metalness: 0.01,
    opacity: 1,
    doubleSided: false,
    textureScale: 2,
  },

  // 建筑群落材质
  'mat-env-wall-white': {
    id: 'mat-env-wall-white',
    name: '江南粉墙民居外立面（白灰混凝土）',
    preset: 'concrete',
    baseColor: [0.89, 0.88, 0.84],
    roughness: 0.86,
    metalness: 0.01,
    opacity: 1,
    doubleSided: false,
    textureScale: 4,
  },
  'mat-env-wall-warm': {
    id: 'mat-env-wall-warm',
    name: '现代商住楼暖米色外墙（真石漆混凝土）',
    preset: 'concrete',
    baseColor: [0.82, 0.75, 0.65],
    roughness: 0.84,
    metalness: 0.02,
    opacity: 1,
    doubleSided: false,
    textureScale: 4,
  },
  'mat-env-wall-plinth': {
    id: 'mat-env-wall-plinth',
    name: '建筑深灰石材勒脚与院墙压顶（混凝土）',
    preset: 'concrete',
    baseColor: [0.38, 0.40, 0.43],
    roughness: 0.84,
    metalness: 0.02,
    opacity: 1,
    doubleSided: false,
    textureScale: 3,
  },
  'mat-env-wall-factory': {
    id: 'mat-env-wall-factory',
    name: '现代工业厂房浅灰压型围护板',
    preset: 'custom',
    baseColor: [0.74, 0.78, 0.82],
    roughness: 0.56,
    metalness: 0.24,
    opacity: 1,
    doubleSided: false,
    textureScale: 4,
  },
  'mat-env-accent-blue': {
    id: 'mat-env-accent-blue',
    name: '工业园区建筑湖蓝饰条与门头雨棚',
    preset: 'custom',
    baseColor: [0.22, 0.43, 0.59],
    roughness: 0.42,
    metalness: 0.36,
    opacity: 1,
    doubleSided: false,
    textureScale: 3,
  },
  'mat-env-roof-tile': {
    id: 'mat-env-roof-tile',
    name: '江南黛瓦坡屋顶与马头墙瓦檐',
    preset: 'custom',
    baseColor: [0.20, 0.23, 0.27],
    roughness: 0.76,
    metalness: 0.08,
    opacity: 1,
    doubleSided: false,
    textureScale: 3,
  },
  'mat-env-roof-terracotta': {
    id: 'mat-env-roof-terracotta',
    name: '现代社区红陶坡屋顶瓦面',
    preset: 'custom',
    baseColor: [0.51, 0.27, 0.20],
    roughness: 0.78,
    metalness: 0.04,
    opacity: 1,
    doubleSided: false,
    textureScale: 3,
  },
  'mat-env-roof-metal': {
    id: 'mat-env-roof-metal',
    name: '轻钢工业厂房浅灰金属屋面（钢）',
    preset: 'steel',
    baseColor: [0.56, 0.60, 0.64],
    roughness: 0.38,
    metalness: 0.72,
    opacity: 1,
    doubleSided: false,
    textureScale: 4,
  },
  'mat-env-window-glass': {
    id: 'mat-env-window-glass',
    name: '建筑门窗与幕墙反光玻璃',
    preset: 'glass',
    baseColor: [0.32, 0.46, 0.58],
    roughness: 0.12,
    metalness: 0.20,
    opacity: 0.96,
    doubleSided: false,
    textureScale: 2,
  },
  'mat-env-trim-dark': {
    id: 'mat-env-trim-dark',
    name: '建筑铝合金窗框·栏杆与卷帘门（金属）',
    preset: 'steel',
    baseColor: [0.22, 0.24, 0.27],
    roughness: 0.36,
    metalness: 0.76,
    opacity: 1,
    doubleSided: false,
    textureScale: 2,
  },
  'mat-env-wood-door': {
    id: 'mat-env-wood-door',
    name: '江南仿古红木亭柱与入户大门',
    preset: 'custom',
    baseColor: [0.43, 0.19, 0.14],
    roughness: 0.68,
    metalness: 0.04,
    opacity: 1,
    doubleSided: false,
    textureScale: 2,
  },

  // 市政设施与内河航船
  'mat-env-lamp-pole': {
    id: 'mat-env-lamp-pole',
    name: '市政路灯杆·信号杆与防护栅栏（钢）',
    preset: 'steel',
    baseColor: [0.45, 0.49, 0.53],
    roughness: 0.32,
    metalness: 0.80,
    opacity: 1,
    doubleSided: false,
    textureScale: 2,
  },
  'mat-env-lamp-glow': {
    id: 'mat-env-lamp-glow',
    name: '市政路灯暖白发光灯罩与灯箱',
    preset: 'custom',
    baseColor: [1.0, 0.96, 0.86],
    roughness: 0.24,
    metalness: 0.04,
    opacity: 1,
    doubleSided: false,
    emissive: [1.0, 0.90, 0.68],
    emissiveIntensity: 1.15,
    textureScale: 1,
  },
  'mat-env-barge-hull': {
    id: 'mat-env-barge-hull',
    name: '嘉善塘内河货运驳船船体（钢）',
    preset: 'steel',
    baseColor: [0.24, 0.31, 0.38],
    roughness: 0.46,
    metalness: 0.65,
    opacity: 1,
    doubleSided: false,
    textureScale: 3,
  },
}

// ============================================================================
// 3. 自动化空间避让校验器（确保零穿模、零冲突、零遮挡桥墩/铁路/航道）
// ============================================================================

class SpatialGuard {
  constructor(site) {
    this.groundY = site.groundY ?? 2.4
    this.piers = site.piers ?? [] // 有序桥轴线 26 墩节点 [{ x, z, capRadius, deckHalfW, deckBotY }]
    this.pierObstacles = site.pierObstacles ?? this.piers // 全部独立承台与墩柱精确包围圆 [{ x, z, capRadius }]
    this.railways = site.railways ?? [] // [{ cx, cz, dx, dz, nx, nz, halfFullOuterW, halfLen }]
    this.river = site.river // { cx, cz, dx, dz, halfLen, halfWid }
    this.jinyangRoad = site.jinyangRoad // { cx, cz, dx, dz, nx, nz, halfLen, halfRoadW }
    this.placedFootprints = [] // [{ cx, cz, dx, dz, halfL, halfW, label }]
    this.placedTrees = [] // [{ x, z, r }]
    this.rejectedCount = 0
  }

  /** 点到桥轴线折线的最近距离、所在处半桥宽及梁底标高 */
  queryBridgeCorridor(x, z) {
    let bestD = Infinity
    let bestHalfW = 14.0
    let bestDeckBotY = 15.0
    const pts = this.piers
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1]
      const vx = b.x - a.x, vz = b.z - a.z
      const len2 = vx * vx + vz * vz
      const t = len2 > 1e-6 ? Math.max(0, Math.min(1, ((x - a.x) * vx + (z - a.z) * vz) / len2)) : 0
      const px = a.x + vx * t
      const pz = a.z + vz * t
      const d = Math.hypot(x - px, z - pz)
      if (d < bestD) {
        bestD = d
        bestHalfW = a.deckHalfW + (b.deckHalfW - a.deckHalfW) * t
        bestDeckBotY = a.deckBotY + (b.deckBotY - a.deckBotY) * t
      }
    }
    return { dist: bestD, halfW: bestHalfW, deckBotY: bestDeckBotY }
  }

  /** 点到最近桥墩柱/承台的安全余量（米） */
  minPierClearance(x, z, radius = 0) {
    let minC = Infinity
    for (const p of this.pierObstacles) {
      const c = Math.hypot(x - p.x, z - p.z) - p.capRadius - radius
      if (c < minC) minC = c
    }
    return minC
  }

  /** 检查点 (x, z) 半径 radius 是否侵入任一条铁路护坡+排水沟安全包络 */
  hitsRailway(x, z, radius = 0, extraBuf = 2.6) {
    for (const rw of this.railways) {
      const rx = x - rw.cx, rz = z - rw.cz
      const along = Math.abs(rx * rw.dx + rz * rw.dz)
      const perp = Math.abs(rx * rw.nx + rz * rw.nz)
      const halfL = rw.halfLen ?? 92
      if (along < halfL + radius + 2.0 && perp < rw.halfFullOuterW + radius + extraBuf) {
        return true
      }
    }
    return false
  }

  /** 检查点 (x, z) 半径 radius 是否落入嘉善塘河道与护岸压顶区 */
  hitsRiver(x, z, radius = 0, extraBuf = 1.6) {
    const r = this.river
    if (!r) return false
    const rx = x - r.cx, rz = z - r.cz
    const along = Math.abs(rx * r.dx + rz * r.dz)
    const perp = Math.abs(rx * (-r.dz) + rz * r.dx)
    return along < r.halfLen + radius + extraBuf && perp < r.halfWid + radius + extraBuf
  }

  /** 检查点 (x, z) 半径 radius 是否侵入晋阳西路车行道（及可选人行道带） */
  hitsJinyangRoad(x, z, radius = 0, halfWOverride = null) {
    const rd = this.jinyangRoad
    if (!rd) return false
    const rx = x - rd.cx, rz = z - rd.cz
    const along = Math.abs(rx * rd.dx + rz * rd.dz)
    const perp = Math.abs(rx * rd.nx + rz * rd.nz)
    const hw = halfWOverride ?? rd.halfRoadW
    return along < rd.halfLen + radius + 2.0 && perp < hw + radius
  }

  /** 检查点 (x, z) 半径 radius 是否侵入已落位的建筑/设施包围盒 */
  hitsPlacedFootprint(x, z, radius = 0, roadRadius = null) {
    for (const fp of this.placedFootprints) {
      const rx = x - fp.cx, rz = z - fp.cz
      const u = Math.abs(rx * fp.dx + rz * fp.dz)
      const w = Math.abs(rx * (-fp.dz) + rz * fp.dx)
      const rUse = fp.kind === 'road' && roadRadius !== null ? roadRadius : radius
      if (u < fp.halfL + rUse && w < fp.halfW + rUse) return true
    }
    return false
  }

  /**
   * 综合校验一个定向矩形建筑用地是否安全可放
   */
  canPlaceBuilding(cx, cz, dx, dz, len, wid, margin = 2.5) {
    const dl = Math.hypot(dx, dz) || 1
    const ux = dx / dl, uz = dz / dl
    const wx = -uz, wz = ux
    const hl = len * 0.5, hw = wid * 0.5
    // 采样中心 + 四角 + 四边中点共 9 点
    const samples = [
      [0, 0],
      [-1, -1], [1, -1], [1, 1], [-1, 1],
      [0, -1], [0, 1], [-1, 0], [1, 0],
    ]
    for (const [su, sw] of samples) {
      const px = cx + ux * (su * hl) + wx * (sw * hw)
      const pz = cz + uz * (su * hl) + wz * (sw * hw)
      const br = this.queryBridgeCorridor(px, pz)
      if (br.dist < br.halfW + 6.5) return false
      if (this.minPierClearance(px, pz, margin) < 3.0) return false
      if (this.hitsRailway(px, pz, margin, 3.2)) return false
      if (this.hitsRiver(px, pz, margin, 5.5)) return false
      if (this.hitsJinyangRoad(px, pz, margin, 22.8)) return false
      if (this.hitsPlacedFootprint(px, pz, margin * 0.7)) return false
    }
    return true
  }

  registerFootprint(cx, cz, dx, dz, len, wid, label = '', kind = 'building') {
    const dl = Math.hypot(dx, dz) || 1
    this.placedFootprints.push({
      cx, cz, dx: dx / dl, dz: dz / dl,
      halfL: len * 0.5, halfW: wid * 0.5, label, kind,
    })
  }

  /**
   * 校验一棵乔木是否安全可种（不碰桥墩、不穿主梁、不进铁路/河道/车行道/房屋）
   */
  canPlaceTree(x, z, crownRadius = 3.0, treeHeight = 9.0, allowNearRoad = false) {
    const br = this.queryBridgeCorridor(x, z)
    // 桥下净空足够且远离桥墩可种矮树，否则必须退离桥梁外缘
    if (br.dist < br.halfW + crownRadius * 0.7 + 1.5) {
      if (treeHeight > br.deckBotY - this.groundY - 4.0) return false
      if (this.minPierClearance(x, z, crownRadius * 0.6) < 2.2) return false
    } else {
      if (this.minPierClearance(x, z, crownRadius * 0.6) < 2.0) return false
    }
    if (this.hitsRailway(x, z, crownRadius * 0.75, 2.2)) return false
    if (this.hitsRiver(x, z, crownRadius * 0.45, 0.8)) return false
    if (!allowNearRoad && this.hitsJinyangRoad(x, z, crownRadius * 0.55, 16.5)) return false
    if (allowNearRoad && this.hitsJinyangRoad(x, z, 0.8, 13.4)) return false
    if (this.hitsPlacedFootprint(x, z, crownRadius * 0.65 + 0.8, 0.85)) return false
    for (const pt of this.placedTrees) {
      if (Math.hypot(x - pt.x, z - pt.z) < Math.max(4.2, (crownRadius + pt.r) * 0.68)) return false
    }
    return true
  }

  registerTree(x, z, r = 2.6) {
    this.placedTrees.push({ x, z, r })
  }
}

// ============================================================================
// 4. 精细组件构造器：多树种乔灌木、江南民居、现代商住、轻钢厂房、市政设施、航船
// ============================================================================

function createEnvBuckets() {
  return {
    // 道路与人行道系统
    asphalt: new EnvMeshCollector(),
    bikeLane: new EnvMeshCollector(),
    sidewalk: new EnvMeshCollector(),
    curb: new EnvMeshCollector(),
    tactile: new EnvMeshCollector(),
    markingWhite: new EnvMeshCollector(),
    markingYellow: new EnvMeshCollector(),
    plazaStone: new EnvMeshCollector(),
    woodDeck: new EnvMeshCollector(),

    // 绿化与植被
    lawn: new EnvMeshCollector(),
    bark: new EnvMeshCollector(),
    foliageCamphor: new EnvMeshCollector(),
    foliageWillow: new EnvMeshCollector(),
    foliageAccent: new EnvMeshCollector(),
    hedge: new EnvMeshCollector(),

    // 沿线建筑群落
    wallWhite: new EnvMeshCollector(),
    wallWarm: new EnvMeshCollector(),
    wallPlinth: new EnvMeshCollector(),
    wallFactory: new EnvMeshCollector(),
    accentBlue: new EnvMeshCollector(),
    roofTile: new EnvMeshCollector(),
    roofTerracotta: new EnvMeshCollector(),
    roofMetal: new EnvMeshCollector(),
    windowGlass: new EnvMeshCollector(),
    trimDark: new EnvMeshCollector(),
    woodDoor: new EnvMeshCollector(),

    // 市政附属与内河航船
    lampPole: new EnvMeshCollector(),
    lampGlow: new EnvMeshCollector(),
    bargeHull: new EnvMeshCollector(),
  }
}

/**
 * 种植一棵精细多形态乔木：
 *   species: 'camphor'（香樟阔冠）| 'willow'（滨水垂柳）| 'metasequoia'（水杉塔冠）| 'ginkgo'（银杏点景）
 */
function addDetailedTree(B, x, yBase, z, species, scale, rng, seedId) {
  const s = scale
  const yaw = rng() * Math.PI * 2

  if (species === 'camphor') {
    const trunkH = 3.2 * s
    const leanX = (rng() - 0.5) * 0.25 * s
    const leanZ = (rng() - 0.5) * 0.25 * s
    const pRoot = [x, yBase - 0.12, z]
    const pMid = [x + leanX * 0.4, yBase + trunkH * 0.55, z + leanZ * 0.4]
    const pTop = [x + leanX, yBase + trunkH, z + leanZ]
    B.bark.addTaperedCylinder(pRoot, pMid, 0.26 * s, 0.19 * s, 6, false, false)
    B.bark.addTaperedCylinder(pMid, pTop, 0.19 * s, 0.13 * s, 6, false, true)
    // 2~3 根斜展一级主枝，从低视角仰望树冠有真实骨架感
    for (let bi = 0; bi < 3; bi++) {
      const ba = yaw + bi * ((Math.PI * 2) / 3) + (rng() - 0.5) * 0.4
      const bTip = [
        pTop[0] + Math.cos(ba) * 1.35 * s,
        pTop[1] + 1.15 * s,
        pTop[2] + Math.sin(ba) * 1.35 * s,
      ]
      B.bark.addTaperedCylinder(
        [pTop[0], pTop[1] - 0.35 * s, pTop[2]],
        bTip,
        0.095 * s,
        0.045 * s,
        5,
        false,
        true
      )
    }
    // 5 瓣交错宽伞形香樟树冠（层次饱满）
    const foliage = B.foliageCamphor
    foliage.addOrganicCrownLobe(pTop[0], pTop[1] + 2.35 * s, pTop[2], 2.55 * s, 1.95 * s, 2.45 * s, yaw, 0.14, seedId * 11 + 1)
    for (let li = 0; li < 4; li++) {
      const la = yaw + li * (Math.PI * 0.5) + 0.35
      const rad = (1.35 + rng() * 0.35) * s
      foliage.addOrganicCrownLobe(
        pTop[0] + Math.cos(la) * rad,
        pTop[1] + (1.45 + (li % 2) * 0.45) * s,
        pTop[2] + Math.sin(la) * rad,
        (1.65 + rng() * 0.25) * s,
        (1.30 + rng() * 0.20) * s,
        (1.60 + rng() * 0.25) * s,
        la,
        0.15,
        seedId * 11 + li + 2
      )
    }
    return
  }

  if (species === 'willow') {
    const trunkH = 3.6 * s
    const leanX = Math.cos(yaw) * 0.65 * s
    const leanZ = Math.sin(yaw) * 0.65 * s
    const pRoot = [x, yBase - 0.12, z]
    const pMid = [x + leanX * 0.45, yBase + trunkH * 0.52, z + leanZ * 0.45]
    const pTop = [x + leanX, yBase + trunkH, z + leanZ]
    B.bark.addTaperedCylinder(pRoot, pMid, 0.24 * s, 0.17 * s, 6, false, false)
    B.bark.addTaperedCylinder(pMid, pTop, 0.17 * s, 0.11 * s, 6, false, true)
    // 4 簇舒展下垂的垂柳冠瓣
    const foliage = B.foliageWillow
    foliage.addOrganicCrownLobe(pTop[0], pTop[1] + 2.1 * s, pTop[2], 2.2 * s, 1.8 * s, 2.2 * s, yaw, 0.16, seedId * 13 + 1)
    for (let li = 0; li < 4; li++) {
      const la = yaw + li * (Math.PI * 0.5) + (rng() - 0.5) * 0.3
      foliage.addOrganicCrownLobe(
        pTop[0] + Math.cos(la) * 1.45 * s,
        pTop[1] + 0.85 * s,
        pTop[2] + Math.sin(la) * 1.45 * s,
        1.25 * s,
        2.15 * s, // 纵向垂坠感
        1.25 * s,
        la,
        0.16,
        seedId * 13 + li + 2
      )
    }
    return
  }

  if (species === 'metasequoia') {
    // 江南湿地与铁路防护林标志性水杉：挺拔通直塔形冠
    const totalH = 11.5 * s
    B.bark.addTaperedCylinder([x, yBase - 0.12, z], [x, yBase + totalH * 0.65, z], 0.24 * s, 0.08 * s, 6, false, true)
    const foliage = rng() > 0.35 ? B.foliageWillow : B.foliageCamphor
    const tiers = [
      { y: 3.4, r: 2.05, h: 1.85 },
      { y: 5.3, r: 1.72, h: 1.75 },
      { y: 7.2, r: 1.32, h: 1.65 },
      { y: 9.0, r: 0.92, h: 1.55 },
      { y: 10.6, r: 0.52, h: 1.25 },
    ]
    for (let ti = 0; ti < tiers.length; ti++) {
      const t = tiers[ti]
      foliage.addOrganicCrownLobe(
        x, yBase + t.y * s, z,
        t.r * s, t.h * s, t.r * s,
        yaw + ti * 0.9, 0.13, seedId * 17 + ti
      )
    }
    return
  }

  // 'ginkgo' — 银杏/暖秋点景树
  const trunkH = 3.5 * s
  B.bark.addTaperedCylinder([x, yBase - 0.12, z], [x, yBase + trunkH, z], 0.21 * s, 0.12 * s, 6, false, true)
  B.foliageAccent.addOrganicCrownLobe(x, yBase + trunkH + 2.5 * s, z, 2.0 * s, 2.1 * s, 2.0 * s, yaw, 0.15, seedId * 19 + 1)
  for (let li = 0; li < 3; li++) {
    const la = yaw + li * ((Math.PI * 2) / 3)
    B.foliageAccent.addOrganicCrownLobe(
      x + Math.cos(la) * 1.15 * s,
      yBase + trunkH + (1.4 + li * 0.35) * s,
      z + Math.sin(la) * 1.15 * s,
      1.35 * s, 1.35 * s, 1.35 * s,
      la, 0.15, seedId * 19 + li + 2
    )
  }
}

/** 市政路灯（单臂或双臂 LED 路灯杆 + 悬臂 + 灯头 + 暖白发光面） */
function addStreetlight(B, x, yBase, z, armDx, armDz, doubleArm = false, poleH = 8.4) {
  const al = Math.hypot(armDx, armDz) || 1
  const ax = armDx / al, az = armDz / al
  // 法兰底座 + 锥形灯杆
  B.lampPole.addTaperedCylinder([x, yBase, z], [x, yBase + 0.35, z], 0.18, 0.15, 6, false, true)
  B.lampPole.addTaperedCylinder([x, yBase + 0.35, z], [x, yBase + poleH, z], 0.11, 0.06, 6, false, true)
  const sides = doubleArm ? [1, -1] : [1]
  for (const s of sides) {
    const pElbow = [x + ax * (s * 0.9), yBase + poleH + 0.32, z + az * (s * 0.9)]
    const pTip = [x + ax * (s * 1.85), yBase + poleH + 0.45, z + az * (s * 1.85)]
    B.lampPole.addTaperedCylinder([x, yBase + poleH - 0.15, z], pElbow, 0.042, 0.036, 5, false, true)
    B.lampPole.addTaperedCylinder(pElbow, pTip, 0.036, 0.032, 5, false, true)
    // 灯壳 + 下表面暖白发光罩
    B.lampPole.addOrientedBox(pTip[0], pTip[1] - 0.04, pTip[2], ax, az, 0.62, 0.10, 0.26)
    B.lampGlow.addOrientedBox(pTip[0], pTip[1] - 0.09, pTip[2], ax, az, 0.48, 0.06, 0.20)
  }
}

/** 滨水/公园庭院草坪灯（低矮精致） */
function addBollardLamp(B, x, yBase, z) {
  B.lampPole.addTaperedCylinder([x, yBase, z], [x, yBase + 0.72, z], 0.09, 0.08, 6, false, true)
  B.lampGlow.addTaperedCylinder([x, yBase + 0.72, z], [x, yBase + 0.92, z], 0.082, 0.082, 6, false, true)
  B.lampPole.addTaperedCylinder([x, yBase + 0.92, z], [x, yBase + 1.00, z], 0.10, 0.04, 6, false, true)
}

/** 现代玻璃公交候车亭（结构钢柱 + 挑檐顶棚 + 反光玻璃背板 + 候车长凳 + 线路灯箱） */
function addBusShelter(B, cx, yBase, cz, dx, dz) {
  const dl = Math.hypot(dx, dz) || 1
  const ux = dx / dl, uz = dz / dl
  const wx = -uz, wz = ux
  const pt = (s, y, t) => [cx + ux * s + wx * t, y, cz + uz * s + wz * t]
  // 4 根立柱
  for (const s of [-3.4, -1.1, 1.1, 3.4]) {
    B.lampPole.addOrientedBox(...pt(s, yBase, -0.65), ux, uz, 0.12, 2.72, 0.12)
  }
  // 悬挑顶棚 + 蓝色装饰边带
  B.lampPole.addOrientedBox(...pt(0, yBase + 2.70, 0.15), ux, uz, 7.6, 0.16, 2.15)
  B.accentBlue.addOrientedBox(...pt(0, yBase + 2.72, 1.18), ux, uz, 7.62, 0.14, 0.10)
  // 后侧反光玻璃广告背板 + 发光站牌灯箱
  B.windowGlass.addOrientedBox(...pt(-1.1, yBase + 0.42, -0.62), ux, uz, 4.3, 1.95, 0.06)
  B.lampGlow.addOrientedBox(...pt(2.25, yBase + 0.55, -0.60), ux, uz, 1.95, 1.65, 0.14)
  // 防腐木候车座椅
  B.woodDeck.addOrientedBox(...pt(-1.1, yBase + 0.45, -0.22), ux, uz, 3.6, 0.08, 0.44)
  B.lampPole.addOrientedBox(...pt(-2.5, yBase, -0.22), ux, uz, 0.08, 0.45, 0.36)
  B.lampPole.addOrientedBox(...pt(0.3, yBase, -0.22), ux, uz, 0.08, 0.45, 0.36)
}

/** 交通信号灯悬臂杆（晋阳西路交叉口标志性市政细节） */
function addTrafficSignalPole(B, x, yBase, z, armDx, armDz) {
  const al = Math.hypot(armDx, armDz) || 1
  const ax = armDx / al, az = armDz / al
  B.lampPole.addTaperedCylinder([x, yBase, z], [x, yBase + 6.4, z], 0.16, 0.11, 6, false, true)
  const pEnd = [x + ax * 6.2, yBase + 6.1, z + az * 6.2]
  B.lampPole.addTaperedCylinder([x, yBase + 6.0, z], pEnd, 0.10, 0.07, 6, false, true)
  // 2 组信号灯箱
  for (const frac of [0.55, 0.88]) {
    const bx = x + ax * (6.2 * frac)
    const bz = z + az * (6.2 * frac)
    B.trimDark.addOrientedBox(bx, yBase + 5.65, bz, ax, az, 1.15, 0.44, 0.24)
    B.lampGlow.addOrientedBox(bx, yBase + 5.74, bz, ax, az, 0.92, 0.24, 0.26)
  }
}

/** 滨水/广场休憩长凳 */
function addParkBench(B, cx, yBase, cz, dx, dz) {
  const dl = Math.hypot(dx, dz) || 1
  const ux = dx / dl, uz = dz / dl
  const wx = -uz, wz = ux
  B.woodDeck.addOrientedBox(cx, yBase + 0.42, cz, ux, uz, 2.0, 0.08, 0.48)
  B.woodDeck.addOrientedBox(cx - wx * 0.20, yBase + 0.56, cz - wz * 0.20, ux, uz, 2.0, 0.34, 0.07)
  B.trimDark.addOrientedBox(cx - ux * 0.78, yBase, cz - uz * 0.78, ux, uz, 0.10, 0.44, 0.44)
  B.trimDark.addOrientedBox(cx + ux * 0.78, yBase, cz + uz * 0.78, ux, uz, 0.10, 0.44, 0.44)
}

/** 沿线段布置精致分段金属栏杆（立柱 + 上横杆 + 中横杆） */
function addRailingLine(B, x0, z0, x1, z1, yBase, height = 1.08, postStep = 2.6, useWoodTop = false) {
  const dx = x1 - x0, dz = z1 - z0
  const len = Math.hypot(dx, dz)
  if (len < 0.8) return
  const ux = dx / len, uz = dz / len
  const cx = (x0 + x1) * 0.5, cz = (z0 + z1) * 0.5
  const topCollector = useWoodTop ? B.woodDeck : B.lampPole
  topCollector.addOrientedBox(cx, yBase + height - 0.06, cz, ux, uz, len, 0.07, 0.08)
  B.lampPole.addOrientedBox(cx, yBase + height * 0.52, cz, ux, uz, len, 0.04, 0.04)
  B.lampPole.addOrientedBox(cx, yBase + 0.14, cz, ux, uz, len, 0.04, 0.04)
  const nPosts = Math.max(2, Math.round(len / postStep) + 1)
  for (let i = 0; i < nPosts; i++) {
    const f = i / (nPosts - 1)
    B.lampPole.addOrientedBox(x0 + dx * f, yBase, z0 + dz * f, ux, uz, 0.07, height, 0.07)
  }
}

/**
 * 江南粉墙黛瓦民居（2~3 层：石材勒脚 + 白灰墙体 + 实体双坡黛瓦屋顶挑檐 + 山墙 + 可选马头墙 +
 * 铝合金窗框与反光玻璃 + 入口大门雨棚 + 阳台栏杆 + 太阳能热水器 + 围合小院墙）
 */
function addJiangnanHouse(B, spec) {
  const {
    cx, cz, dx, dz, yBase,
    len = 12.6, wid = 8.4, floors = 2,
    hasHorseHead = false,
    hasCourtyard = true,
    hasWing = false,
    roofKind = 'tile', // 'tile' | 'terracotta'
  } = spec
  const dl = Math.hypot(dx, dz) || 1
  const ux = dx / dl, uz = dz / dl
  const wx = -uz, wz = ux
  const pt = (s, y, t) => [cx + ux * s + wx * t, y, cz + uz * s + wz * t]

  const floorH = 3.15
  const plinthH = 0.58
  const wallH = floors * floorH
  const eaveY = yBase + plinthH + wallH
  const ridgeH = Math.min(2.65, wid * 0.28)
  const wallCol = B.wallWhite
  const roofCol = roofKind === 'terracotta' ? B.roofTerracotta : B.roofTile

  // 1) 石材防潮勒脚 + 主体粉墙
  B.wallPlinth.addOrientedBox(cx, yBase - 0.15, cz, ux, uz, len + 0.18, plinthH + 0.15, wid + 0.18)
  wallCol.addOrientedBox(cx, yBase + plinthH, cz, ux, uz, len, wallH, wid)
  // 檐口腰线
  B.wallPlinth.addOrientedBox(cx, eaveY - 0.16, cz, ux, uz, len + 0.14, 0.16, wid + 0.14)
  // 2) 山墙三角墙体 + 实体双坡挑檐黛瓦屋顶
  wallCol.addGablePrism(cx, eaveY, cz, ux, uz, len, ridgeH, wid)
  roofCol.addPitchedRoofSlabs(cx, eaveY - 0.10, cz, ux, uz, len + 1.10, wid + 1.25, ridgeH + 0.12, 0.22)

  // 3) 可选经典江南阶梯式马头墙（两山墙外缘）
  if (hasHorseHead) {
    for (const endS of [-1, 1]) {
      const sx = endS * (len * 0.5 + 0.16)
      // 三级阶梯封火山墙
      wallCol.addOrientedBox(...pt(sx, yBase + plinthH, 0), ux, uz, 0.34, wallH + ridgeH * 0.42, wid + 0.45)
      roofCol.addOrientedBox(...pt(sx, eaveY + ridgeH * 0.42, 0), ux, uz, 0.52, 0.18, wid + 0.65)
      wallCol.addOrientedBox(...pt(sx, eaveY + ridgeH * 0.35, 0), ux, uz, 0.34, ridgeH * 0.48, wid * 0.62)
      roofCol.addOrientedBox(...pt(sx, eaveY + ridgeH * 0.83, 0), ux, uz, 0.52, 0.18, wid * 0.68)
      wallCol.addOrientedBox(...pt(sx, eaveY + ridgeH * 0.78, 0), ux, uz, 0.34, ridgeH * 0.45, wid * 0.28)
      roofCol.addOrientedBox(...pt(sx, eaveY + ridgeH * 1.23, 0), ux, uz, 0.54, 0.20, wid * 0.36)
    }
  }

  // 4) 前后立面精细开窗（深灰铝合金窗框 + 反光玻璃 + 窗台挑板）
  const winCols = Math.max(2, Math.floor(len / 3.1))
  const winStep = (len - 2.2) / Math.max(1, winCols - 1)
  for (let fl = 0; fl < floors; fl++) {
    const wy = yBase + plinthH + fl * floorH + 0.95
    for (const faceSign of [-1, 1]) {
      const ft = faceSign * (wid * 0.5 + 0.04)
      for (let wi = 0; wi < winCols; wi++) {
        const ws = winCols === 1 ? 0 : -(len - 2.2) * 0.5 + wi * winStep
        // 一层前立面中央留给入户大门
        if (fl === 0 && faceSign === 1 && Math.abs(ws) < 1.3) continue
        B.trimDark.addOrientedBox(...pt(ws, wy, ft), ux, uz, 1.56, 1.48, 0.12)
        B.windowGlass.addOrientedBox(...pt(ws, wy + 0.08, ft + faceSign * 0.025), ux, uz, 1.38, 1.32, 0.09)
        B.wallPlinth.addOrientedBox(...pt(ws, wy - 0.08, ft + faceSign * 0.06), ux, uz, 1.72, 0.10, 0.20)
      }
    }
  }

  // 5) 前立面入户大门 + 挑檐雨棚 + 台阶 + 二层南向小阳台
  const frontT = wid * 0.5
  B.woodDoor.addOrientedBox(...pt(0, yBase + plinthH, frontT + 0.05), ux, uz, 1.65, 2.35, 0.14)
  B.trimDark.addOrientedBox(...pt(0, yBase + plinthH + 2.42, frontT + 0.58), ux, uz, 2.55, 0.14, 1.15)
  B.wallPlinth.addOrientedBox(...pt(0, yBase, frontT + 0.52), ux, uz, 2.4, plinthH * 0.72, 1.05)
  if (floors >= 2) {
    const balY = yBase + plinthH + floorH
    B.wallPlinth.addOrientedBox(...pt(0, balY - 0.12, frontT + 0.65), ux, uz, 3.6, 0.16, 1.30)
    // 阳台金属栏杆
    const bL = pt(-1.72, balY, frontT + 1.24)
    const bR = pt(1.72, balY, frontT + 1.24)
    addRailingLine(B, bL[0], bL[2], bR[0], bR[2], balY + 0.04, 1.02, 1.2, false)
  }

  // 6) 可选附房小偏屋（让村落天际线错落有致，不显呆板）
  if (hasWing) {
    const wingLen = 4.6, wingWid = 4.8, wingH = 3.2
    const wx0 = len * 0.5 + wingLen * 0.5 - 0.1
    const wt0 = -wid * 0.18
    const wc = pt(wx0, yBase, wt0)
    B.wallPlinth.addOrientedBox(wc[0], yBase - 0.15, wc[2], ux, uz, wingLen + 0.1, plinthH + 0.15, wingWid + 0.1)
    wallCol.addOrientedBox(wc[0], yBase + plinthH, wc[2], ux, uz, wingLen, wingH, wingWid)
    roofCol.addPitchedRoofSlabs(wc[0], yBase + plinthH + wingH - 0.08, wc[2], ux, uz, wingLen + 0.7, wingWid + 0.85, 1.15, 0.18)
  }

  // 7) 可选江南小院围墙 + 院门柱 + 青石院坪
  if (hasCourtyard) {
    const ydDepth = 4.6
    const ydLen = len + 2.2
    const ydCenterT = frontT + ydDepth * 0.5
    B.plazaStone.addOrientedBox(...pt(0, yBase - 0.04, ydCenterT), ux, uz, ydLen, 0.12, ydDepth)
    const wallH2 = 1.85
    const frontWallT = frontT + ydDepth
    // 左右侧院墙
    for (const sSide of [-1, 1]) {
      const xs = sSide * (ydLen * 0.5)
      wallCol.addOrientedBox(...pt(xs, yBase, ydCenterT), ux, uz, 0.28, wallH2, ydDepth)
      roofCol.addOrientedBox(...pt(xs, yBase + wallH2, ydCenterT), ux, uz, 0.44, 0.14, ydDepth + 0.2)
    }
    // 前院墙（中间留 2.6m 院门开口 + 门柱）
    const segL = (ydLen - 2.6) * 0.5
    for (const sSide of [-1, 1]) {
      const xs = sSide * (1.3 + segL * 0.5)
      wallCol.addOrientedBox(...pt(xs, yBase, frontWallT), ux, uz, segL, wallH2, 0.28)
      roofCol.addOrientedBox(...pt(xs, yBase + wallH2, frontWallT), ux, uz, segL + 0.1, 0.14, 0.44)
      // 门柱
      const px = sSide * 1.38
      B.wallPlinth.addOrientedBox(...pt(px, yBase, frontWallT), ux, uz, 0.46, wallH2 + 0.48, 0.46)
      roofCol.addOrientedBox(...pt(px, yBase + wallH2 + 0.48, frontWallT), ux, uz, 0.62, 0.16, 0.62)
    }
  }
}

/**
 * 现代多层商住综合楼/社区住宅楼（4~6 层：底层沿街商业/架空裙房 + 标准层韵律开窗与阳台 +
 * 坡屋顶或女儿墙平屋顶 + 屋顶楼梯间机房）
 */
function addModernResidentialBuilding(B, spec) {
  const {
    cx, cz, dx, dz, yBase,
    len = 28.0, wid = 12.2, floors = 5,
    hasRetailBase = false,
    pitchedRoof = true,
    wallStyle = 'warm', // 'warm' | 'white'
  } = spec
  const dl = Math.hypot(dx, dz) || 1
  const ux = dx / dl, uz = dz / dl
  const wx = -uz, wz = ux
  const pt = (s, y, t) => [cx + ux * s + wx * t, y, cz + uz * s + wz * t]

  const baseH = hasRetailBase ? 4.1 : 0.75
  const stdFloorH = 3.05
  const upperFloors = hasRetailBase ? floors - 1 : floors
  const upperH = upperFloors * stdFloorH
  const topY = yBase + baseH + upperH
  const wallCol = wallStyle === 'white' ? B.wallWhite : B.wallWarm

  // 1) 底层裙房 / 勒脚
  if (hasRetailBase) {
    B.wallPlinth.addOrientedBox(cx, yBase - 0.15, cz, ux, uz, len + 0.6, baseH + 0.15, wid + 0.8)
    // 沿街商铺大片橱窗玻璃 + 商招灯箱带
    const bays = Math.max(3, Math.floor(len / 4.8))
    const bayW = (len - 1.4) / bays
    for (let bi = 0; bi < bays; bi++) {
      const bs = -(len - 1.4) * 0.5 + (bi + 0.5) * bayW
      B.windowGlass.addOrientedBox(...pt(bs, yBase + 0.25, wid * 0.5 + 0.42), ux, uz, bayW - 0.65, 2.75, 0.10)
      B.accentBlue.addOrientedBox(...pt(bs, yBase + 3.15, wid * 0.5 + 0.52), ux, uz, bayW - 0.35, 0.72, 0.16)
    }
    // 商业挑檐雨棚
    B.trimDark.addOrientedBox(...pt(0, yBase + baseH - 0.10, wid * 0.5 + 0.95), ux, uz, len + 0.8, 0.18, 1.35)
  } else {
    B.wallPlinth.addOrientedBox(cx, yBase - 0.15, cz, ux, uz, len + 0.24, baseH + 0.15, wid + 0.24)
  }

  // 2) 主体标准层 + 建筑立面水平腰线与单元竖向凹凸分缝
  wallCol.addOrientedBox(cx, yBase + baseH, cz, ux, uz, len, upperH, wid)
  for (let fl = 0; fl <= upperFloors; fl++) {
    const ly = yBase + baseH + fl * stdFloorH
    if (fl === 0 || fl === upperFloors) {
      B.wallPlinth.addOrientedBox(cx, ly - 0.12, cz, ux, uz, len + 0.26, 0.22, wid + 0.26)
    }
  }

  // 3) 韵律开窗 + 单元飘窗/阳台
  const winCols = Math.max(4, Math.floor(len / 3.6))
  const stepS = (len - 2.6) / Math.max(1, winCols - 1)
  for (let fl = 0; fl < upperFloors; fl++) {
    const wy = yBase + baseH + fl * stdFloorH + 0.88
    for (const side of [-1, 1]) {
      const ft = side * (wid * 0.5 + 0.05)
      for (let wi = 0; wi < winCols; wi++) {
        const ws = -(len - 2.6) * 0.5 + wi * stepS
        const isBalcony = side === 1 && (wi % 2 === 1)
        if (isBalcony) {
          // 凸阳台挑板 + 反光落地窗 + 金属护栏
          const by = yBase + baseH + fl * stdFloorH
          B.wallPlinth.addOrientedBox(...pt(ws, by, side * (wid * 0.5 + 0.55)), ux, uz, 2.55, 0.14, 1.15)
          B.trimDark.addOrientedBox(...pt(ws, by + 0.14, side * (wid * 0.5 + 1.06)), ux, uz, 2.50, 0.98, 0.08)
          B.windowGlass.addOrientedBox(...pt(ws, by + 0.22, side * (wid * 0.5 + 1.08)), ux, uz, 2.34, 0.82, 0.06)
          B.windowGlass.addOrientedBox(...pt(ws, by + 0.16, ft), ux, uz, 2.10, 2.25, 0.09)
        } else {
          B.trimDark.addOrientedBox(...pt(ws, wy, ft), ux, uz, 1.82, 1.56, 0.12)
          B.windowGlass.addOrientedBox(...pt(ws, wy + 0.08, ft + side * 0.025), ux, uz, 1.64, 1.40, 0.09)
        }
      }
    }
    // 两侧山墙楼梯间小窗
    for (const endS of [-1, 1]) {
      const es = endS * (len * 0.5 + 0.05)
      B.trimDark.addOrientedBox(...pt(es, wy, 0), ux, uz, 0.12, 1.42, 1.65)
      B.windowGlass.addOrientedBox(...pt(es + endS * 0.025, wy + 0.08, 0), ux, uz, 0.09, 1.26, 1.48)
    }
  }

  // 4) 屋顶形态：江南坡屋顶（暖陶瓦/黛瓦）或现代女儿墙+机房平屋顶
  if (pitchedRoof) {
    const ridgeH = Math.min(3.1, wid * 0.24)
    wallCol.addGablePrism(cx, topY, cz, ux, uz, len, ridgeH, wid)
    const rCol = wallStyle === 'white' ? B.roofTile : B.roofTerracotta
    rCol.addPitchedRoofSlabs(cx, topY - 0.10, cz, ux, uz, len + 1.1, wid + 1.3, ridgeH + 0.12, 0.26)
  } else {
    // 现代女儿墙围合 + 屋顶深灰保温层 + 楼梯间/电梯机房
    const parH = 1.15
    B.wallPlinth.addOrientedBox(cx, topY, cz, ux, uz, len - 0.4, 0.22, wid - 0.4)
    for (const side of [-1, 1]) {
      wallCol.addOrientedBox(...pt(0, topY, side * (wid * 0.5 - 0.16)), ux, uz, len, parH, 0.32)
      B.wallPlinth.addOrientedBox(...pt(0, topY + parH, side * (wid * 0.5 - 0.16)), ux, uz, len + 0.12, 0.14, 0.42)
    }
    for (const endS of [-1, 1]) {
      wallCol.addOrientedBox(...pt(endS * (len * 0.5 - 0.16), topY, 0), ux, uz, 0.32, parH, wid - 0.64)
      B.wallPlinth.addOrientedBox(...pt(endS * (len * 0.5 - 0.16), topY + parH, 0), ux, uz, 0.42, 0.14, wid + 0.12)
    }
    // 屋顶电梯/楼梯间机房
    for (const mOff of [-len * 0.24, len * 0.24]) {
      wallCol.addOrientedBox(...pt(mOff, topY, -1.2), ux, uz, 4.6, 2.75, 4.0)
      B.wallPlinth.addOrientedBox(...pt(mOff, topY + 2.75, -1.2), ux, uz, 5.0, 0.22, 4.4)
    }
  }
}

/**
 * 现代轻钢工业厂房/物流仓库（混凝土勒脚 + 浅灰压型外墙 + 湖蓝檐口饰带 +
 * 高侧采光窗带 + 金属双坡屋面与通长屋脊采光天窗 + 装卸卷帘大门与雨棚）
 */
function addIndustrialWorkshop(B, spec) {
  const {
    cx, cz, dx, dz, yBase,
    len = 46.0, wid = 22.0, eaveH = 8.4,
  } = spec
  const dl = Math.hypot(dx, dz) || 1
  const ux = dx / dl, uz = dz / dl
  const wx = -uz, wz = ux
  const pt = (s, y, t) => [cx + ux * s + wx * t, y, cz + uz * s + wz * t]

  const dadoH = 1.65
  const ridgeH = wid * 0.11
  const topY = yBase + eaveH

  // 1) 混凝土防撞墙裙 + 压型钢板围护墙体 + 湖蓝檐口建筑饰带
  B.wallPlinth.addOrientedBox(cx, yBase - 0.15, cz, ux, uz, len + 0.24, dadoH + 0.15, wid + 0.24)
  B.wallFactory.addOrientedBox(cx, yBase + dadoH, cz, ux, uz, len, eaveH - dadoH, wid)
  B.accentBlue.addOrientedBox(cx, topY - 0.85, cz, ux, uz, len + 0.26, 0.72, wid + 0.26)

  // 2) 山墙 + 金属低坡双坡屋面 + 通长屋脊采光通风气楼
  B.wallFactory.addGablePrism(cx, topY, cz, ux, uz, len, ridgeH, wid)
  B.roofMetal.addPitchedRoofSlabs(cx, topY - 0.08, cz, ux, uz, len + 0.9, wid + 1.1, ridgeH + 0.10, 0.24)
  // 屋脊气楼（玻璃采光带 + 金属顶盖）
  B.windowGlass.addOrientedBox(cx, topY + ridgeH + 0.12, cz, ux, uz, len * 0.74, 0.95, 2.2)
  B.roofMetal.addOrientedBox(cx, topY + ridgeH + 1.06, cz, ux, uz, len * 0.78, 0.22, 2.9)

  // 3) 两侧通长高窗带 + 结构柱墩竖向肋条
  const bayCount = Math.max(4, Math.floor(len / 7.5))
  const bayW = len / bayCount
  for (const side of [-1, 1]) {
    const ft = side * (wid * 0.5 + 0.08)
    // 通长高侧采光窗
    B.trimDark.addOrientedBox(...pt(0, topY - 2.55, ft), ux, uz, len - 2.4, 1.32, 0.12)
    B.windowGlass.addOrientedBox(...pt(0, topY - 2.48, ft + side * 0.03), ux, uz, len - 2.8, 1.16, 0.09)
    // 竖向钢柱外肋
    for (let bi = 0; bi <= bayCount; bi++) {
      const bs = -len * 0.5 + bi * bayW
      B.wallPlinth.addOrientedBox(...pt(bs, yBase, ft), ux, uz, 0.36, eaveH, 0.24)
    }
  }

  // 4) 前立面 2~3 座大型装卸卷帘大门 + 蓝色悬挑防雨棚 + 混凝土地坪装卸台
  const doorCount = len >= 38 ? 3 : 2
  for (let di = 0; di < doorCount; di++) {
    const ds = (di - (doorCount - 1) * 0.5) * 11.5
    B.trimDark.addOrientedBox(...pt(ds, yBase, wid * 0.5 + 0.10), ux, uz, 4.4, 4.5, 0.18)
    B.accentBlue.addOrientedBox(...pt(ds, yBase + 4.75, wid * 0.5 + 1.15), ux, uz, 5.4, 0.24, 2.25)
    B.plazaStone.addOrientedBox(...pt(ds, yBase - 0.06, wid * 0.5 + 2.2), ux, uz, 6.2, 0.14, 4.2)
  }
}

/**
 * 园区现代玻璃幕墙办公楼（3~4 层：横向铝板窗间带 + 连续幕墙玻璃 + 大堂挑檐雨棚）
 */
function addParkOfficeBuilding(B, spec) {
  const { cx, cz, dx, dz, yBase, len = 26.0, wid = 13.0, floors = 3 } = spec
  const dl = Math.hypot(dx, dz) || 1
  const ux = dx / dl, uz = dz / dl
  const wx = -uz, wz = ux
  const pt = (s, y, t) => [cx + ux * s + wx * t, y, cz + uz * s + wz * t]

  const floorH = 3.55
  const totalH = floors * floorH
  B.wallPlinth.addOrientedBox(cx, yBase - 0.15, cz, ux, uz, len + 0.4, 0.75, wid + 0.4)
  B.wallFactory.addOrientedBox(cx, yBase + 0.60, cz, ux, uz, len, totalH - 0.60, wid)
  // 每层水平玻璃幕墙带 + 深色竖向分格挺
  for (let fl = 0; fl < floors; fl++) {
    const wy = yBase + fl * floorH + 0.95
    for (const side of [-1, 1]) {
      const ft = side * (wid * 0.5 + 0.06)
      B.windowGlass.addOrientedBox(...pt(0, wy, ft), ux, uz, len - 1.2, 2.15, 0.10)
      B.accentBlue.addOrientedBox(...pt(0, yBase + (fl + 1) * floorH - 0.35, ft + side * 0.05), ux, uz, len + 0.35, 0.42, 0.22)
      const mullions = Math.floor(len / 2.6)
      for (let mi = 0; mi <= mullions; mi++) {
        const ms = -(len - 1.2) * 0.5 + (mi / mullions) * (len - 1.2)
        B.trimDark.addOrientedBox(...pt(ms, wy, ft + side * 0.04), ux, uz, 0.09, 2.18, 0.12)
      }
    }
    for (const endS of [-1, 1]) {
      const es = endS * (len * 0.5 + 0.06)
      B.windowGlass.addOrientedBox(...pt(es, wy, 0), ux, uz, 0.10, 2.15, wid - 1.4)
    }
  }
  // 大堂主入口悬挑雨棚 + 台阶 + 屋顶女儿墙
  B.accentBlue.addOrientedBox(...pt(0, yBase + 3.45, wid * 0.5 + 1.55), ux, uz, 6.8, 0.28, 3.0)
  B.plazaStone.addOrientedBox(...pt(0, yBase - 0.04, wid * 0.5 + 2.2), ux, uz, 8.2, 0.24, 4.4)
  B.wallPlinth.addOrientedBox(cx, yBase + totalH, cz, ux, uz, len + 0.3, 0.85, wid + 0.3)
}

/**
 * 江南滨水四角观景亭（青石台基 + 4 根朱红圆木柱 + 鹅颈靠背美人靠 + 重檐黛瓦攒尖顶与宝顶）
 */
function addJiangnanPavilion(B, cx, yBase, cz, dx, dz, size = 5.4) {
  const dl = Math.hypot(dx, dz) || 1
  const ux = dx / dl, uz = dz / dl
  const wx = -uz, wz = ux
  const pt = (s, y, t) => [cx + ux * s + wx * t, y, cz + uz * s + wz * t]
  const hs = size * 0.5

  // 1) 青石台基（两级踏步）
  B.plazaStone.addOrientedBox(cx, yBase - 0.10, cz, ux, uz, size + 1.4, 0.28, size + 1.4)
  B.plazaStone.addOrientedBox(cx, yBase + 0.18, cz, ux, uz, size + 0.5, 0.22, size + 0.5)
  const deckY = yBase + 0.40

  // 2) 四根红木圆柱 + 额枋横梁 + 亭内美人靠坐凳
  const colOff = hs - 0.38
  for (const su of [-1, 1]) {
    for (const sw of [-1, 1]) {
      const p0 = pt(su * colOff, deckY, sw * colOff)
      const p1 = pt(su * colOff, deckY + 3.15, sw * colOff)
      B.woodDoor.addTaperedCylinder(p0, p1, 0.15, 0.13, 8, false, true)
      B.wallPlinth.addTaperedCylinder(p0, [p0[0], deckY + 0.22, p0[2]], 0.22, 0.18, 8, false, true)
    }
  }
  for (const side of [-1, 1]) {
    B.woodDoor.addOrientedBox(...pt(0, deckY + 2.88, side * colOff), ux, uz, colOff * 2, 0.24, 0.18)
    B.woodDoor.addOrientedBox(...pt(side * colOff, deckY + 2.88, 0), ux, uz, 0.18, 0.24, colOff * 2)
  }
  // 两侧美人靠坐凳（留出前后通道）
  for (const side of [-1, 1]) {
    B.woodDeck.addOrientedBox(...pt(side * (colOff - 0.12), deckY + 0.44, 0), ux, uz, 0.52, 0.08, colOff * 1.65)
    B.woodDoor.addOrientedBox(...pt(side * (colOff + 0.08), deckY + 0.52, 0), ux, uz, 0.08, 0.58, colOff * 1.65)
  }

  // 3) 四层叠落攒尖黛瓦屋顶 + 宝顶（造型精巧典雅）
  const tiers = [
    { y: 3.12, w: size + 1.55, h: 0.42 },
    { y: 3.54, w: size * 0.88, h: 0.58 },
    { y: 4.12, w: size * 0.56, h: 0.62 },
    { y: 4.74, w: size * 0.26, h: 0.52 },
  ]
  for (const t of tiers) {
    B.roofTile.addOrientedBox(cx, deckY + t.y, cz, ux, uz, t.w, t.h, t.w)
  }
  B.roofTile.addTaperedCylinder([cx, deckY + 5.24, cz], [cx, deckY + 5.88, cz], 0.24, 0.04, 8, false, true)
}

/**
 * 嘉善塘 VII 级航道内河货运驳船（贴合水面 +1.76m，含船体、货舱围板、船尾驾驶室与玻璃窗）
 */
function addRiverBarge(B, cx, waterY, cz, dx, dz, len = 26.0, wid = 5.4) {
  const dl = Math.hypot(dx, dz) || 1
  const ux = dx / dl, uz = dz / dl
  const wx = -uz, wz = ux
  const pt = (s, y, t) => [cx + ux * s + wx * t, y, cz + uz * s + wz * t]

  // 1) 主船体（吃水下潜 0.9m 至水面以上 1.15m）+ 船首斜收
  B.bargeHull.addOrientedBox(cx, waterY - 0.90, cz, ux, uz, len * 0.78, 2.05, wid)
  B.bargeHull.addOrientedBox(...pt(len * 0.44, waterY - 0.70, 0), ux, uz, len * 0.14, 1.95, wid * 0.76)
  B.bargeHull.addOrientedBox(...pt(-len * 0.44, waterY - 0.75, 0), ux, uz, len * 0.14, 1.85, wid * 0.86)
  // 船舷白色防撞腰带
  B.wallWhite.addOrientedBox(cx, waterY + 0.95, cz, ux, uz, len * 0.80, 0.18, wid + 0.10)

  // 2) 中部货舱围板与拱形防雨舱盖
  B.accentBlue.addOrientedBox(...pt(len * 0.06, waterY + 1.15, 0), ux, uz, len * 0.54, 0.95, wid * 0.80)
  B.roofMetal.addOrientedBox(...pt(len * 0.06, waterY + 2.10, 0), ux, uz, len * 0.52, 0.36, wid * 0.72)

  // 3) 船尾二层驾驶舱（白墙 + 驾驶室前视反光玻璃 + 红色救生圈/顶棚）
  const cabS = -len * 0.33
  B.wallWhite.addOrientedBox(...pt(cabS, waterY + 1.15, 0), ux, uz, 4.4, 2.25, wid * 0.76)
  B.windowGlass.addOrientedBox(...pt(cabS + 2.22, waterY + 2.15, 0), ux, uz, 0.10, 0.95, wid * 0.62)
  B.windowGlass.addOrientedBox(...pt(cabS + 0.4, waterY + 2.15, wid * 0.39), ux, uz, 2.4, 0.85, 0.10)
  B.windowGlass.addOrientedBox(...pt(cabS + 0.4, waterY + 2.15, -wid * 0.39), ux, uz, 2.4, 0.85, 0.10)
  B.accentBlue.addOrientedBox(...pt(cabS, waterY + 3.40, 0), ux, uz, 4.8, 0.18, wid * 0.82)
  // 桅杆
  B.lampPole.addTaperedCylinder(pt(cabS + 1.2, waterY + 3.55, 0), pt(cabS + 1.2, waterY + 5.65, 0), 0.05, 0.03, 5, false, true)
}

/**
 * 沿任意折线修建带人行道、花岗岩侧石、绿化带与路灯的市政道路段
 */
function addRoadWithSidewalks(B, guard, points, spec) {
  const {
    yBase = 2.4,
    roadW = 7.5,
    sidewalkW = 2.4,
    curbW = 0.22,
    hasYellowCenter = true,
    hasLamps = true,
    hasTrees = true,
    lampSide = 1, // 1 | -1 | 0 (both)
    treeSides = [-1, 1],
    rng,
    treeCounter,
  } = spec

  const yRoad = yBase + 0.14
  const yWalk = yRoad + 0.14
  const halfR = roadW * 0.5

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1]
    const dx = b[0] - a[0], dz = b[1] - a[1]
    const len = Math.hypot(dx, dz)
    if (len < 1.0) continue
    const ux = dx / len, uz = dz / len
    const wx = -uz, wz = ux
    const cx = (a[0] + b[0]) * 0.5, cz = (a[1] + b[1]) * 0.5

    // 注册道路+双侧人行道保护包络，确保后续房屋与补植乔木绝不侵入车行道与人行道
    guard.registerFootprint(cx, cz, ux, uz, len + 0.4, roadW + (curbW + sidewalkW) * 2, '市政辅道与人行道', 'road')

    // 沥青车行道
    B.asphalt.addOrientedBox(cx, yBase - 0.08, cz, ux, uz, len + 0.4, 0.22, roadW)
    // 中央黄色虚线 & 两侧白色边线
    if (hasYellowCenter) {
      for (let s = -len * 0.5 + 3; s <= len * 0.5 - 3; s += 8.0) {
        B.markingYellow.addOrientedBox(cx + ux * s, yRoad + 0.006, cz + uz * s, ux, uz, 3.6, 0.012, 0.14)
      }
    }
    for (const sgn of [-1, 1]) {
      const eo = sgn * (halfR - 0.22)
      B.markingWhite.addOrientedBox(cx + wx * eo, yRoad + 0.006, cz + wz * eo, ux, uz, len, 0.012, 0.14)
      // 花岗岩侧石 + 人行道铺装 + 黄色盲道
      const co = sgn * (halfR + curbW * 0.5)
      B.curb.addOrientedBox(cx + wx * co, yBase - 0.06, cz + wz * co, ux, uz, len + 0.3, yWalk - yBase + 0.06, curbW)
      const wo = sgn * (halfR + curbW + sidewalkW * 0.5)
      B.sidewalk.addOrientedBox(cx + wx * wo, yBase - 0.06, cz + wz * wo, ux, uz, len + 0.3, yWalk - yBase + 0.06, sidewalkW)
      const to = sgn * (halfR + curbW + sidewalkW * 0.48)
      B.tactile.addOrientedBox(cx + wx * to, yWalk + 0.004, cz + wz * to, ux, uz, len, 0.012, 0.36)
    }

    // 沿道路间距布置路灯与行道树（每点均走 SpatialGuard 严格避让）
    if (hasLamps) {
      const lSides = lampSide === 0 ? [-1, 1] : [lampSide]
      for (let s = -len * 0.5 + 10; s <= len * 0.5 - 8; s += 26.0) {
        for (const sgn of lSides) {
          const lo = sgn * (halfR + curbW + 0.45)
          const lx = cx + ux * s + wx * lo
          const lz = cz + uz * s + wz * lo
          if (guard.hitsRailway(lx, lz, 1.2, 2.0) || guard.hitsRiver(lx, lz, 1.2, 1.5)) continue
          if (guard.minPierClearance(lx, lz, 0.8) < 1.8) continue
          const br = guard.queryBridgeCorridor(lx, lz)
          const hPole = br.dist < br.halfW + 3.0 ? Math.min(6.4, br.deckBotY - yWalk - 4.0) : 7.6
          if (hPole >= 4.8) {
            addStreetlight(B, lx, yWalk, lz, -wx * sgn, -wz * sgn, false, hPole)
          }
        }
      }
    }

    if (hasTrees && rng) {
      for (let s = -len * 0.5 + 7; s <= len * 0.5 - 7; s += 13.5) {
        for (const sgn of treeSides) {
          const toff = sgn * (halfR + curbW + sidewalkW + 1.45)
          const tx = cx + ux * s + wx * toff
          const tz = cz + uz * s + wz * toff
          if (guard.canPlaceTree(tx, tz, 2.4, 8.2, false)) {
            const sc = 0.82 + rng() * 0.28
            const sp = rng() < 0.18 ? 'ginkgo' : 'camphor'
            addDetailedTree(B, tx, yBase, tz, sp, sc, rng, ++treeCounter.n)
            guard.registerTree(tx, tz, 2.6 * sc)
            // 树池花岗岩石框
            B.curb.addOrientedBox(tx, yBase, tz, ux, uz, 1.55, 0.16, 1.55)
          }
        }
      }
    }
  }
}

// ============================================================================
// 5. 全线五大分区场景总装入口
// ============================================================================

export function buildHumanEnvironment(site) {
  const rng = createRng(20260918)
  const B = createEnvBuckets()
  const guard = new SpatialGuard(site)
  const groundY = site.groundY ?? 2.4
  const treeCounter = { n: 0 }
  let buildingCount = 0
  let streetlightCount = 0
  let bargeCount = 0

  const placeTreeSafe = (x, z, species, scale, allowNearRoad = false) => {
    const estH = species === 'metasequoia' ? 11.5 * scale : 8.2 * scale
    const estR = species === 'metasequoia' ? 2.1 * scale : 2.9 * scale
    if (!guard.canPlaceTree(x, z, estR, estH, allowNearRoad)) {
      guard.rejectedCount++
      return false
    }
    addDetailedTree(B, x, groundY, z, species, scale, rng, ++treeCounter.n)
    guard.registerTree(x, z, estR)
    return true
  }

  // --------------------------------------------------------------------------
  // 分区 1：晋阳西路完整市政断面升级（路基收口 + 非机动车道 + 绿化隔离带 +
  //         花岗岩人行道 + 盲道 + 斑马线 + 双排路灯 + 信号灯 + 公交候车亭 + 行道树）
  // --------------------------------------------------------------------------
  const jy = site.jinyangRoad
  if (jy) {
    const { cx, cz, dx, dz, nx, nz, halfLen, halfRoadW } = jy
    const roadLen = halfLen * 2
    const yRoad = 3.50
    const yWalk = 3.65

    // 1.1 路基下延收口至沙盘地面 groundY=+2.40m（彻底消除原路面底 +3.10m 悬空缝隙）
    B.wallPlinth.addOrientedBox(cx, groundY - 0.10, cz, dx, dz, roadLen + 2.0, 0.82, halfRoadW * 2 + 19.6)

    // 1.2 两侧对称完整城市主干道慢行断面（从车行道外缘 13.0m 向外展至 22.4m）
    for (const side of [-1, 1]) {
      // a) 机非隔离花岗岩路缘石 + 低矮绿化隔离带（13.0m ~ 14.8m）
      const medT = side * (halfRoadW + 0.90)
      B.curb.addOrientedBox(cx + nx * medT, groundY - 0.05, cz + nz * medT, dx, dz, roadLen, yWalk - groundY + 0.05, 1.80)
      B.lawn.addOrientedBox(cx + nx * medT, yWalk - 0.02, cz + nz * medT, dx, dz, roadLen - 2.0, 0.10, 1.36)
      // 隔离带分段修剪绿篱（在斑马线处留出过街豁口）
      for (const [s0, s1] of [[-78, -46], [-36, -14], [14, 36], [46, 78]]) {
        const sc = (s0 + s1) * 0.5
        const sl = s1 - s0
        B.hedge.addOrientedBox(cx + dx * sc + nx * medT, yWalk + 0.06, cz + dz * sc + nz * medT, dx, dz, sl, 0.56, 0.96)
      }

      // b) 红褐透水彩铺非机动车道（14.8m ~ 17.6m，宽 2.8m）
      const bikeT = side * (halfRoadW + 3.20)
      B.bikeLane.addOrientedBox(cx + nx * bikeT, groundY - 0.05, cz + nz * bikeT, dx, dz, roadLen, yRoad - groundY + 0.09, 2.80)
      // 非机动车道外缘侧石（17.6m ~ 17.85m）
      const curb2T = side * (halfRoadW + 4.72)
      B.curb.addOrientedBox(cx + nx * curb2T, groundY - 0.05, cz + nz * curb2T, dx, dz, roadLen, yWalk - groundY + 0.08, 0.26)

      // c) 花岗岩透水砖人行道（17.85m ~ 21.85m，宽 4.0m）+ 黄色盲道带
      const walkT = side * (halfRoadW + 6.85)
      B.sidewalk.addOrientedBox(cx + nx * walkT, groundY - 0.05, cz + nz * walkT, dx, dz, roadLen, yWalk - groundY + 0.06, 4.00)
      const tacT = side * (halfRoadW + 6.65)
      B.tactile.addOrientedBox(cx + nx * tacT, yWalk + 0.008, cz + nz * tacT, dx, dz, roadLen - 4.0, 0.012, 0.44)

      // d) 人行道外侧收坡草坪带（从 +3.65m 过渡至沙盘地面 +2.40m）
      const slopeT = side * (halfRoadW + 9.65)
      B.lawn.addOrientedBox(cx + nx * slopeT, groundY - 0.04, cz + nz * slopeT, dx, dz, roadLen + 2.0, 0.22, 2.80)

      // e) 晋阳西路市政双侧路灯（避开桥梁正下方投影区，桥下改用低矮补光灯）
      for (let s = -70; s <= 70; s += 24.0) {
        const lx = cx + dx * s + nx * medT
        const lz = cz + dz * s + nz * medT
        if (guard.minPierClearance(lx, lz, 1.0) < 2.2) continue
        const br = guard.queryBridgeCorridor(lx, lz)
        const hPole = br.dist < br.halfW + 3.5 ? 6.6 : 9.2
        addStreetlight(B, lx, yWalk, lz, -nx * side, -nz * side, true, hPole)
        streetlightCount++
      }

      // f) 人行道树池与香樟/银杏行道树（每 14m 一株，严格避开桥梁净空与桥墩）
      const treeT = side * (halfRoadW + 5.65)
      for (let s = -72; s <= 72; s += 14.0) {
        if (Math.abs(s - 41) < 6 || Math.abs(s + 41) < 6) continue // 避开斑马线与候车亭
        const tx = cx + dx * s + nx * treeT
        const tz = cz + dz * s + nz * treeT
        const br = guard.queryBridgeCorridor(tx, tz)
        if (br.dist < br.halfW + 4.5) continue
        if (guard.minPierClearance(tx, tz, 2.5) < 2.5) continue
        B.curb.addOrientedBox(tx, yWalk + 0.01, tz, dx, dz, 1.65, 0.14, 1.65)
        const sp = Math.abs(s) > 52 ? 'ginkgo' : 'camphor'
        const sc = 0.88 + rng() * 0.24
        addDetailedTree(B, tx, yWalk, tz, sp, sc, rng, ++treeCounter.n)
        guard.registerTree(tx, tz, 2.6 * sc)
      }
    }

    // 1.3 两处人行横道斑马线 + 停车停止线 + 交通信号灯杆 + 公交候车亭
    for (const sCross of [-41.0, 41.0]) {
      // 斑马线（13 条白色实条横跨 26m 车行道）
      for (let t = -10.8; t <= 10.81; t += 1.80) {
        B.markingWhite.addOrientedBox(cx + dx * sCross + nx * t, yRoad + 0.008, cz + dz * sCross + nz * t, dx, dz, 4.4, 0.012, 0.72)
      }
      // 双向停止线
      for (const sOff of [-3.6, 3.6]) {
        B.markingWhite.addOrientedBox(cx + dx * (sCross + sOff) + nx * (sOff > 0 ? 5.8 : -5.8), yRoad + 0.008, cz + dz * (sCross + sOff) + nz * (sOff > 0 ? 5.8 : -5.8), dx, dz, 0.42, 0.012, 11.2)
      }
      // 悬臂交通信号杆
      const sigSide = sCross > 0 ? 1 : -1
      const st = sigSide * (halfRoadW + 0.90)
      addTrafficSignalPole(B, cx + dx * (sCross - sigSide * 4.5) + nx * st, yWalk, cz + dz * (sCross - sigSide * 4.5) + nz * st, -nx * sigSide, -nz * sigSide)
    }
    // 两侧现代公交候车亭（避开桥梁主跨，位于斑马线外侧）
    addBusShelter(B, cx + dx * 52 + nx * (halfRoadW + 6.9), yWalk, cz + dz * 52 + nz * (halfRoadW + 6.9), dx, dz)
    addBusShelter(B, cx - dx * 52 - nx * (halfRoadW + 6.9), yWalk, cz - dz * 52 - nz * (halfRoadW + 6.9), -dx, -dz)
  }

  // --------------------------------------------------------------------------
  // 分区 2：嘉善塘 VII 级航道滨水人文景观带（两岸亲水步道、金属栏杆、
  //         垂柳与水杉、江南四角观景亭、亲水木栈道码头与内河货运驳船）
  // --------------------------------------------------------------------------
  const rv = site.river
  if (rv) {
    const { cx, cz, dx, dz, halfLen, halfWid } = rv
    // 注意：rv.dx ≈ -0.0325, rv.dz ≈ 0.9995，因此 w = (-dz, dx) ≈ (-0.9995, -0.0325)
    // +w 指向西岸 (-X)，-w 指向东岸 (+X)
    const wx = -dz, wz = dx
    const yProm = groundY + 0.08
    const promW = 4.2

    for (const side of [-1, 1]) {
      // 紧贴原护岸压顶外缘铺设 4.2m 宽滨水亲水青石步道 + 绿化草坪过渡带
      const pOff = side * (halfWid + 2.45 + promW * 0.5)
      B.plazaStone.addOrientedBox(cx + wx * pOff, groundY - 0.06, cz + wz * pOff, dx, dz, halfLen * 2 + 4.0, 0.16, promW)
      // 外侧滨水绿化草坪带（宽 8.5m）
      const gOff = side * (halfWid + 2.45 + promW + 4.25)
      B.lawn.addOrientedBox(cx + wx * gOff, groundY - 0.06, cz + wz * gOff, dx, dz, halfLen * 2 + 2.0, 0.11, 8.5)

      // 连续滨水安全栏杆（沿河岸压顶外侧，在木栈道码头入口处留出 6m 豁口）
      const rOff = side * (halfWid + 0.95)
      const railSegs = side === -1 ? [[-halfLen + 2, -26], [-18, halfLen - 2]] : [[-halfLen + 2, halfLen - 2]]
      for (const [s0, s1] of railSegs) {
        addRailingLine(
          B,
          cx + dx * s0 + wx * rOff, cz + dz * s0 + wz * rOff,
          cx + dx * s1 + wx * rOff, cz + dz * s1 + wz * rOff,
          groundY + 0.10, 1.06, 2.8, true
        )
      }

      // 沿两岸布置滨水垂柳 + 水杉 + 庭院草坪灯 + 休憩长凳
      const treeOff = side * (halfWid + 2.45 + promW + 2.2)
      const lampOff = side * (halfWid + 2.45 + promW - 0.35)
      for (let s = -halfLen + 10; s <= halfLen - 10; s += 13.0) {
        const lx = cx + dx * s + wx * lampOff
        const lz = cz + dz * s + wz * lampOff
        if (guard.minPierClearance(lx, lz, 1.0) > 2.2) {
          addBollardLamp(B, lx, yProm, lz)
          if (Math.abs(s % 26) < 6 && Math.abs(s) > 24) {
            addParkBench(B, lx + wx * (side * 0.75), yProm, lz + wz * (side * 0.75), dx, dz)
          }
        }
        const tx = cx + dx * s + wx * treeOff
        const tz = cz + dz * s + wz * treeOff
        const sp = Math.abs(Math.round(s / 13)) % 3 === 0 ? 'metasequoia' : 'willow'
        placeTreeSafe(tx, tz, sp, 0.92 + rng() * 0.25, false)
      }
    }

    // 西岸 (+w) 前景滨水观景广场 + 江南四角仿古观景亭（位于桥北 Z≈+114，完全不挡桥墩）
    const pavS = 56.0
    const pavOff = halfWid + 11.8
    const pavX = cx + dx * pavS + wx * pavOff
    const pavZ = cz + dz * pavS + wz * pavOff
    if (guard.canPlaceBuilding(pavX, pavZ, dx, dz, 9.5, 9.5, 1.5)) {
      B.plazaStone.addOrientedBox(pavX, groundY - 0.05, pavZ, dx, dz, 11.5, 0.15, 10.5)
      addJiangnanPavilion(B, pavX, yProm, pavZ, dx, dz, 5.6)
      guard.registerFootprint(pavX, pavZ, dx, dz, 10.0, 10.0, '江南观景亭')
      addParkBench(B, pavX + dx * 4.4, yProm, pavZ + dz * 4.4, wx, wz)
      addParkBench(B, pavX - dx * 4.4, yProm, pavZ - dz * 4.4, wx, wz)
      buildingCount++
    }

    // 东岸 (-w) 亲水防腐木栈道与小码头（深入水面侧，避开主桥与桥墩）
    const dockS = -78.0 // 位于桥南 Z≈-22 处
    const dockOff = -(halfWid - 2.2)
    const dockX = cx + dx * dockS + wx * dockOff
    const dockZ = cz + dz * dockS + wz * dockOff
    B.woodDeck.addOrientedBox(dockX, 2.15, dockZ, dx, dz, 12.0, 0.24, 5.2)
    // 码头木桩与系船柱
    for (const ds of [-5.2, -1.8, 1.8, 5.2]) {
      for (const dt of [-2.1, 2.1]) {
        const px = dockX + dx * ds + wx * dt
        const pz = dockZ + dz * ds + wz * dt
        B.bark.addTaperedCylinder([px, -1.2, pz], [px, 2.20, pz], 0.16, 0.15, 6, false, true)
      }
      const bx = dockX + dx * ds + wx * 2.25
      const bz = dockZ + dz * ds + wz * 2.25
      B.lampPole.addTaperedCylinder([bx, 2.38, bz], [bx, 2.86, bz], 0.11, 0.11, 6, false, true)
    }

    // 嘉善塘航道两艘内河货运驳船（错开南北航道，避开桥梁涉铁4#/5#墩）
    addRiverBarge(B, cx + dx * 62 + wx * 9.5, 1.76, cz + dz * 62 + wz * 9.5, dx, dz, 27.0, 5.6)
    addRiverBarge(B, cx - dx * 66 - wx * 10.5, 1.76, cz - dz * 66 - wz * 10.5, -dx, -dz, 24.0, 5.2)
    bargeCount += 2
  }

  // --------------------------------------------------------------------------
  // 分区 3：桥下与沿线市政辅道、社区村道及人行道网络
  // --------------------------------------------------------------------------
  // 3.1 兴善路南侧地面辅道（连接晋阳西路以东至嘉善塘西岸，Z ≈ -6 ~ +6，避开所有桥墩）
  addRoadWithSidewalks(B, guard, [
    [-294, -4],
    [-210, 4],
    [-112, 8],
  ], { yBase: groundY, roadW: 7.4, sidewalkW: 2.3, hasYellowCenter: true, hasLamps: true, hasTrees: true, lampSide: 1, treeSides: [-1, 1], rng, treeCounter })

  // 3.2 西南社区内部支路（X -280 ~ -118, Z = -46）
  addRoadWithSidewalks(B, guard, [
    [-286, -46],
    [-116, -46],
  ], { yBase: groundY, roadW: 6.2, sidewalkW: 2.0, hasYellowCenter: false, hasLamps: true, hasTrees: true, lampSide: -1, treeSides: [-1, 1], rng, treeCounter })

  // 3.3 桥北江南民居村道（晋阳西路以东至嘉善塘西岸，Z = +108）
  addRoadWithSidewalks(B, guard, [
    [-286, 108],
    [-112, 108],
  ], { yBase: groundY, roadW: 6.0, sidewalkW: 2.0, hasYellowCenter: false, hasLamps: true, hasTrees: true, lampSide: 1, treeSides: [-1, 1], rng, treeCounter })

  // 3.4 嘉善塘东岸至铁路西侧社区连接路（X -10 ~ +88，分南北两线）
  addRoadWithSidewalks(B, guard, [
    [-10, -24],
    [88, -24],
  ], { yBase: groundY, roadW: 6.2, sidewalkW: 2.0, hasYellowCenter: false, hasLamps: true, hasTrees: true, lampSide: 1, treeSides: [-1, 1], rng, treeCounter })

  addRoadWithSidewalks(B, guard, [
    [-10, 104],
    [82, 104],
  ], { yBase: groundY, roadW: 5.8, sidewalkW: 2.0, hasYellowCenter: false, hasLamps: true, hasTrees: true, lampSide: -1, treeSides: [-1, 1], rng, treeCounter })

  // 3.5 东段现代产业园主干辅道（铁路东侧至 涉铁19# 墩外侧，分南/北两条园区路）
  addRoadWithSidewalks(B, guard, [
    [214, -34],
    [408, -34],
  ], { yBase: groundY, roadW: 8.2, sidewalkW: 2.4, hasYellowCenter: true, hasLamps: true, hasTrees: true, lampSide: 1, treeSides: [-1, 1], rng, treeCounter })

  addRoadWithSidewalks(B, guard, [
    [216, 76],
    [388, 76],
  ], { yBase: groundY, roadW: 7.6, sidewalkW: 2.4, hasYellowCenter: true, hasLamps: true, hasTrees: true, lampSide: -1, treeSides: [-1, 1], rng, treeCounter })

  // --------------------------------------------------------------------------
  // 分区 4：沿线建筑群落（精准分区布局 + 全自动 SpatialGuard 防冲突落位）
  // --------------------------------------------------------------------------
  const tryPlaceModern = (spec) => {
    const dir = [spec.dx ?? 1, spec.dz ?? 0]
    if (!guard.canPlaceBuilding(spec.cx, spec.cz, dir[0], dir[1], spec.len + 2.0, spec.wid + 2.0, 2.2)) {
      guard.rejectedCount++
      return false
    }
    // 宅周基础绿地/硬化地坪
    B.plazaStone.addOrientedBox(spec.cx, groundY - 0.05, spec.cz, dir[0], dir[1], spec.len + 4.4, 0.12, spec.wid + 4.4)
    addModernResidentialBuilding(B, { ...spec, dx: dir[0], dz: dir[1], yBase: groundY + 0.06 })
    guard.registerFootprint(spec.cx, spec.cz, dir[0], dir[1], spec.len + 4.5, spec.wid + 4.5, '现代商住楼')
    buildingCount++
    return true
  }

  const tryPlaceJiangnan = (spec) => {
    const dir = [spec.dx ?? 1, spec.dz ?? 0]
    const totalW = spec.wid + (spec.hasCourtyard ? 6.0 : 1.5)
    const totalL = spec.len + (spec.hasWing ? 6.0 : 2.5)
    if (!guard.canPlaceBuilding(spec.cx, spec.cz, dir[0], dir[1], totalL, totalW, 1.8)) {
      guard.rejectedCount++
      return false
    }
    addJiangnanHouse(B, { ...spec, dx: dir[0], dz: dir[1], yBase: groundY + 0.04 })
    guard.registerFootprint(spec.cx, spec.cz, dir[0], dir[1], totalL + 1.5, totalW + 2.0, '江南民居')
    buildingCount++
    return true
  }

  const tryPlaceWorkshop = (spec) => {
    const dir = [spec.dx ?? 1, spec.dz ?? 0]
    if (!guard.canPlaceBuilding(spec.cx, spec.cz, dir[0], dir[1], spec.len + 4.0, spec.wid + 5.0, 2.5)) {
      guard.rejectedCount++
      return false
    }
    B.plazaStone.addOrientedBox(spec.cx, groundY - 0.05, spec.cz, dir[0], dir[1], spec.len + 6.5, 0.12, spec.wid + 7.5)
    addIndustrialWorkshop(B, { ...spec, dx: dir[0], dz: dir[1], yBase: groundY + 0.06 })
    guard.registerFootprint(spec.cx, spec.cz, dir[0], dir[1], spec.len + 6.5, spec.wid + 7.5, '工业厂房')
    buildingCount++
    return true
  }

  const tryPlaceOffice = (spec) => {
    const dir = [spec.dx ?? 1, spec.dz ?? 0]
    if (!guard.canPlaceBuilding(spec.cx, spec.cz, dir[0], dir[1], spec.len + 4.0, spec.wid + 5.0, 2.5)) {
      guard.rejectedCount++
      return false
    }
    B.plazaStone.addOrientedBox(spec.cx, groundY - 0.05, spec.cz, dir[0], dir[1], spec.len + 6.0, 0.12, spec.wid + 7.0)
    addParkOfficeBuilding(B, { ...spec, dx: dir[0], dz: dir[1], yBase: groundY + 0.06 })
    guard.registerFootprint(spec.cx, spec.cz, dir[0], dir[1], spec.len + 6.0, spec.wid + 7.0, '园区办公楼')
    buildingCount++
    return true
  }

  // 4.1 西段：晋阳西路西侧城市门户商住楼（沿晋阳西路方向微微转角呼应）
  const jdx = jy ? jy.dx : -0.25
  const jdz = jy ? jy.dz : 0.96
  // 西南侧 2 栋现代商住综合楼（高 5~6 层，含沿街商铺）
  tryPlaceModern({ cx: -386, cz: -44, dx: jdx, dz: jdz, len: 28, wid: 12.6, floors: 5, hasRetailBase: true, pitchedRoof: false, wallStyle: 'warm' })
  tryPlaceModern({ cx: -412, cz: -34, dx: jdx, dz: jdz, len: 24, wid: 11.8, floors: 6, hasRetailBase: false, pitchedRoof: true, wallStyle: 'white' })
  // 西北侧 2 栋多层商住住宅（限高 3~4 层，不遮挡 cam-steel 视廊）
  tryPlaceModern({ cx: -382, cz: 58, dx: jdx, dz: jdz, len: 26, wid: 12.0, floors: 4, hasRetailBase: true, pitchedRoof: true, wallStyle: 'warm' })
  tryPlaceModern({ cx: -412, cz: 74, dx: jdx, dz: jdz, len: 24, wid: 11.6, floors: 4, hasRetailBase: false, pitchedRoof: true, wallStyle: 'white' })

  // 4.2 晋阳西路以东 ~ 嘉善塘西岸（南侧：兴善新村现代社区；北侧：江南水乡低层院落民居）
  // 南侧背景区（Z ≈ -24 与 -66，4~5 层社区住宅，中央围合绿地公园）
  B.lawn.addOrientedBox(-202, groundY - 0.06, -34, 1, 0, 152, 0.10, 76)
  tryPlaceModern({ cx: -260, cz: -25, dx: 1, dz: 0.08, len: 28, wid: 12.2, floors: 5, hasRetailBase: true, pitchedRoof: true, wallStyle: 'warm' })
  tryPlaceModern({ cx: -214, cz: -22, dx: 1, dz: 0.06, len: 26, wid: 12.0, floors: 5, hasRetailBase: false, pitchedRoof: true, wallStyle: 'white' })
  tryPlaceModern({ cx: -168, cz: -20, dx: 1, dz: 0.05, len: 28, wid: 12.0, floors: 4, hasRetailBase: false, pitchedRoof: true, wallStyle: 'warm' })
  tryPlaceModern({ cx: -252, cz: -66, dx: 1, dz: 0.0, len: 30, wid: 12.4, floors: 5, hasRetailBase: false, pitchedRoof: false, wallStyle: 'warm' })
  tryPlaceModern({ cx: -200, cz: -66, dx: 1, dz: 0.0, len: 30, wid: 12.4, floors: 6, hasRetailBase: false, pitchedRoof: true, wallStyle: 'white' })
  tryPlaceModern({ cx: -146, cz: -66, dx: 1, dz: 0.0, len: 26, wid: 12.0, floors: 4, hasRetailBase: false, pitchedRoof: true, wallStyle: 'warm' })

  // 北侧前景区（Z ≈ +88 与 +134，2~3 层江南白墙黛瓦院落，高度 7~10m，完美衬托 18m 高架主桥）
  B.lawn.addOrientedBox(-204, groundY - 0.06, 114, 1, 0, 156, 0.10, 74)
  const northVillageWest = [
    { cx: -264, cz: 88, len: 13.0, wid: 8.6, floors: 2, hasHorseHead: true, hasCourtyard: true, hasWing: false },
    { cx: -236, cz: 90, len: 12.2, wid: 8.2, floors: 3, hasHorseHead: false, hasCourtyard: true, hasWing: true },
    { cx: -204, cz: 91, len: 13.4, wid: 8.6, floors: 2, hasHorseHead: true, hasCourtyard: true, hasWing: false },
    { cx: -172, cz: 92, len: 12.6, wid: 8.4, floors: 2, hasHorseHead: false, hasCourtyard: true, hasWing: true },
    { cx: -140, cz: 92, len: 12.0, wid: 8.2, floors: 2, hasHorseHead: true, hasCourtyard: true, hasWing: false },
    // 第二排（村道北侧，面向南 -Z）
    { cx: -260, cz: 132, dx: -1, dz: 0, len: 13.6, wid: 8.8, floors: 3, hasHorseHead: false, hasCourtyard: true, hasWing: false, roofKind: 'terracotta' },
    { cx: -226, cz: 134, dx: -1, dz: 0, len: 12.8, wid: 8.6, floors: 2, hasHorseHead: true, hasCourtyard: true, hasWing: true },
    { cx: -190, cz: 134, dx: -1, dz: 0, len: 13.2, wid: 8.6, floors: 3, hasHorseHead: false, hasCourtyard: true, hasWing: false },
    { cx: -154, cz: 134, dx: -1, dz: 0, len: 12.4, wid: 8.4, floors: 2, hasHorseHead: true, hasCourtyard: true, hasWing: false },
  ]
  for (const h of northVillageWest) tryPlaceJiangnan(h)

  // 4.3 嘉善塘东岸 ~ 三条铁路西侧（江南水乡聚落 + 滨水生态绿园）
  B.lawn.addOrientedBox(42, groundY - 0.06, -24, 1, 0, 96, 0.10, 88)
  B.lawn.addOrientedBox(40, groundY - 0.06, 118, 1, 0, 92, 0.10, 70)
  const midVillageSouth = [
    { cx: 8, cz: 4, len: 12.4, wid: 8.4, floors: 2, hasHorseHead: true, hasCourtyard: true, hasWing: false },
    { cx: 36, cz: 4, len: 13.0, wid: 8.4, floors: 3, hasHorseHead: false, hasCourtyard: true, hasWing: true },
    { cx: 66, cz: 2, len: 12.2, wid: 8.2, floors: 2, hasHorseHead: true, hasCourtyard: true, hasWing: false },
    { cx: 10, cz: -46, dx: -1, dz: 0, len: 13.4, wid: 8.6, floors: 2, hasHorseHead: true, hasCourtyard: true, hasWing: true },
    { cx: 42, cz: -48, dx: -1, dz: 0, len: 12.8, wid: 8.4, floors: 3, hasHorseHead: false, hasCourtyard: true, hasWing: false, roofKind: 'terracotta' },
    { cx: 74, cz: -48, dx: -1, dz: 0, len: 12.4, wid: 8.2, floors: 2, hasHorseHead: true, hasCourtyard: true, hasWing: false },
  ]
  for (const h of midVillageSouth) tryPlaceJiangnan(h)

  const midVillageNorth = [
    { cx: 12, cz: 126, dx: -1, dz: 0, len: 12.8, wid: 8.4, floors: 2, hasHorseHead: true, hasCourtyard: true, hasWing: false },
    { cx: 44, cz: 126, dx: -1, dz: 0, len: 13.2, wid: 8.6, floors: 2, hasHorseHead: false, hasCourtyard: true, hasWing: true },
    { cx: 74, cz: 126, dx: -1, dz: 0, len: 12.0, wid: 8.2, floors: 2, hasHorseHead: true, hasCourtyard: true, hasWing: false },
  ]
  for (const h of midVillageNorth) tryPlaceJiangnan(h)

  // 4.4 跨铁区段外侧安全防护栅栏、生态林带与铁路值班房
  if (site.railways && site.railways.length >= 3) {
    // 最西侧：枫南市域铁路（railways[0]，+normal 朝西 -X）
    const rwWest = site.railways[0]
    const fenceWOff = rwWest.halfFullOuterW + 1.8
    for (const [s0, s1] of [[-86, -24], [24, 86]]) {
      addRailingLine(
        B,
        rwWest.cx + rwWest.dx * s0 + rwWest.nx * fenceWOff,
        rwWest.cz + rwWest.dz * s0 + rwWest.nz * fenceWOff,
        rwWest.cx + rwWest.dx * s1 + rwWest.nx * fenceWOff,
        rwWest.cz + rwWest.dz * s1 + rwWest.nz * fenceWOff,
        groundY, 1.95, 3.2, false
      )
    }
    // 西侧防护林带（水杉+香樟双排）
    for (let s = -82; s <= 82; s += 9.5) {
      for (const extra of [4.8, 10.5]) {
        const tx = rwWest.cx + rwWest.dx * s + rwWest.nx * (rwWest.halfFullOuterW + extra)
        const tz = rwWest.cz + rwWest.dz * s + rwWest.nz * (rwWest.halfFullOuterW + extra)
        placeTreeSafe(tx, tz, extra < 7 ? 'metasequoia' : 'camphor', 0.90 + rng() * 0.25, false)
      }
    }

    // 最东侧：货运走行线（railways[2]，-normal 朝东 +X）
    const rwEast = site.railways[site.railways.length - 1]
    const fenceEOff = -(rwEast.halfFullOuterW + 1.8)
    for (const [s0, s1] of [[-86, -24], [24, 86]]) {
      addRailingLine(
        B,
        rwEast.cx + rwEast.dx * s0 + rwEast.nx * fenceEOff,
        rwEast.cz + rwEast.dz * s0 + rwEast.nz * fenceEOff,
        rwEast.cx + rwEast.dx * s1 + rwEast.nx * fenceEOff,
        rwEast.cz + rwEast.dz * s1 + rwEast.nz * fenceEOff,
        groundY, 1.95, 3.2, false
      )
    }
    // 东侧防护林带
    for (let s = -82; s <= 82; s += 9.5) {
      const tx = rwEast.cx + rwEast.dx * s - rwEast.nx * (rwEast.halfFullOuterW + 5.2)
      const tz = rwEast.cz + rwEast.dz * s - rwEast.nz * (rwEast.halfFullOuterW + 5.2)
      placeTreeSafe(tx, tz, 'metasequoia', 0.88 + rng() * 0.25, false)
    }
  }

  // 4.5 东段（X +215 ~ +410）：兴善临铁现代轻工/物流产业园
  // 注意：X 395..445, Z 55..105 保持开敞，为 cam-pier19 留出通透视廊！
  B.lawn.addOrientedBox(314, groundY - 0.06, -54, 1, 0, 185, 0.10, 48)
  B.lawn.addOrientedBox(300, groundY - 0.06, 114, 1, 0, 165, 0.10, 62)

  // 铁路信号/配电值班房（单层精巧砖混）
  tryPlaceJiangnan({ cx: 222, cz: -14, dx: 0, dz: 1, len: 10.0, wid: 6.4, floors: 1, hasHorseHead: false, hasCourtyard: false, hasWing: false })

  // 北侧现代产业园（大型轻钢厂房 + 园区玻璃幕墙办公楼 + 停车场标线）
  tryPlaceWorkshop({ cx: 254, cz: 108, dx: 1, dz: 0, len: 48, wid: 22, eaveH: 8.2 })
  tryPlaceWorkshop({ cx: 318, cz: 108, dx: 1, dz: 0, len: 44, wid: 22, eaveH: 8.2 })
  tryPlaceOffice({ cx: 368, cz: 102, dx: 0, dz: 1, len: 26, wid: 13.5, floors: 3 })
  // 园区停车位白色标线（办公楼与厂房前坪）
  for (let px = 236; px <= 344; px += 4.2) {
    if (Math.abs(px - 286) < 10) continue
    B.markingWhite.addOrientedBox(px, groundY + 0.08, 86.5, 0, 1, 5.0, 0.012, 0.12)
  }

  // 南侧物流仓储厂房群
  tryPlaceWorkshop({ cx: 256, cz: -60, dx: 1, dz: 0, len: 46, wid: 22, eaveH: 8.4 })
  tryPlaceWorkshop({ cx: 318, cz: -60, dx: 1, dz: 0, len: 44, wid: 22, eaveH: 8.4 })
  tryPlaceOffice({ cx: 374, cz: -58, dx: 1, dz: 0, len: 24, wid: 13.0, floors: 4 })

  // --------------------------------------------------------------------------
  // 分区 5：桥下绿化生态廊道与全区点景乔灌木补植（让全桥宛若穿行于江南绿廊之中）
  // --------------------------------------------------------------------------
  // 5.1 桥梁投影下方与两侧生态绿地草坪、低矮灌木绿篱（严格避开桥墩、铁路与河道）
  for (let x = -280; x <= 360; x += 24) {
    // 跳过嘉善塘与三条铁路区间
    if (x > -108 && x < -14) continue
    if (x > 92 && x < 214) continue
    const br = guard.queryBridgeCorridor(x, 38)
    // 找该 X 对应的桥梁中心 Z
    let bz = 38
    for (let pi = 0; pi < site.piers.length - 1; pi++) {
      const a = site.piers[pi], b = site.piers[pi + 1]
      if ((x >= a.x && x <= b.x) || (x >= b.x && x <= a.x)) {
        const t = (x - a.x) / (b.x - a.x || 1)
        bz = a.z + (b.z - a.z) * t
        break
      }
    }
    if (!guard.hitsRiver(x, bz, 8, 2) && !guard.hitsRailway(x, bz, 8, 2) && !guard.hitsJinyangRoad(x, bz, 8, 20)) {
      B.lawn.addOrientedBox(x, groundY - 0.06, bz, 1, 0, 22.0, 0.09, Math.max(18, br.halfW * 1.4))
      // 桥下低矮修剪灌木球/绿篱
      for (const dzOff of [-6.5, 6.5]) {
        const hx = x + (rng() - 0.5) * 4
        const hz = bz + dzOff
        if (guard.minPierClearance(hx, hz, 2.2) > 2.2 && !guard.hitsPlacedFootprint(hx, hz, 2.0)) {
          B.hedge.addOrientedBox(hx, groundY + 0.02, hz, 1, 0, 8.5, 0.65, 1.4)
        }
      }
    }
  }

  // 5.2 全场地绿地散植与社区庭院生态林（确定性分布 + 全自动避让）
  const groveZones = [
    // 西北门户绿地
    { x0: -425, x1: -360, z0: 20, z1: 112, step: 14, species: ['camphor', 'ginkgo'] },
    // 西南绿地
    { x0: -425, x1: -362, z0: -76, z1: -12, step: 15, species: ['camphor', 'metasequoia'] },
    // 桥南社区庭院绿化
    { x0: -286, x1: -112, z0: -82, z1: 6, step: 15, species: ['camphor', 'ginkgo', 'willow'] },
    // 桥北水乡庭院绿化
    { x0: -286, x1: -112, z0: 66, z1: 158, step: 14, species: ['camphor', 'willow', 'ginkgo'] },
    // 嘉善塘东侧水乡与公园林带
    { x0: -14, x1: 88, z0: -76, z1: 156, step: 14, species: ['camphor', 'willow', 'metasequoia', 'ginkgo'] },
    // 东段产业园外围生态隔离林带
    { x0: 218, x1: 416, z0: -84, z1: -16, step: 15, species: ['camphor', 'metasequoia'] },
    { x0: 218, x1: 405, z0: 64, z1: 150, step: 15, species: ['camphor', 'ginkgo', 'metasequoia'] },
  ]
  for (const gz of groveZones) {
    for (let x = gz.x0; x <= gz.x1; x += gz.step) {
      for (let z = gz.z0; z <= gz.z1; z += gz.step) {
        const jx = x + (rng() - 0.5) * gz.step * 0.62
        const jz = z + (rng() - 0.5) * gz.step * 0.62
        // 避免在 cam-pier19 近景视廊处种过密高树
        if (jx > 388 && jz > 48 && jz < 110) continue
        const sp = gz.species[Math.floor(rng() * gz.species.length)]
        const sc = 0.78 + rng() * 0.36
        placeTreeSafe(jx, jz, sp, sc, false)
      }
    }
  }

  // 汇总统计与序列化导出
  const parts = {}
  const byPartTris = {}
  let totalTriangles = 0
  for (const [key, mc] of Object.entries(B)) {
    const tri = mc.triangleCount
    byPartTris[key] = tri
    totalTriangles += tri
    parts[key] = mc.toCenteredSerialized()
  }

  return {
    parts,
    stats: {
      totalTriangles,
      drawCalls: Object.values(parts).filter(Boolean).length,
      buildingCount,
      treeCount: treeCounter.n,
      streetlightCount,
      bargeCount,
      rejectedByGuard: guard.rejectedCount,
      byPartTris,
    },
  }
}
