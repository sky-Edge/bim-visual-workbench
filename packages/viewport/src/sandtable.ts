/**
 * 写实 / 科技粒子沙盘 + 深度标尺 + 工程概况节点全息引擎（纯 Three.js GLSL，零外部依赖）。
 *
 * 核心视觉与工程能力：
 * 1. 程序化立体沙盘底座（支持真实高程 groundY、8~12m 薄裙边 + 切口剖面线，不裁切地下桩基）
 * 2. 地下桩基全长外露 + 3D 工程深度标尺（如 +2.4m 地面 → -90m 桩底）
 * 3. 外围无缝展厅地面（写实柔和展馆光晕 / 粒子深海网格星芒，中心镂空不切穿地下桩身）
 * 4. 语义分层轮廓光边丝带 + 结构星点粒子场（THREE.Points + ShaderMaterial + detailFade）
 * 5. 粒子模式 FPS 守护（>= 45 fps）与三档自动降级策略（high / medium / low）
 * 6. 工程概况 3D 焦点高亮 + 节点专属全息投影抬升 & 体积光束（与粒子模式严格互斥）
 */

import * as THREE from 'three'

export type SandtableVisualMode = 'real' | 'particle'
export type ParticleQualityTier = 'high' | 'medium' | 'low'

export interface ConcreteLookOptions {
  enabled: boolean
  /** 十六进制色值，如 #bdbbb6 */
  tint: string
  /** 亮度倍率 0.55 ~ 1.50 */
  brightness: number
}

export interface PileDisplayOptions {
  mode: 'real' | 'short'
  /** 示意桩长上限（米） */
  maxLength: number
}

export interface SandtableCutoutSpec {
  /** 挖空区域中心 X（世界坐标，米） */
  cx: number
  /** 挖空区域中心 Z（世界坐标，米） */
  cz: number
  /** 主轴单位方向 X（如航道/河道走向） */
  dx: number
  /** 主轴单位方向 Z */
  dz: number
  /** 沿主轴半长（米） */
  halfLen: number
  /** 垂直主轴半宽（米） */
  halfWid: number
}

export interface SandtableConfig {
  /** 地面标高（米），如 1985 国家高程 +2.4m；不传默认 0 */
  groundY?: number
  /** 是否采用薄裙边（8~12m），桩身完整露到真实深度不做裁切 */
  thinSkirt?: boolean
  /** 薄裙边厚度（米，自动约束在 8~12m） */
  skirtDepth?: number
  /** 是否在桩基深入裙边下方时显示 3D 深度标尺（默认 true） */
  showDepthRuler?: boolean
  /** 沙盘顶板定向挖空区（如低于地面的航道/河道/基坑，着色器零开销精准挖空，不遮挡水体） */
  cutouts?: readonly SandtableCutoutSpec[]
}

const MAX_SANDTABLE_CUTOUTS = 4

/**
 * 计算平面点 (px, pz) 到定向矩形挖空区的有符号距离（米，纯函数便于单测）：
 * - `< 0` 位于挖空区内部（顶板与阴影承接面丢弃像素，完整露出下方水体/航道）；
 * - `>= 0` 位于外部地面。
 */
export function signedDistanceToCutout(px: number, pz: number, c: SandtableCutoutSpec): number {
  const len = Math.hypot(c.dx, c.dz) || 1
  const ux = c.dx / len
  const uz = c.dz / len
  const vx = -uz
  const vz = ux
  const rx = px - c.cx
  const rz = pz - c.cz
  const qx = Math.abs(rx * ux + rz * uz) - c.halfLen
  const qz = Math.abs(rx * vx + rz * vz) - c.halfWid
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0)
}

export interface SandtableBounds {
  cx: number
  cz: number
  minY: number
  maxY: number
  halfW: number
  halfD: number
  skirtDepth: number
  /** 地下最深构件标高（米） */
  deepestY: number
  /** 当前是否处于薄裙边外露模式 */
  thinSkirt: boolean
}

export interface TourFocusOptions {
  /** 需要高亮/聚焦的场景对象 ID 列表 */
  focusIds: readonly string[]
  /** 是否开启节点全息抬升 + 体积光束（仅绑定特写章节；开启时自动退出粒子模式） */
  hologram?: boolean
  /** 全息悬浮抬升高度（米），不传时按目标高度自适应 */
  hologramLift?: number
  /** 高亮主色（十六进制，默认青绿 #2dd4bf） */
  accentColor?: string
}

export interface QualityTierProfile {
  tier: ParticleQualityTier
  edgeRatio: number
  pointRatio: number
  maxDpr: number
  enableSecondaryGlow: boolean
  enableWaveRibbon: boolean
  lineRadiusScale: number
}

export const QUALITY_PROFILES: Record<ParticleQualityTier, QualityTierProfile> = {
  high: {
    tier: 'high',
    edgeRatio: 1.0,
    pointRatio: 1.0,
    maxDpr: 2.0,
    enableSecondaryGlow: true,
    enableWaveRibbon: true,
    lineRadiusScale: 1.0,
  },
  medium: {
    tier: 'medium',
    edgeRatio: 0.65,
    pointRatio: 0.55,
    maxDpr: 1.25,
    enableSecondaryGlow: false,
    enableWaveRibbon: true,
    lineRadiusScale: 0.9,
  },
  low: {
    tier: 'low',
    edgeRatio: 0.38,
    pointRatio: 0.25,
    maxDpr: 1.0,
    enableSecondaryGlow: false,
    enableWaveRibbon: false,
    lineRadiusScale: 0.82,
  },
}

/**
 * 粒子模式帧率守护器（纯逻辑类，可在 Node 单测直接验证）：
 * 目标下限 >= 45 fps；连续低于阈值自动降档（high -> medium -> low），帧率充裕后带冷却防抖回升。
 */
export class ParticleQualityGovernor {
  private tier: ParticleQualityTier = 'high'
  private emaFps = 60
  private lowAccumMs = 0
  private highAccumMs = 0
  private cooldownMs = 0
  readonly targetFps: number
  private readonly downgradeHoldMs: number
  private readonly upgradeHoldMs: number
  private readonly switchCooldownMs: number

  constructor(opts?: {
    targetFps?: number
    downgradeHoldMs?: number
    upgradeHoldMs?: number
    switchCooldownMs?: number
  }) {
    this.targetFps = opts?.targetFps ?? 45
    this.downgradeHoldMs = opts?.downgradeHoldMs ?? 1200
    this.upgradeHoldMs = opts?.upgradeHoldMs ?? 4000
    this.switchCooldownMs = opts?.switchCooldownMs ?? 2500
  }

  getTier(): ParticleQualityTier {
    return this.tier
  }

  getProfile(): QualityTierProfile {
    return QUALITY_PROFILES[this.tier]
  }

  getEmaFps(): number {
    return this.emaFps
  }

  reset(initialTier: ParticleQualityTier = 'high'): void {
    this.tier = initialTier
    this.emaFps = 60
    this.lowAccumMs = 0
    this.highAccumMs = 0
    this.cooldownMs = 0
  }

  /**
   * 喂入一次实测帧间隔（ms），返回档位是否发生变化。
   * 仅在粒子模式连续渲染期间调用。
   */
  sampleFrame(deltaMs: number): boolean {
    if (!Number.isFinite(deltaMs) || deltaMs <= 0) return false
    // 忽略切标签页/系统休眠导致的单帧尖峰（> 500ms）
    const clamped = Math.min(200, Math.max(4, deltaMs))
    const instFps = 1000 / clamped
    this.emaFps = this.emaFps * 0.82 + instFps * 0.18

    if (this.cooldownMs > 0) {
      this.cooldownMs = Math.max(0, this.cooldownMs - clamped)
      return false
    }

    if (this.emaFps < this.targetFps) {
      this.lowAccumMs += clamped
      this.highAccumMs = 0
      if (this.lowAccumMs >= this.downgradeHoldMs) {
        this.lowAccumMs = 0
        if (this.tier === 'high') {
          this.tier = 'medium'
          this.cooldownMs = this.switchCooldownMs
          return true
        }
        if (this.tier === 'medium') {
          this.tier = 'low'
          this.cooldownMs = this.switchCooldownMs
          return true
        }
      }
    } else if (this.emaFps >= this.targetFps + 11) {
      this.highAccumMs += clamped
      this.lowAccumMs = 0
      if (this.highAccumMs >= this.upgradeHoldMs) {
        this.highAccumMs = 0
        if (this.tier === 'low') {
          this.tier = 'medium'
          this.cooldownMs = this.switchCooldownMs
          return true
        }
        if (this.tier === 'medium') {
          this.tier = 'high'
          this.cooldownMs = this.switchCooldownMs
          return true
        }
      }
    } else {
      this.lowAccumMs = Math.max(0, this.lowAccumMs - clamped * 0.5)
      this.highAccumMs = Math.max(0, this.highAccumMs - clamped * 0.5)
    }
    return false
  }
}

export interface DepthRulerTick {
  y: number
  label: string
  major: boolean
  kind: 'ground' | 'cut' | 'datum' | 'pileToe'
}

/**
 * 计算地下桩基深度标尺刻度（纯函数，可直接单测）：
 * 从地面标高 groundY 向下至最深桩底，清晰标出地面、裙边切口底与每 10m/20m 标高。
 */
export function computeDepthRulerTicks(
  groundY: number,
  skirtBottomY: number,
  deepestY: number
): DepthRulerTick[] {
  const ticks: DepthRulerTick[] = []
  const minElev = Math.floor(deepestY / 10) * 10

  ticks.push({
    y: groundY,
    label: `${groundY >= 0 ? '+' : ''}${groundY.toFixed(1)}m 地面`,
    major: true,
    kind: 'ground',
  })
  ticks.push({
    y: skirtBottomY,
    label: `${skirtBottomY.toFixed(1)}m 切口`,
    major: true,
    kind: 'cut',
  })

  const step = Math.abs(groundY - minElev) > 65 ? 10 : 5
  const startElev = Math.floor((skirtBottomY - 1) / step) * step
  for (let y = startElev; y >= minElev; y -= step) {
    if (Math.abs(y - skirtBottomY) < 2.2 || Math.abs(y - groundY) < 2.2) continue
    const isPileToe = Math.abs(y - minElev) < 0.01
    ticks.push({
      y,
      label: isPileToe ? `${y.toFixed(0)}m 桩底` : `${y.toFixed(0)}m`,
      major: y % 20 === 0 || isPileToe,
      kind: isPileToe ? 'pileToe' : 'datum',
    })
  }
  return ticks
}

/**
 * 根据场景真实网格包围盒计算自适应沙盘尺寸。
 * - 无 config 且浅基础（地下 <= 35m）：保持与历史单测兼容（minY = 0，传统包裹裙边）。
 * - 配置 thinSkirt 或超深桩基（地下 > 35m，如 -90m 钻孔桩）：采用 8~12m 薄裙边 + 完整外露桩身。
 */
export function computeSandtableBounds(box: THREE.Box3, config?: SandtableConfig): SandtableBounds {
  const size = new THREE.Vector3()
  const center = new THREE.Vector3()
  box.getSize(size)
  box.getCenter(center)
  const spanX = Math.max(80, size.x)
  const spanZ = Math.max(80, size.z)
  const spanMax = Math.max(spanX, spanZ)
  const padX = Math.max(24, Math.min(96, spanX * 0.16))
  const padZ = Math.max(24, Math.min(96, spanZ * 0.24))
  const halfW = spanX * 0.5 + padX
  const halfD = spanZ * 0.5 + padZ

  const minY = typeof config?.groundY === 'number' && Number.isFinite(config.groundY) ? config.groundY : 0
  const undergroundDepth = Math.max(0, minY - box.min.y)
  const autoThin = undergroundDepth > 35
  const thinSkirt = config?.thinSkirt ?? autoThin

  let skirtDepth: number
  if (thinSkirt) {
    const requested = typeof config?.skirtDepth === 'number' && Number.isFinite(config.skirtDepth) ? config.skirtDepth : 10
    skirtDepth = Math.max(8, Math.min(12, requested))
  } else {
    skirtDepth = Math.max(8, Math.min(48, Math.max(spanMax * 0.08, undergroundDepth + 4)))
  }

  return {
    cx: center.x,
    cz: center.z,
    minY,
    maxY: Math.max(box.max.y, minY + 10),
    halfW,
    halfD,
    skirtDepth,
    deepestY: Math.min(box.min.y, minY - skirtDepth),
    thinSkirt,
  }
}

/**
 * 提取单个网格（已乘世界矩阵）的真实折痕边与外轮廓边，剔除共面三角内部对角线。
 * 纯函数，可在 Node 单测直接验证。
 */
export function extractCreaseSegmentsFromGeometry(
  geometry: THREE.BufferGeometry,
  worldMatrix: THREE.Matrix4,
  minEdgeLen = 0.45,
  cosCreaseThreshold = 0.86
): Array<[number, number, number, number, number, number]> {
  const posAttr = geometry.attributes.position
  if (!posAttr || posAttr.count < 3) return []

  const indexAttr = geometry.index
  const triCount = Math.floor((indexAttr ? indexAttr.count : posAttr.count) / 3)
  if (triCount <= 0) return []

  const worldPts = new Float32Array(posAttr.count * 3)
  const v = new THREE.Vector3()
  for (let i = 0; i < posAttr.count; i++) {
    v.fromBufferAttribute(posAttr, i).applyMatrix4(worldMatrix)
    worldPts[i * 3] = v.x
    worldPts[i * 3 + 1] = v.y
    worldPts[i * 3 + 2] = v.z
  }

  // 在 1/32m 网格上焊接顶点键，合并共享边
  const coordMap = new Map<string, number>()
  const welded = new Uint32Array(posAttr.count)
  let nextId = 1
  const getWeld = (idx: number): number => {
    if (welded[idx]) return welded[idx]!
    const o = idx * 3
    const key = `${Math.round(worldPts[o]! * 32)},${Math.round(worldPts[o + 1]! * 32)},${Math.round(worldPts[o + 2]! * 32)}`
    let id = coordMap.get(key)
    if (id === undefined) {
      id = nextId++
      coordMap.set(key, id)
    }
    welded[idx] = id
    return id
  }

  interface EdgeRec {
    ia: number
    ib: number
    nx: number
    ny: number
    nz: number
    count: number
    crease: boolean
  }

  const minLenSq = minEdgeLen * minEdgeLen
  const edges = new Map<string, EdgeRec>()

  const pushEdge = (ia: number, ib: number, nx: number, ny: number, nz: number): void => {
    const a = ia * 3
    const b = ib * 3
    const dx = worldPts[a]! - worldPts[b]!
    const dy = worldPts[a + 1]! - worldPts[b + 1]!
    const dz = worldPts[a + 2]! - worldPts[b + 2]!
    if (dx * dx + dy * dy + dz * dz < minLenSq) return
    const va = getWeld(ia)
    const vb = getWeld(ib)
    if (va === vb) return
    const key = va < vb ? `${va}:${vb}` : `${vb}:${va}`
    const hit = edges.get(key)
    if (hit) {
      hit.count++
      if (hit.nx * nx + hit.ny * ny + hit.nz * nz < cosCreaseThreshold) {
        hit.crease = true
      }
    } else {
      edges.set(key, { ia, ib, nx, ny, nz, count: 1, crease: false })
    }
  }

  for (let t = 0; t < triCount; t++) {
    const ia = indexAttr ? indexAttr.getX(t * 3) : t * 3
    const ib = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1
    const ic = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2
    const a = ia * 3
    const b = ib * 3
    const c = ic * 3
    const ux = worldPts[b]! - worldPts[a]!
    const uy = worldPts[b + 1]! - worldPts[a + 1]!
    const uz = worldPts[b + 2]! - worldPts[a + 2]!
    const vx = worldPts[c]! - worldPts[a]!
    const vy = worldPts[c + 1]! - worldPts[a + 1]!
    const vz = worldPts[c + 2]! - worldPts[a + 2]!
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz)
    if (len < 1e-6) continue
    nx /= len
    ny /= len
    nz /= len
    pushEdge(ia, ib, nx, ny, nz)
    pushEdge(ib, ic, nx, ny, nz)
    pushEdge(ic, ia, nx, ny, nz)
  }

  const out: Array<[number, number, number, number, number, number]> = []
  for (const e of edges.values()) {
    if (e.count === 1 || e.crease) {
      const a = e.ia * 3
      const b = e.ib * 3
      out.push([
        worldPts[a]!,
        worldPts[a + 1]!,
        worldPts[a + 2]!,
        worldPts[b]!,
        worldPts[b + 1]!,
        worldPts[b + 2]!,
      ])
    }
  }
  return out
}

/**
 * 粒子科技冷蓝调色（纯函数，移植自参考沙盘 `j33Dusk` 色彩公式）：
 * 自动识别低饱和度建筑/混凝土色并压成深海冷蓝调，保留高饱和标识色层次。
 */
export function gradeParticleColor(r: number, g: number, b: number): [number, number, number] {
  const lum = r * 0.28 + g * 0.54 + b * 0.18
  const chroma = Math.max(r, g, b) - Math.min(r, g, b)
  const t = Math.max(0, Math.min(1, (chroma - 0.05) / 0.23))
  const smooth = t * t * (3 - 2 * t)
  const arch = 1 - smooth
  const mixFactor = arch * 0.56
  const coolR = r * 0.67 * (1 - mixFactor) + lum * 0.40 * mixFactor + 0.008
  const coolG = g * 0.85 * (1 - mixFactor) + lum * 0.70 * mixFactor + 0.019
  const coolB = b * 0.85 * (1 - mixFactor) + lum * 0.91 * mixFactor + 0.036
  return [
    Math.min(1, Math.max(0, coolR)),
    Math.min(1, Math.max(0, coolG)),
    Math.min(1, Math.max(0, coolB)),
  ]
}

type SemanticBucket = 'superstructure' | 'railway' | 'substructure' | 'context' | 'pile' | 'skip'

/** 根据网格挂接的元数据将桥梁/工程构件分类，保障粒子模式主梁与铁路永不被桩基/支座挤掉预算 */
export function classifyAccentMesh(mesh: THREE.Mesh): SemanticBucket {
  const name = String(mesh.userData.objectName ?? mesh.name ?? '')
  const layer = String(mesh.userData.layerId ?? '')
  const tags = Array.isArray(mesh.userData.tags) ? (mesh.userData.tags as string[]) : []
  const joined = `${name} ${layer} ${tags.join(' ')}`

  if (/支座|bearing|轨枕|扣件|压板|护坡|边坡|标线|sleeper|fastener|clip|slope|marking/i.test(joined)) return 'skip'
  if (/铁路|钢轨|路基|道砟|接触网|rail|catenary/i.test(joined)) return 'railway'
  if (/小箱梁|钢板|主梁|桥面|护栏|中分带|防抛网|伸缩缝|boxgirder|steel|deck|girder/i.test(joined)) {
    return 'superstructure'
  }
  if (/桩基|钻孔桩|左桩|中桩|右桩|pile(?!cap)/i.test(joined) || layer === 'layer-piles') {
    return 'pile'
  }
  if (/盖梁|墩柱|承台|桥台|pier|cap|column/i.test(joined)) return 'substructure'
  if (/航道|水体|道路|晋阳西路|context|water|road/i.test(joined)) return 'context'
  return 'substructure'
}

const BUCKET_COLOR: Record<Exclude<SemanticBucket, 'skip'>, [number, number, number]> = {
  superstructure: [0.46, 0.92, 1.0],
  railway: [1.0, 0.78, 0.34],
  substructure: [0.18, 0.74, 0.96],
  context: [0.16, 0.84, 0.74],
  pile: [0.10, 0.44, 0.68],
}

const AA_LINES_GLSL = `
float ruling(float x, float spacing, float width) {
  float d = abs(fract(x / spacing + 0.5) - 0.5) * spacing;
  float aa = max(0.02, fwidth(x));
  return (1.0 - smoothstep(width * 0.5, width * 0.5 + aa, d)) * (1.0 - smoothstep(0.24, 0.62, aa / spacing));
}
float thinBand(float x, float center, float width) {
  return 1.0 - smoothstep(width * 0.5, width * 0.5 + max(0.04, fwidth(x)), abs(x - center));
}
`

const FLOOR_VERT = `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`

const FLOOR_FRAG = `
varying vec3 vWorld;
uniform vec2 uCenter;
uniform vec2 uHalf;
uniform float uTech;
uniform float uClock;
uniform float uGridStep;
uniform float uHollowInterior;
${AA_LINES_GLSL}
void main() {
  vec2 site = vWorld.xz - uCenter;
  vec2 off = abs(site) - uHalf;
  float outside = length(max(off, 0.0)) + min(max(off.x, off.y), 0.0);
  // 薄裙边外露桩基模式下，底座内部投影区完全镂空，避免地面平面切穿 -90m 地下桩身
  if (uHollowInterior > 0.5 && outside < -0.5) discard;
  float maxDim = max(uHalf.x, uHalf.y);
  float feather = exp(-max(outside, 0.0) / max(45.0, maxDim * 1.15));

  if (uTech > 0.5) {
    float local = exp(-length(site / (uHalf + vec2(maxDim * 0.95))) * 0.78);
    vec3 c = mix(vec3(0.005, 0.015, 0.042), vec3(0.020, 0.072, 0.140), local);
    float fine = max(ruling(site.x, uGridStep, uGridStep * 0.008), ruling(site.y, uGridStep, uGridStep * 0.008));
    float majorStep = uGridStep * 4.0;
    float major = max(ruling(site.x, majorStep, majorStep * 0.005), ruling(site.y, majorStep, majorStep * 0.005));
    float nodeStep = uGridStep * 2.0;
    vec2 cell = abs(fract(site / nodeStep + 0.5) - 0.5) * nodeStep;
    float fp = max(0.12, max(fwidth(site.x), fwidth(site.y)));
    float nodeR = max(0.28, uGridStep * 0.032);
    float node = 1.0 - smoothstep(nodeR, nodeR + 0.65 * fp, length(cell));
    float star = exp(-length(cell) / (nodeR * 2.8 + fp * 0.28));
    float pulse = 0.72 + 0.28 * sin(dot(floor(site / nodeStep + 0.5), vec2(0.82, 1.47)) + 0.55 * uClock);
    c += vec3(0.010, 0.145, 0.275) * (fine * 0.45 + major * 0.78) * feather;
    c += vec3(0.06, 0.54, 0.92) * (node + 0.42 * star) * pulse * feather * (1.0 - smoothstep(nodeStep * 0.14, nodeStep * 0.42, fp));
    float spill = exp(-abs(outside - 0.8) * (1.6 / max(12.0, maxDim * 0.12)));
    c += vec3(0.015, 0.26, 0.54) * spill * 0.9;
    float alpha = clamp(feather * 0.92 + spill * 0.52, 0.0, 0.94);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(c, alpha);
  } else {
    // 写实展厅柔和地面：外围淡灰青展馆托影 + 极细工程坐标网
    float shade = exp(-max(outside, 0.0) / max(12.0, maxDim * 0.18));
    float hall = exp(-max(outside, 0.0) / max(90.0, maxDim * 1.1));
    float majorStep = uGridStep * 4.0;
    float major = max(ruling(site.x, majorStep, majorStep * 0.004), ruling(site.y, majorStep, majorStep * 0.004));
    vec3 hallCol = mix(vec3(0.32, 0.38, 0.43), vec3(0.05, 0.08, 0.11), shade * 0.62);
    hallCol -= vec3(0.025, 0.03, 0.035) * major * hall;
    float alpha = clamp(shade * 0.36 + hall * 0.20, 0.0, 0.50);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(hallCol, alpha);
  }
  #include <colorspace_fragment>
}
`

const SHELL_VERT = `
attribute vec2 aFace;
attribute float aFinish;
varying vec2 vFace;
varying float vFinish;
void main() {
  vFace = aFace;
  vFinish = aFinish;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const SHELL_FRAG = `
varying vec2 vFace;
varying float vFinish;
uniform float uTech;
uniform float uClock;
uniform float uSkirt;
uniform float uThinSkirt;
${AA_LINES_GLSL}
void main() {
  float s = vFace.x;
  float h = vFace.y; // 相对底座上沿的局部 Y：顶部 > 0，底部 = -uSkirt
  float level = clamp((h + uSkirt) / max(1.0, uSkirt + 1.0), 0.0, 1.0);
  float lip = thinBand(h, -0.15, max(0.24, uSkirt * 0.04));
  float waist = thinBand(h, -uSkirt * 0.22, max(0.18, uSkirt * 0.032));
  float foot = thinBand(h, -uSkirt * 0.90, max(0.30, uSkirt * 0.06));
  float body = smoothstep(-uSkirt * 0.84, -uSkirt * 0.76, h) * (1.0 - smoothstep(-uSkirt * 0.20, -uSkirt * 0.12, h));
  float tickStep = max(4.0, uSkirt * 0.55);
  float dots = ruling(s, tickStep, tickStep * 0.02);
  float major = ruling(s, tickStep * 4.0, tickStep * 0.045);

  // 薄裙边底部切口 45° 工程剖面斜线带（位于底部最后 18% 高度）
  float cutZone = uThinSkirt * (1.0 - smoothstep(-uSkirt * 0.88, -uSkirt * 0.78, h));
  float hatch = ruling(s + h * 1.45, max(1.4, uSkirt * 0.18), max(0.18, uSkirt * 0.024));

  vec3 c;
  if (uTech > 0.5) {
    c = mix(vec3(0.008, 0.046, 0.112), vec3(0.014, 0.145, 0.248), 0.5 * level + 0.5 * clamp(vFinish, 0.0, 1.0));
    float hLine = ruling(h, max(1.6, uSkirt * 0.22), 0.1);
    c += vec3(0.016, 0.22, 0.42) * (dots * 0.72 + major * 0.65 + hLine * 0.55) * body;
    c += vec3(0.045, 0.58, 0.90) * (lip + 0.62 * waist + 0.92 * foot);
    c += vec3(0.32, 0.86, 1.0) * hatch * cutZone * 0.72;
    float packet = pow(0.5 + 0.5 * cos(s * (0.28 / max(3.0, tickStep * 0.4)) - 0.85 * uClock), 14.0);
    c += vec3(0.04, 0.36, 0.56) * packet * (foot + lip);
    if (vFinish > 1.35) c += vec3(0.04, 0.32, 0.50);
  } else {
    // 写实沙盘底座：精致线性空间地质层理 + 阳极氧化石墨金属收口 + 切口剖面线
    float seam = sin(h * 1.35 + sin(s * 0.06) * 0.52 + sin(s * 0.018 + h * 0.1) * 0.68);
    float veins = exp(-4.0 * abs(seam));
    float broad = 0.5 + 0.5 * sin(h * 0.34 + 0.45 * sin(s * 0.024));
    c = mix(vec3(0.11, 0.085, 0.062), vec3(0.24, 0.195, 0.135), 0.35 + 0.42 * broad + 0.16 * clamp(vFinish, 0.0, 1.0));
    c *= 1.0 - 0.18 * veins;
    if (h < -uSkirt * 0.82 || h > -0.25 || vFinish > 1.35) {
      c = mix(vec3(0.042, 0.058, 0.068), vec3(0.13, 0.17, 0.19), clamp(level * 0.65 + vFinish * 0.24, 0.0, 1.0));
      c += vec3(0.035, 0.042, 0.048) * (lip + foot);
    }
    // 薄裙边底部剖面斜线与明晰切口标线
    c = mix(c, vec3(0.62, 0.50, 0.26), hatch * cutZone * 0.62);
    c = mix(c, vec3(0.76, 0.60, 0.26), foot * uThinSkirt * 0.52);
  }
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
  #include <colorspace_fragment>
}
`

const TOP_PLATE_VERT = `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`

const CUTOUT_SDF_GLSL = `
uniform int uCutoutCount;
uniform vec4 uCutoutCenterDir[${MAX_SANDTABLE_CUTOUTS}];
uniform vec2 uCutoutHalf[${MAX_SANDTABLE_CUTOUTS}];

float sandtableCutoutSdf(vec2 worldXZ) {
  float minD = 1e6;
  for (int i = 0; i < ${MAX_SANDTABLE_CUTOUTS}; i++) {
    if (i >= uCutoutCount) break;
    vec4 cd = uCutoutCenterDir[i];
    vec2 h = uCutoutHalf[i];
    vec2 u = cd.zw;
    vec2 v = vec2(-u.y, u.x);
    vec2 r = worldXZ - cd.xy;
    vec2 q = abs(vec2(dot(r, u), dot(r, v))) - h;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    minD = min(minD, d);
  }
  return minD;
}
`

const TOP_PLATE_FRAG = `
varying vec3 vWorld;
uniform vec2 uCenter;
uniform vec2 uHalf;
uniform float uTech;
uniform float uGridStep;
uniform float uThinSkirt;
${AA_LINES_GLSL}
${CUTOUT_SDF_GLSL}
void main() {
  // 航道/河道/基坑定向镂空：低于地面标高的水体区域零开销像素级挖空，彻底杜绝沙盘盖住航道
  float cutSdf = sandtableCutoutSdf(vWorld.xz);
  if (cutSdf < 0.0) discard;

  vec2 site = vWorld.xz - uCenter;
  vec2 n = abs(site) / max(uHalf, vec2(1.0));
  float edge = smoothstep(0.92, 1.0, max(n.x, n.y));
  float fine = max(ruling(site.x, uGridStep, uGridStep * 0.006), ruling(site.y, uGridStep, uGridStep * 0.006));
  float major = max(ruling(site.x, uGridStep * 4.0, uGridStep * 0.012), ruling(site.y, uGridStep * 4.0, uGridStep * 0.012));

  if (uTech > 0.5) {
    vec3 c = mix(vec3(0.008, 0.032, 0.078), vec3(0.016, 0.082, 0.155), edge);
    c += vec3(0.025, 0.32, 0.58) * (fine * 0.4 + major * 0.75);
    float bankGlow = 1.0 - smoothstep(0.0, 2.2, cutSdf);
    c += vec3(0.06, 0.52, 0.85) * bankGlow * 0.55;
    float alpha = uThinSkirt > 0.5 ? 0.52 : 0.86;
    gl_FragColor = vec4(c, alpha);
  } else {
    // 写实高级建筑沙盘场地底板（线性物理反射率 + 微自然土石肌理 + 柔和边缘与护岸收敛）
    float micro = sin(site.x * 0.17 + sin(site.y * 0.13) * 1.4) * sin(site.y * 0.19 - site.x * 0.09);
    float macro = sin(site.x * 0.028 + 0.6) * cos(site.y * 0.032 - 0.4);
    vec3 baseCol = mix(vec3(0.36, 0.39, 0.36), vec3(0.28, 0.31, 0.29), edge * 0.6);
    baseCol *= 1.0 + macro * 0.045 + micro * 0.018;
    // 临河口边缘微压暗，与实体混凝土护岸自然咬合过渡
    float bankShade = 1.0 - smoothstep(0.0, 2.6, cutSdf);
    baseCol *= 1.0 - bankShade * 0.22;
    baseCol -= vec3(0.024, 0.028, 0.026) * (fine * 0.42 + major * 0.80);
    float alpha = uThinSkirt > 0.5 ? (gl_FrontFacing ? 0.90 : 0.30) : 0.97;
    gl_FragColor = vec4(baseCol, alpha);
  }
  #include <colorspace_fragment>
}
`

const RIBBON_VERT = `
attribute vec3 aOther;
attribute float aSide;
attribute vec3 aColor;
uniform vec2 uViewSize;
uniform float uLineRadius;
uniform vec3 uCamPos;
varying float vAcross;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec4 c = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  vec4 q = projectionMatrix * modelViewMatrix * vec4(aOther, 1.0);
  if (c.w <= 0.01 || q.w <= 0.01) {
    gl_Position = vec4(3.0, 3.0, 3.0, 1.0);
    vAlpha = 0.0;
    vAcross = 0.0;
    vColor = aColor;
    return;
  }
  vec2 delta = (q.xy / q.w - c.xy / c.w) * uViewSize;
  float len = length(delta);
  if (len < 0.05) {
    gl_Position = vec4(3.0, 3.0, 3.0, 1.0);
    vAlpha = 0.0;
    vAcross = 0.0;
    vColor = aColor;
    return;
  }
  // 视距自适应 detailFade：极近距离轻微收细防过曝，远景保持轮廓清晰
  float dist = distance(uCamPos, position);
  float detailFade = mix(0.68, 1.0, smoothstep(18.0, 95.0, dist));
  float farFade = 1.0 - smoothstep(1100.0, 2200.0, dist) * 0.45;
  vAlpha = mix(0.24, 1.0, smoothstep(2.0, 12.0, len)) * detailFade * farFade;
  vColor = aColor;
  vec2 perp = vec2(-delta.y, delta.x) / len;
  float rPx = uLineRadius * mix(0.82, 1.08, smoothstep(25.0, 180.0, dist));
  c.xy += perp * sign(aSide) * rPx * 2.0 * c.w / uViewSize;
  vAcross = abs(aSide) > 1.5 ? -sign(aSide) : aSide;
  c.z -= 0.000014 * c.w;
  gl_Position = c;
}
`

const RIBBON_FRAG = `
uniform float uStrength;
varying float vAcross;
varying float vAlpha;
varying vec3 vColor;
void main() {
  float a = abs(vAcross);
  float core = 1.0 - smoothstep(0.05, 0.44, a);
  float bloom = (1.0 - smoothstep(0.12, 1.0, a)) * 0.34;
  float cov = clamp(core * 0.78 + bloom, 0.0, 1.0);
  vec3 tone = mix(vColor, vec3(0.86, 0.98, 1.0), core * 0.34);
  float outA = cov * uStrength * vAlpha;
  if (outA < 0.005) discard;
  gl_FragColor = vec4(tone, outA);
}
`

const ACCENT_DOT_VERT = `
attribute float aSeed;
attribute vec3 aColor;
uniform float uDpr;
uniform vec3 uCamPos;
varying float vSpot;
varying vec3 vColor;
varying float vFade;
void main() {
  vSpot = abs(aSeed);
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float dist = max(12.0, -mv.z);
  float detailFade = mix(0.55, 1.0, smoothstep(20.0, 110.0, dist));
  float distScale = clamp(120.0 / dist, 0.55, 1.55);
  vFade = detailFade * (1.0 - smoothstep(1000.0, 2100.0, dist) * 0.5);
  gl_PointSize = (3.2 + 1.8 * aSeed) * uDpr * distScale;
  gl_Position = projectionMatrix * mv;
}
`

const ACCENT_DOT_FRAG = `
uniform float uClock;
varying float vSpot;
varying vec3 vColor;
varying float vFade;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  if (r >= 1.0) discard;
  float core = 1.0 - smoothstep(0.06, 0.36, r);
  float glow = (1.0 - smoothstep(0.08, 0.98, r)) * (1.0 - r);
  float pulse = 0.80 + 0.20 * sin(uClock * 1.35 + vSpot * 6.2831);
  vec3 tone = mix(vColor, vec3(0.95, 0.99, 1.0), core * 0.85);
  gl_FragColor = vec4(tone, (core * 0.84 + glow * 0.56) * pulse * 0.88 * vFade);
}
`

const HIGHLIGHT_VERT = `
varying vec3 vNormalW;
varying vec3 vViewDir;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - w.xyz);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`

const HIGHLIGHT_FRAG = `
uniform vec3 uAccent;
uniform float uClock;
varying vec3 vNormalW;
varying vec3 vViewDir;
void main() {
  float ndv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
  float fresnel = pow(1.0 - clamp(ndv, 0.0, 1.0), 2.0);
  float pulse = 0.88 + 0.12 * sin(uClock * 2.2);
  vec3 col = mix(uAccent * 0.42, uAccent * 0.85, fresnel);
  float alpha = clamp((0.10 + fresnel * 0.34) * pulse, 0.0, 0.46);
  gl_FragColor = vec4(col, alpha);
  #include <colorspace_fragment>
}
`

const HOLO_VERT = `
varying vec3 vWorld;
varying vec3 vNormalW;
varying vec3 vViewDir;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - w.xyz);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`

const HOLO_FRAG = `
uniform float uClock;
uniform vec3 uAccent;
varying vec3 vWorld;
varying vec3 vNormalW;
varying vec3 vViewDir;
void main() {
  // 真实三维方向光雕塑性着色（深青背阴面 vs 明快青蓝受光面），在亮白天背景下依然结构清晰、永不过曝发白
  vec3 N = normalize(vNormalW);
  vec3 V = normalize(vViewDir);
  if (!gl_FrontFacing) N = -N;

  vec3 L1 = normalize(vec3(0.48, 0.80, 0.36));
  vec3 L2 = normalize(vec3(-0.62, 0.25, -0.58));
  float diff1 = max(dot(N, L1), 0.0);
  float diff2 = max(dot(N, L2), 0.0);
  float upBias = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);

  vec3 H1 = normalize(L1 + V);
  float spec = pow(max(dot(N, H1), 0.0), 32.0) * 0.26;

  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, 2.6);

  // 克制全息细扫描线（增强科技质感但不遮盖钢梁腹板/横联/箱室几何轮廓）
  float scanFine = 0.91 + 0.09 * sin(vWorld.y * 7.5 - uClock * 2.8);
  float scanPulse = smoothstep(0.92, 1.0, 0.5 + 0.5 * sin(vWorld.y * 0.75 - uClock * 1.9));

  // 严格控制在 < 0.92 线性亮度内，避免被 AAA 选择性泛光吹成惨白光团
  vec3 deepShadow = uAccent * vec3(0.08, 0.14, 0.19) + vec3(0.012, 0.038, 0.068);
  vec3 midTone = uAccent * vec3(0.24, 0.44, 0.52) + vec3(0.02, 0.08, 0.13);
  vec3 rimCol = mix(uAccent * 0.72, vec3(0.58, 0.90, 0.96), 0.45);

  float shade = clamp(0.18 + diff1 * 0.62 + diff2 * 0.20 + upBias * 0.16, 0.0, 1.0);
  vec3 col = mix(deepShadow, midTone, shade) * scanFine;
  col += rimCol * (fresnel * 0.55 + scanPulse * 0.14) + vec3(0.45, 0.80, 0.92) * spec;
  col = min(col, vec3(0.88));

  float alpha = clamp(0.76 + fresnel * 0.18, 0.72, 0.94);
  gl_FragColor = vec4(col, alpha);
  #include <colorspace_fragment>
}
`

const BEAM_VERT = `
attribute vec2 aBeamCoord;
varying vec2 vCoord;
void main() {
  vCoord = aBeamCoord;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const BEAM_FRAG = `
uniform float uClock;
uniform vec3 uAccent;
varying vec2 vCoord;
void main() {
  float y = vCoord.y; // 0 = 底部实景, 1 = 顶部全息模型
  float edgeFade = smoothstep(0.0, 0.18, y) * smoothstep(1.0, 0.82, y);
  // 细密柔和垂直激光投影束（NormalBlending 深青透明帘幕，不泛白遮挡下方实景桥面与铁路）
  float rays = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(vCoord.x * 36.0 + sin(vCoord.x * 11.0)), 2.2);
  float flow = 0.65 + 0.35 * sin(y * 10.0 - uClock * 2.8 + vCoord.x * 4.0);
  vec3 col = mix(uAccent * 0.32, uAccent * 0.65, rays * flow);
  float alpha = edgeFade * (0.045 + 0.085 * rays * flow);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, alpha);
  #include <colorspace_fragment>
}
`

/**
 * 场景级沙盘 & 粒子 & 工程概况全息特效管理器，挂载在 ThreeRenderAdapter 的根场景中。
 */
export class SandtableEngine {
  readonly root = new THREE.Group()
  private readonly baseGroup = new THREE.Group()
  private readonly rulerGroup = new THREE.Group()
  private readonly glowGroup = new THREE.Group()
  private readonly accentGroup = new THREE.Group()
  private readonly tourGroup = new THREE.Group()

  private mode: SandtableVisualMode = 'real'
  private showBase = true
  private config: SandtableConfig = {}
  private bounds: SandtableBounds | null = null
  private accentSignature = ''
  private tourSignature = ''
  private tourFocus: TourFocusOptions | null = null
  private qualityTier: ParticleQualityTier = 'high'

  // 粒子分层子对象引用，供 FPS 降级实时调整 drawRange / 可见性，无需重建几何
  private ribbonMesh: THREE.Mesh | null = null
  private ribbonTotalIndices = 0
  private dotPoints: THREE.Points | null = null
  private dotTotalPoints = 0
  private secondaryGlowNodes: THREE.Object3D[] = []
  private waveRibbonNode: THREE.Object3D | null = null

  private readonly uniforms = {
    uCenter: { value: new THREE.Vector2(0, 0) },
    uHalf: { value: new THREE.Vector2(40, 40) },
    uTech: { value: 0 },
    uClock: { value: 0 },
    uGridStep: { value: 10 },
    uSkirt: { value: 10 },
    uThinSkirt: { value: 0 },
    uHollowInterior: { value: 0 },
    uViewSize: { value: new THREE.Vector2(1280, 720) },
    uDpr: { value: 1 },
    uCamPos: { value: new THREE.Vector3() },
    uLineRadius: { value: 1.55 },
    uInk: { value: new THREE.Vector3(0.14, 0.72, 0.98) },
    uStrength: { value: 0.72 },
    uAccent: { value: new THREE.Color('#2dd4bf') },
    uCutoutCount: { value: 0 },
    uCutoutCenterDir: {
      value: Array.from({ length: MAX_SANDTABLE_CUTOUTS }, () => new THREE.Vector4(0, 0, 1, 0)),
    },
    uCutoutHalf: {
      value: Array.from({ length: MAX_SANDTABLE_CUTOUTS }, () => new THREE.Vector2(0, 0)),
    },
  }

  constructor() {
    this.root.name = '__sandtable_root'
    this.baseGroup.name = '__sandtable_base'
    this.rulerGroup.name = '__sandtable_depth_ruler'
    this.glowGroup.name = '__sandtable_glow'
    this.accentGroup.name = '__sandtable_accents'
    this.tourGroup.name = '__sandtable_tour_hologram'
    this.rulerGroup.userData.skipAO = true
    this.glowGroup.userData.skipAO = true
    this.accentGroup.userData.skipAO = true
    this.tourGroup.userData.skipAO = true
    this.root.add(this.baseGroup, this.rulerGroup, this.glowGroup, this.accentGroup, this.tourGroup)
    this.root.visible = false
  }

  getMode(): SandtableVisualMode {
    return this.mode
  }

  isBaseShown(): boolean {
    return this.showBase
  }

  getQualityTier(): ParticleQualityTier {
    return this.qualityTier
  }

  getBounds(): SandtableBounds | null {
    return this.bounds
  }

  setConfig(config: SandtableConfig): void {
    const prev = this.config
    const changed =
      prev.groundY !== config.groundY ||
      prev.thinSkirt !== config.thinSkirt ||
      prev.skirtDepth !== config.skirtDepth ||
      prev.showDepthRuler !== config.showDepthRuler
    this.config = { ...config }
    if (changed) {
      this.bounds = null
    }
  }

  setMode(mode: SandtableVisualMode): void {
    this.mode = mode
    this.uniforms.uTech.value = mode === 'particle' ? 1 : 0
    // 严格互斥：切换到粒子模式时自动关闭任何激活中的全息投影，保留基础焦点高亮
    if (mode === 'particle' && this.tourFocus?.hologram) {
      this.tourFocus = { ...this.tourFocus, hologram: false }
      this.tourSignature = ''
    }
    this.syncVisibility()
    this.applyQualityProfile()
  }

  setShowBase(show: boolean): void {
    this.showBase = show
    this.syncVisibility()
  }

  setQualityTier(tier: ParticleQualityTier): void {
    if (this.qualityTier === tier) return
    this.qualityTier = tier
    this.applyQualityProfile()
  }

  /**
   * 设置工程概况章节的 3D 焦点与节点全息状态。
   * 当 hologram === true 且当前为粒子模式时，自动降回写实模式以实现严格互斥。
   */
  setTourFocus(opts: TourFocusOptions | null): boolean {
    let downgradedParticle = false
    if (!opts || opts.focusIds.length === 0) {
      this.tourFocus = null
      this.tourSignature = ''
      this.clearGroup(this.tourGroup)
      this.syncVisibility()
      return false
    }
    if (opts.hologram && this.mode === 'particle') {
      this.mode = 'real'
      this.uniforms.uTech.value = 0
      downgradedParticle = true
    }
    this.tourFocus = {
      focusIds: [...opts.focusIds],
      hologram: Boolean(opts.hologram),
      hologramLift: opts.hologramLift,
      accentColor: opts.accentColor,
    }
    if (opts.accentColor) {
      this.uniforms.uAccent.value.set(opts.accentColor)
    } else {
      this.uniforms.uAccent.value.set(opts.hologram ? '#38e8ff' : '#2dd4bf')
    }
    this.tourSignature = ''
    this.syncVisibility()
    return downgradedParticle
  }

  isHologramActive(): boolean {
    return Boolean(this.tourFocus?.hologram && this.tourFocus.focusIds.length > 0 && this.mode !== 'particle')
  }

  isActive(): boolean {
    return this.mode === 'particle' || this.showBase || Boolean(this.tourFocus?.focusIds.length)
  }

  needsAnimation(): boolean {
    return this.mode === 'particle' || this.isHologramActive() || Boolean(this.tourFocus?.focusIds.length)
  }

  /** 计算标准展板鸟瞰机位（参照 v33 j33FrameBoard，完整展示 776.5m 沙盘及深度标尺） */
  computeBoardCameraPose(): { position: [number, number, number]; target: [number, number, number] } | null {
    const b = this.bounds
    if (!b) return null
    const spanX = b.halfW * 2
    const spanZ = b.halfD * 2
    const diag = Math.hypot(spanX, spanZ)
    const dist = Math.max(90, diag * 0.72)
    const targetY = b.minY + (b.maxY - b.minY) * 0.25
    return {
      position: [b.cx - dist * 0.38, b.minY + dist * 0.34, b.cz + dist * 0.66],
      target: [b.cx, targetY, b.cz],
    }
  }

  private syncVisibility(): void {
    const baseVisible = this.mode === 'particle' || this.showBase
    this.root.visible = this.isActive()
    this.baseGroup.visible = baseVisible
    this.rulerGroup.visible = baseVisible && this.config.showDepthRuler !== false
    this.glowGroup.visible = this.mode === 'particle'
    this.accentGroup.visible = this.mode === 'particle'
    this.tourGroup.visible = Boolean(this.tourFocus?.focusIds.length)
    const catcher = this.baseGroup.getObjectByName('__sandtable_shadow_catcher')
    if (catcher) catcher.visible = baseVisible && this.mode !== 'particle'
  }

  private applyQualityProfile(): void {
    const profile = QUALITY_PROFILES[this.qualityTier]
    this.uniforms.uLineRadius.value = 1.55 * profile.lineRadiusScale
    if (this.ribbonMesh && this.ribbonTotalIndices > 0) {
      const count = Math.max(6, Math.floor((this.ribbonTotalIndices / 6) * profile.edgeRatio) * 6)
      this.ribbonMesh.geometry.setDrawRange(0, count)
    }
    if (this.dotPoints && this.dotTotalPoints > 0) {
      const count = Math.max(1, Math.floor(this.dotTotalPoints * profile.pointRatio))
      this.dotPoints.geometry.setDrawRange(0, count)
    }
    for (const node of this.secondaryGlowNodes) {
      node.visible = profile.enableSecondaryGlow
    }
    if (this.waveRibbonNode) {
      this.waveRibbonNode.visible = profile.enableWaveRibbon
    }
  }

  /** 每帧更新动画时钟、相机参数，必要时按最新场景包围盒重建沙盘底座、标尺、折痕光边与全息叠加 */
  update(
    meshes: Iterable<THREE.Mesh>,
    camera: THREE.Camera,
    viewWidth: number,
    viewHeight: number,
    dpr: number,
    nowSec: number,
    precomputedBox?: THREE.Box3 | null,
    sceneObjectsChanged = true
  ): void {
    this.syncVisibility()
    if (!this.isActive()) return

    this.uniforms.uClock.value = nowSec % 4096
    this.uniforms.uViewSize.value.set(Math.max(1, viewWidth), Math.max(1, viewHeight))
    this.uniforms.uDpr.value = Math.max(1, dpr)
    this.uniforms.uCamPos.value.copy(camera.position)

    // 高速快路径：相机单纯环绕/缩放且场景构件未变动时，直接跳过 880+ 网格包围盒遍历（省 ~8ms/帧 CPU）
    if (
      !sceneObjectsChanged &&
      this.bounds &&
      this.mode !== 'particle' &&
      !(this.tourFocus && this.tourFocus.focusIds.length > 0 && this.tourSignature === '')
    ) {
      return
    }

    const box = new THREE.Box3()
    const visibleMeshes: THREE.Mesh[] = []
    const meshById = new Map<string, THREE.Mesh>()
    let sigParts = 0
    let sigSum = 0
    const needMeshBoxScan = !precomputedBox || precomputedBox.isEmpty()
    for (const m of meshes) {
      if (!m.visible) continue
      if (needMeshBoxScan) {
        m.updateMatrixWorld(true)
        box.expandByObject(m)
      }
      visibleMeshes.push(m)
      const oid = m.userData.objectId
      if (typeof oid === 'string') meshById.set(oid, m)
      sigParts++
      sigSum += m.geometry.attributes.position?.count ?? 0
    }
    if (!needMeshBoxScan && precomputedBox) {
      box.copy(precomputedBox)
    }
    if (box.isEmpty()) {
      box.set(new THREE.Vector3(-30, 0, -20), new THREE.Vector3(30, 12, 20))
    }

    const nextBounds = computeSandtableBounds(box, this.config)
    this.syncCutoutUniforms(visibleMeshes, nextBounds.minY)
    if (!this.bounds || this.boundsChangedSignificantly(this.bounds, nextBounds)) {
      this.bounds = nextBounds
      this.rebuildBaseAndGlow(nextBounds)
      this.rebuildDepthRuler(nextBounds)
    }

    if (this.mode === 'particle') {
      const nextSig = `${sigParts}:${sigSum}:${Math.round(nextBounds.cx)}:${Math.round(nextBounds.cz)}:${Math.round(nextBounds.halfW)}`
      if (nextSig !== this.accentSignature) {
        this.accentSignature = nextSig
        this.rebuildAccents(visibleMeshes, nextBounds)
        this.applyQualityProfile()
      }
    }

    if (this.tourFocus && this.tourFocus.focusIds.length > 0) {
      const nextTourSig = `${this.tourFocus.focusIds.join(',')}|${this.tourFocus.hologram ? 1 : 0}|${this.tourFocus.hologramLift ?? 'auto'}|${this.mode}|${sigParts}`
      if (nextTourSig !== this.tourSignature) {
        this.tourSignature = nextTourSig
        this.rebuildTourOverlay(meshById, this.tourFocus)
      }
    }
  }

  private syncCutoutUniforms(visibleMeshes: readonly THREE.Mesh[], groundY: number): void {
    const list: SandtableCutoutSpec[] = []
    if (this.config.cutouts && this.config.cutouts.length > 0) {
      for (const c of this.config.cutouts) {
        if (list.length >= MAX_SANDTABLE_CUTOUTS) break
        if (c.halfLen > 0.1 && c.halfWid > 0.1) list.push(c)
      }
    } else {
      // 通用场景自动兜底：若模型中存在低于地面标高的水体/航道/河道网格，自动按其平面范围挖空沙盘顶板
      const wb = new THREE.Box3()
      for (const m of visibleMeshes) {
        if (list.length >= MAX_SANDTABLE_CUTOUTS) break
        const name = String(m.userData.objectName ?? m.name ?? '')
        const tags = Array.isArray(m.userData.tags) ? (m.userData.tags as string[]).join(' ') : ''
        if (!/水体|航道|河道|水面|湖泊|water|river/i.test(`${name} ${tags}`)) continue
        wb.setFromObject(m)
        if (wb.isEmpty() || wb.max.y > groundY + 0.15) continue
        const cx = (wb.min.x + wb.max.x) * 0.5
        const cz = (wb.min.z + wb.max.z) * 0.5
        const halfLen = (wb.max.x - wb.min.x) * 0.5
        const halfWid = (wb.max.z - wb.min.z) * 0.5
        if (halfLen > 1 && halfWid > 1) {
          list.push({ cx, cz, dx: 1, dz: 0, halfLen, halfWid })
        }
      }
    }

    this.uniforms.uCutoutCount.value = list.length
    const cdArr = this.uniforms.uCutoutCenterDir.value
    const halfArr = this.uniforms.uCutoutHalf.value
    for (let i = 0; i < list.length; i++) {
      const c = list[i]!
      const len = Math.hypot(c.dx, c.dz) || 1
      cdArr[i]!.set(c.cx, c.cz, c.dx / len, c.dz / len)
      halfArr[i]!.set(c.halfLen, c.halfWid)
    }
  }

  private boundsChangedSignificantly(a: SandtableBounds, b: SandtableBounds): boolean {
    return (
      Math.abs(a.cx - b.cx) > 2 ||
      Math.abs(a.cz - b.cz) > 2 ||
      Math.abs(a.minY - b.minY) > 1.0 ||
      Math.abs(a.halfW - b.halfW) > 3 ||
      Math.abs(a.halfD - b.halfD) > 3 ||
      Math.abs(a.skirtDepth - b.skirtDepth) > 0.5 ||
      Math.abs(a.deepestY - b.deepestY) > 3 ||
      a.thinSkirt !== b.thinSkirt
    )
  }

  private clearGroup(group: THREE.Group): void {
    while (group.children.length > 0) {
      const child = group.children[group.children.length - 1]!
      group.remove(child)
      this.disposeObjectTree(child)
    }
  }

  private disposeObjectTree(obj: THREE.Object3D): void {
    obj.traverse((node) => {
      if (
        node instanceof THREE.Mesh ||
        node instanceof THREE.Points ||
        node instanceof THREE.LineSegments ||
        node instanceof THREE.LineLoop ||
        node instanceof THREE.Line
      ) {
        node.geometry.dispose()
        const mat = node.material
        if (Array.isArray(mat)) mat.forEach((m) => this.disposeMaterial(m))
        else this.disposeMaterial(mat)
      } else if (node instanceof THREE.Sprite) {
        this.disposeMaterial(node.material)
      }
    })
  }

  private disposeMaterial(mat: THREE.Material): void {
    const anyMat = mat as unknown as { map?: THREE.Texture | null }
    if (anyMat.map) {
      anyMat.map.dispose()
      anyMat.map = null
    }
    mat.dispose()
  }

  private rebuildBaseAndGlow(b: SandtableBounds): void {
    this.clearGroup(this.baseGroup)
    this.clearGroup(this.glowGroup)
    this.secondaryGlowNodes = []
    this.waveRibbonNode = null

    const maxSpan = Math.max(b.halfW, b.halfD) * 2
    const gridStep = maxSpan > 420 ? 25 : maxSpan > 160 ? 10 : 5
    const hasExposedPiles = b.thinSkirt && b.deepestY < b.minY - b.skirtDepth - 4
    this.uniforms.uCenter.value.set(b.cx, b.cz)
    this.uniforms.uHalf.value.set(b.halfW, b.halfD)
    this.uniforms.uGridStep.value = gridStep
    this.uniforms.uSkirt.value = b.skirtDepth
    this.uniforms.uThinSkirt.value = b.thinSkirt ? 1 : 0
    this.uniforms.uHollowInterior.value = hasExposedPiles ? 1 : 0

    // 1. 外围无限展厅地面（薄裙边模式中心镂空，不切穿下方完整桩基）
    const floorSize = Math.max(maxSpan * 4.2, 420)
    const floorGeo = new THREE.PlaneGeometry(floorSize, floorSize)
    floorGeo.rotateX(-Math.PI / 2)
    const floorMat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: FLOOR_VERT,
      fragmentShader: FLOOR_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    })
    const floorMesh = new THREE.Mesh(floorGeo, floorMat)
    floorMesh.position.set(b.cx, b.minY - b.skirtDepth - 0.15, b.cz)
    floorMesh.userData.skipAO = true
    floorMesh.frustumCulled = false
    this.baseGroup.add(floorMesh)

    // 2. 立体沙盘围边底座（8~12m 薄裙边 + 切口剖面斜线带）
    const shellGeo = this.buildDioramaShellGeometry(b)
    const shellMat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: SHELL_VERT,
      fragmentShader: SHELL_FRAG,
      side: THREE.DoubleSide,
      toneMapped: false,
    })
    const shellMesh = new THREE.Mesh(shellGeo, shellMat)
    shellMesh.frustumCulled = false
    this.baseGroup.add(shellMesh)

    // 3. 独立展板顶面（清爽浅灰/科技网格，与侧面土层分离）
    const topGeo = new THREE.PlaneGeometry(b.halfW * 2, b.halfD * 2)
    topGeo.rotateX(-Math.PI / 2)
    const topMat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: TOP_PLATE_VERT,
      fragmentShader: TOP_PLATE_FRAG,
      transparent: true,
      depthWrite: !hasExposedPiles,
      side: THREE.DoubleSide,
      toneMapped: false,
    })
    const topMesh = new THREE.Mesh(topGeo, topMat)
    topMesh.position.set(b.cx, b.minY - 0.08, b.cz)
    topMesh.userData.skipAO = true
    topMesh.frustumCulled = false
    this.baseGroup.add(topMesh)

    // 3B. 写实沙盘真实日光投影承接层（同步执行定向航道镂空，避免桥梁阴影悬空浮在水面上方）
    const shadowGeo = new THREE.PlaneGeometry(b.halfW * 2, b.halfD * 2)
    shadowGeo.rotateX(-Math.PI / 2)
    const shadowMat = new THREE.ShadowMaterial({
      color: 0x0b172a,
      opacity: 0.44,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
    shadowMat.customProgramCacheKey = () => 'bv-sandtable-shadow-cutout-v1'
    shadowMat.onBeforeCompile = (shader) => {
      shader.uniforms.uCutoutCount = this.uniforms.uCutoutCount
      shader.uniforms.uCutoutCenterDir = this.uniforms.uCutoutCenterDir
      shader.uniforms.uCutoutHalf = this.uniforms.uCutoutHalf
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vStShadowWorld;`)
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>\nvStShadowWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        )
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec3 vStShadowWorld;\n${CUTOUT_SDF_GLSL}`)
        .replace('void main() {', `void main() {\n  if (sandtableCutoutSdf(vStShadowWorld.xz) < 0.0) discard;`)
    }
    const shadowCatcher = new THREE.Mesh(shadowGeo, shadowMat)
    shadowCatcher.name = '__sandtable_shadow_catcher'
    shadowCatcher.position.set(b.cx, b.minY - 0.05, b.cz)
    shadowCatcher.receiveShadow = true
    shadowCatcher.visible = this.mode !== 'particle'
    shadowCatcher.userData.skipAO = true
    shadowCatcher.frustumCulled = false
    this.baseGroup.add(shadowCatcher)

    // 4. 薄裙边下缘切口剖面轮廓线（醒目标示土层截断边界，下方桩基保持完整外露）
    if (b.thinSkirt) {
      const cutY = b.minY - b.skirtDepth - 0.05
      const rim = Math.max(0.6, Math.min(3.0, Math.max(b.halfW, b.halfD) * 0.015))
      const cutPts = [
        new THREE.Vector3(b.cx - b.halfW - rim * 0.4, cutY, b.cz - b.halfD - rim * 0.4),
        new THREE.Vector3(b.cx + b.halfW + rim * 0.4, cutY, b.cz - b.halfD - rim * 0.4),
        new THREE.Vector3(b.cx + b.halfW + rim * 0.4, cutY, b.cz + b.halfD + rim * 0.4),
        new THREE.Vector3(b.cx - b.halfW - rim * 0.4, cutY, b.cz + b.halfD + rim * 0.4),
      ]
      const cutGeo = new THREE.BufferGeometry().setFromPoints(cutPts)
      const cutMat = new THREE.LineBasicMaterial({
        color: 0xe6c86e,
        transparent: true,
        opacity: 0.92,
      })
      const cutLoop = new THREE.LineLoop(cutGeo, cutMat)
      cutLoop.frustumCulled = false
      this.baseGroup.add(cutLoop)
    }

    // 5. 科技粒子氛围特效层
    this.buildGlowEffects(b)
    this.applyQualityProfile()
  }

  /** 构建 3D 地下桩基深度标尺（立杆 + 刻度横杆 + 标高 Sprite 标牌 + 桩底参考线） */
  private rebuildDepthRuler(b: SandtableBounds): void {
    this.clearGroup(this.rulerGroup)
    const skirtBottomY = b.minY - b.skirtDepth
    if (!b.thinSkirt || b.deepestY >= skirtBottomY - 4) return

    const ticks = computeDepthRulerTicks(b.minY, skirtBottomY, b.deepestY)
    if (ticks.length < 2) return

    const minElev = ticks[ticks.length - 1]!.y
    const rim = Math.max(1.2, Math.min(3.5, Math.max(b.halfW, b.halfD) * 0.015))
    // 放置在沙盘前左角（+Z 前缘、-X 左缘外侧 3m），默认鸟瞰与立面视角均清晰可读
    const rx = b.cx - b.halfW - rim - 2.5
    const rz = b.cz + b.halfD + rim + 2.5

    const linePts: number[] = []
    const guidePts: number[] = []

    // 主垂直标尺立杆（从地面直达最深桩底）
    linePts.push(rx, b.minY, rz, rx, minElev, rz)

    const tickLenMajor = Math.max(4.5, Math.min(11, b.halfW * 0.025))
    const tickLenMinor = tickLenMajor * 0.55

    for (const tick of ticks) {
      const len = tick.major ? tickLenMajor : tickLenMinor
      linePts.push(rx - len, tick.y, rz, rx + len * 0.45, tick.y, rz)
      // 沿前缘每 20m / 桩底投射一条极细深度参考标线，直观对照各墩桩长差异
      if (tick.kind === 'pileToe' || (tick.kind === 'datum' && Math.round(tick.y) % 20 === 0)) {
        guidePts.push(rx, tick.y, rz, b.cx + b.halfW + rim, tick.y, rz)
      }
      if (tick.major) {
        const sprite = this.createRulerLabelSprite(tick.label, tick.kind)
        if (sprite) {
          const scaleW = Math.max(16, Math.min(34, b.halfW * 0.075))
          sprite.scale.set(scaleW, scaleW * 0.28, 1)
          sprite.position.set(rx - tickLenMajor - scaleW * 0.54, tick.y, rz)
          this.rulerGroup.add(sprite)
        }
      }
    }

    const railGeo = new THREE.BufferGeometry()
    railGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePts, 3))
    const railMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.92,
    })
    const rail = new THREE.LineSegments(railGeo, railMat)
    rail.frustumCulled = false
    this.rulerGroup.add(rail)

    if (guidePts.length > 0) {
      const guideGeo = new THREE.BufferGeometry()
      guideGeo.setAttribute('position', new THREE.Float32BufferAttribute(guidePts, 3))
      const guideMat = new THREE.LineBasicMaterial({
        color: 0x64b5d9,
        transparent: true,
        opacity: 0.28,
      })
      const guides = new THREE.LineSegments(guideGeo, guideMat)
      guides.frustumCulled = false
      this.rulerGroup.add(guides)
    }
  }

  private createRulerLabelSprite(text: string, kind: DepthRulerTick['kind']): THREE.Sprite | null {
    if (typeof document === 'undefined') return null
    const canvas = document.createElement('canvas')
    canvas.width = 280
    canvas.height = 76
    const ctx = canvas.getContext('2d')
    if (!ctx) return null

    const bg =
      kind === 'cut'
        ? 'rgba(120, 74, 18, 0.88)'
        : kind === 'pileToe'
          ? 'rgba(12, 68, 92, 0.92)'
          : 'rgba(12, 24, 38, 0.84)'
    const border =
      kind === 'cut'
        ? 'rgba(245, 208, 112, 0.9)'
        : kind === 'pileToe'
          ? 'rgba(56, 224, 255, 0.95)'
          : 'rgba(125, 211, 252, 0.65)'

    ctx.fillStyle = bg
    ctx.strokeStyle = border
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.roundRect(4, 6, 272, 64, 12)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = '#f1f9ff'
    ctx.font = '700 28px "Microsoft YaHei", system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, 140, 39)

    const tex = new THREE.CanvasTexture(canvas)
    tex.colorSpace = THREE.SRGBColorSpace
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthTest: true,
      depthWrite: false,
    })
    return new THREE.Sprite(mat)
  }

  private buildDioramaShellGeometry(b: SandtableBounds): THREE.BufferGeometry {
    const corners: Array<[number, number]> = [
      [b.cx - b.halfW, b.cz - b.halfD],
      [b.cx + b.halfW, b.cz - b.halfD],
      [b.cx + b.halfW, b.cz + b.halfD],
      [b.cx - b.halfW, b.cz + b.halfD],
    ]
    const signs: Array<[number, number]> = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]
    const S = b.skirtDepth
    const rim = Math.max(0.6, Math.min(2.8, Math.max(b.halfW, b.halfD) * 0.015))
    const profile: Array<[number, number]> = [
      [0, 0.32],
      [rim * 0.55, 0.32],
      [rim, 0.04],
      [rim, -S * 0.09],
      [rim * 0.48, -S * 0.16],
      [rim * 0.48, -S * 0.24],
      [rim * 0.78, -S * 0.30],
      [rim * 0.78, -S * 0.80],
      [rim * 1.12, -S * 0.88],
      [rim * 1.12, -S * 0.95],
      [rim * 0.32, -S],
      [-rim * 0.35, -S - 0.16],
    ]
    const finishFlags = [1.55, 1.1, 0.68, 0.28, 0.38, 0.82, 0.48, 0.76, 0.55, 0.24, 0.45]

    const xyz: number[] = []
    const faces: number[] = []
    const finish: number[] = []
    const indices: number[] = []

    const at = (cornerIdx: number, out: number, localY: number): [number, number, number] => [
      corners[cornerIdx]![0] + out * signs[cornerIdx]![0],
      b.minY + localY,
      corners[cornerIdx]![1] + out * signs[cornerIdx]![1],
    ]

    let path = 0
    for (let k = 0; k < 4; k++) {
      const q = (k + 1) % 4
      const len = Math.hypot(corners[q]![0] - corners[k]![0], corners[q]![1] - corners[k]![1])
      for (let i = 1; i < profile.length; i++) {
        const [aOut, y0] = profile[i - 1]!
        const [bOut, y1] = profile[i]!
        const baseIdx = xyz.length / 3
        const quads: Array<[number, number, number, number]> = [
          [k, aOut, y0, path],
          [q, aOut, y0, path + len],
          [q, bOut, y1, path + len],
          [k, bOut, y1, path],
        ]
        for (const [ci, out, ly, s] of quads) {
          xyz.push(...at(ci, out, ly))
          faces.push(s, ly)
          finish.push(finishFlags[i - 1] ?? 0.5)
        }
        indices.push(baseIdx, baseIdx + 1, baseIdx + 2, baseIdx, baseIdx + 2, baseIdx + 3)
      }
      path += len
    }

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3))
    geo.setAttribute('aFace', new THREE.Float32BufferAttribute(faces, 2))
    geo.setAttribute('aFinish', new THREE.Float32BufferAttribute(finish, 1))
    geo.setIndex(indices)
    geo.computeBoundingSphere()
    return geo
  }

  private buildGlowEffects(b: SandtableBounds): void {
    const additiveOpts = {
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    }
    const corners: Array<[number, number]> = [
      [b.cx - b.halfW, b.cz - b.halfD],
      [b.cx + b.halfW, b.cz - b.halfD],
      [b.cx + b.halfW, b.cz + b.halfD],
      [b.cx - b.halfW, b.cz + b.halfD],
    ]
    const signs: Array<[number, number]> = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]
    const rim = Math.max(0.6, Math.min(2.8, Math.max(b.halfW, b.halfD) * 0.015))
    const maxSpan = Math.max(b.halfW, b.halfD) * 2
    const scaleH = Math.max(12, Math.min(44, maxSpan * 0.085))

    let seed = 12479
    const next = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed / 4294967296
    }

    // A. 双层底部/顶部外溢发光裙边
    const apronPos: number[] = []
    const apronSpread: number[] = []
    const apronIdx: number[] = []
    const layers: Array<[number, number, number]> = [
      [b.minY - 0.12, Math.max(3, maxSpan * 0.035), 0.52],
      [b.minY - b.skirtDepth * 0.92, Math.max(6, maxSpan * 0.075), 1.0],
    ]
    for (const [yLevel, depth, weight] of layers) {
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4
        const n = apronPos.length / 3
        const pts: Array<[number, number]> = [
          [i, 0],
          [j, 0],
          [j, 1],
          [i, 1],
        ]
        for (const [ci, t] of pts) {
          const margin = rim * 1.15 + depth * t
          apronPos.push(
            corners[ci]![0] + margin * signs[ci]![0],
            yLevel - 0.6 * t,
            corners[ci]![1] + margin * signs[ci]![1]
          )
          apronSpread.push(t, weight)
        }
        apronIdx.push(n, n + 1, n + 2, n, n + 2, n + 3)
      }
    }
    const apronGeo = new THREE.BufferGeometry()
    apronGeo.setAttribute('position', new THREE.Float32BufferAttribute(apronPos, 3))
    apronGeo.setAttribute('aSpread', new THREE.Float32BufferAttribute(apronSpread, 2))
    apronGeo.setIndex(apronIdx)
    const apronMesh = new THREE.Mesh(
      apronGeo,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: `
          attribute vec2 aSpread;
          varying vec2 vF;
          void main() { vF = aSpread; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
        `,
        fragmentShader: `
          varying vec2 vF;
          void main() {
            float a = exp(-3.6 * vF.x) * (1.0 - vF.x);
            gl_FragColor = vec4(0.02, 0.48, 1.0, 0.62 * a * vF.y);
          }
        `,
        ...additiveOpts,
      })
    )
    apronMesh.frustumCulled = false
    this.glowGroup.add(apronMesh)

    // B. 边界垂直上升光柱 + 顶端亮点 + 飘浮上升光尘粒子（次要氛围，中/低档可平滑关闭）
    const shafts: number[] = []
    const beamUV: number[] = []
    const pins: number[] = []
    const motes: number[] = []
    const motion: number[] = []

    const posOnEdge = (edgeIdx: number, t: number, out: number): [number, number] => {
      const a = corners[edgeIdx]!
      const c = corners[(edgeIdx + 1) % 4]!
      const x = a[0] + (c[0] - a[0]) * t
      const z = a[1] + (c[1] - a[1]) * t
      const nx = edgeIdx === 1 ? 1 : edgeIdx === 3 ? -1 : 0
      const nz = edgeIdx === 2 ? 1 : edgeIdx === 0 ? -1 : 0
      return [x + nx * out, z + nz * out]
    }

    for (let i = 0; i < 4; i++) {
      const len = i % 2 === 0 ? b.halfW * 2 : b.halfD * 2
      const pillarCount = Math.max(3, Math.min(12, Math.round(len / Math.max(32, maxSpan * 0.14))))
      for (let j = 0; j < pillarCount; j++) {
        const t = (j + 0.18 + 0.35 * next()) / pillarCount
        const [px, pz] = posOnEdge(i, t, rim * 0.5)
        const h = scaleH * (0.45 + 0.85 * next())
        const r = Math.max(0.45, Math.min(2.2, maxSpan * 0.005)) * (0.7 + 0.7 * next())
        for (const [half, tall] of [
          [-1, 0],
          [1, 0],
          [1, 1],
          [-1, 0],
          [1, 1],
          [-1, 1],
        ] as const) {
          shafts.push(px, b.minY + 0.35 + h * tall, pz)
          beamUV.push(half, tall, r)
        }
        pins.push(px, b.minY + 0.35 + h, pz)
      }

      const moteCount = Math.max(14, Math.min(72, Math.round(len * 0.14)))
      for (let j = 0; j < moteCount; j++) {
        const [mx, mz] = posOnEdge(i, (j + next()) / moteCount, rim + next() * Math.max(4, maxSpan * 0.03))
        motes.push(mx, b.minY + 0.2, mz)
        motion.push(next(), scaleH * (0.55 + 0.95 * next()), 0.5 + next() * 0.7)
      }
    }

    const beamGeo = new THREE.BufferGeometry()
    beamGeo.setAttribute('position', new THREE.Float32BufferAttribute(shafts, 3))
    beamGeo.setAttribute('aBeamUV', new THREE.Float32BufferAttribute(beamUV, 3))
    const beamMesh = new THREE.Mesh(
      beamGeo,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: `
          attribute vec3 aBeamUV;
          varying vec2 vF;
          void main() {
            vF = aBeamUV.xy;
            vec3 p = position;
            vec2 right = vec2(viewMatrix[0][0], viewMatrix[2][0]);
            p.xz += right / max(length(right), 0.0001) * aBeamUV.x * aBeamUV.z;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader: `
          varying vec2 vF;
          void main() {
            float a = exp(-5.0 * abs(vF.x)) * (0.64 - 0.34 * vF.y) + 0.24 * exp(-15.0 * abs(vF.x));
            gl_FragColor = vec4(0.03, 0.66, 1.0, a * 0.55);
          }
        `,
        ...additiveOpts,
      })
    )
    beamMesh.frustumCulled = false
    this.glowGroup.add(beamMesh)
    this.secondaryGlowNodes.push(beamMesh)

    const pinGeo = new THREE.BufferGeometry()
    pinGeo.setAttribute('position', new THREE.Float32BufferAttribute(pins, 3))
    const pinPoints = new THREE.Points(
      pinGeo,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: `
          uniform float uDpr;
          void main() {
            gl_PointSize = max(2.0, 7.0 * uDpr);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          void main() {
            float r = 2.0 * length(gl_PointCoord - 0.5);
            if (r >= 1.0) discard;
            float core = exp(-8.0 * r * r);
            float halo = exp(-3.5 * r);
            gl_FragColor = vec4(mix(vec3(0.03, 0.52, 0.98), vec3(0.72, 0.99, 1.0), core), (0.85 * core + 0.28 * halo) * 0.85);
          }
        `,
        ...additiveOpts,
      })
    )
    pinPoints.frustumCulled = false
    this.glowGroup.add(pinPoints)
    this.secondaryGlowNodes.push(pinPoints)

    const moteGeo = new THREE.BufferGeometry()
    moteGeo.setAttribute('position', new THREE.Float32BufferAttribute(motes, 3))
    moteGeo.setAttribute('aMotion', new THREE.Float32BufferAttribute(motion, 3))
    const motePoints = new THREE.Points(
      moteGeo,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: `
          attribute vec3 aMotion;
          uniform float uClock, uDpr;
          varying float vLum;
          void main() {
            vec3 p = position;
            float life = fract(aMotion.x + uClock * (0.045 + 0.02 * aMotion.z));
            p.y += life * aMotion.y;
            vLum = sin(3.1415926 * life) * (0.55 + 0.3 * aMotion.z);
            gl_PointSize = max(1.5, (2.6 + 1.8 * aMotion.z) * uDpr);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader: `
          varying float vLum;
          void main() {
            float r = 2.0 * length(gl_PointCoord - 0.5);
            if (r >= 1.0) discard;
            float core = exp(-8.0 * r * r);
            float halo = exp(-3.6 * r);
            gl_FragColor = vec4(mix(vec3(0.03, 0.55, 0.98), vec3(0.68, 0.99, 1.0), core), (0.85 * core + 0.26 * halo) * vLum);
          }
        `,
        ...additiveOpts,
      })
    )
    motePoints.frustumCulled = false
    this.glowGroup.add(motePoints)
    this.secondaryGlowNodes.push(motePoints)

    // C. 智能远侧动态能量光浪带（仅在相机远侧显现，永不遮挡前方主体）
    const samples = 140
    const wavePos: number[] = []
    const waveAttr: number[] = []
    const waveIdx: number[] = []
    const longAlongX = b.halfW >= b.halfD
    const mainHalf = longAlongX ? b.halfW : b.halfD
    const crossHalf = longAlongX ? b.halfD : b.halfW

    for (const signCross of [-1, 1]) {
      for (let k = 0; k <= samples; k++) {
        const s = k / samples
        const n = wavePos.length / 3
        for (const side of [-1, 1]) {
          wavePos.push(b.cx, b.minY, b.cz)
          waveAttr.push(s, signCross, side)
        }
        if (k > 0) waveIdx.push(n - 2, n - 1, n, n, n - 1, n + 1)
      }
    }
    const waveGeo = new THREE.BufferGeometry()
    waveGeo.setAttribute('position', new THREE.Float32BufferAttribute(wavePos, 3))
    waveGeo.setAttribute('aWave', new THREE.Float32BufferAttribute(waveAttr, 3))
    waveGeo.setIndex(waveIdx)
    const waveMesh = new THREE.Mesh(
      waveGeo,
      new THREE.ShaderMaterial({
        uniforms: {
          ...this.uniforms,
          uWaveBaseY: { value: b.minY + Math.max(5, scaleH * 0.42) },
          uWaveAmp: { value: Math.max(5, scaleH * 0.58) },
          uMainAxis: { value: longAlongX ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1) },
          uCrossAxis: { value: longAlongX ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0) },
          uMainHalf: { value: mainHalf },
          uCrossHalf: { value: crossHalf + rim + 2.5 },
        },
        vertexShader: `
          attribute vec3 aWave;
          uniform vec2 uCenter, uViewSize;
          uniform vec3 uCamPos, uMainAxis, uCrossAxis;
          uniform float uClock, uWaveBaseY, uWaveAmp, uMainHalf, uCrossHalf;
          varying vec2 vBand;
          vec3 tracePt(float s, float signC, out float light) {
            float f = fract(s - 0.032 * uClock + 0.81) / 0.34;
            float pulse = smoothstep(0.0, 0.16, f) * (1.0 - smoothstep(0.78, 1.0, f));
            light = pulse * smoothstep(0.0, 0.05, s) * (1.0 - smoothstep(0.95, 1.0, s));
            float bend = 0.48 + 0.52 * sin(f * 10.2 - 0.88);
            vec3 base = vec3(uCenter.x, uWaveBaseY + pulse * uWaveAmp * (0.45 + 0.55 * bend), uCenter.y);
            return base + uMainAxis * ((2.0 * s - 1.0) * uMainHalf) + uCrossAxis * (signC * uCrossHalf);
          }
          void main() {
            float lum, lum2;
            vec3 a = tracePt(aWave.x, aWave.y, lum);
            vec3 b = tracePt(aWave.x + 0.002, aWave.y, lum2);
            vec4 p = projectionMatrix * modelViewMatrix * vec4(a, 1.0);
            vec4 q = projectionMatrix * modelViewMatrix * vec4(b, 1.0);
            vec2 tang = (q.xy / max(0.01, q.w) - p.xy / max(0.01, p.w)) * uViewSize;
            vec2 normal = vec2(-tang.y, tang.x) / max(0.001, length(tang));
            vec3 relCam = uCamPos - vec3(uCenter.x, 0.0, uCenter.y);
            float camSide = dot(relCam, uCrossAxis);
            float farSide = ((camSide >= 0.0) != (aWave.y >= 0.0)) ? 1.0 : 0.0;
            p.xy += normal * (9.0 / uViewSize) * aWave.z * p.w;
            vBand = vec2(aWave.z, lum * farSide);
            gl_Position = p;
          }
        `,
        fragmentShader: `
          varying vec2 vBand;
          void main() {
            float d = abs(vBand.x);
            float glow = exp(-d * 4.2);
            float core = exp(-d * d * 36.0);
            float alpha = vBand.y * 0.78 * (0.44 * glow + 0.76 * core) * (1.0 - d * d);
            if (alpha < 0.003) discard;
            gl_FragColor = vec4(mix(vec3(0.03, 0.58, 0.86), vec3(0.28, 1.0, 0.84), core), alpha);
          }
        `,
        ...additiveOpts,
      })
    )
    waveMesh.frustumCulled = false
    this.glowGroup.add(waveMesh)
    this.waveRibbonNode = waveMesh
  }

  /** 按语义分层构建屏幕等宽发光轮廓丝带 + 结构微光星点场（单 draw call + 支持 drawRange 无卡顿降级） */
  private rebuildAccents(visibleMeshes: readonly THREE.Mesh[], b: SandtableBounds): void {
    this.clearGroup(this.accentGroup)
    this.ribbonMesh = null
    this.ribbonTotalIndices = 0
    this.dotPoints = null
    this.dotTotalPoints = 0
    if (!visibleMeshes.length) return

    const maxSpan = Math.max(b.halfW, b.halfD) * 2
    const baseMinLen = Math.max(0.35, Math.min(1.5, maxSpan * 0.0022))

    // 1. 按工程语义分级归桶，确保主梁/钢板梁/铁路永远优先于地下桩基和零碎构件
    const buckets: Record<Exclude<SemanticBucket, 'skip'>, THREE.Mesh[]> = {
      superstructure: [],
      railway: [],
      substructure: [],
      context: [],
      pile: [],
    }
    for (const mesh of visibleMeshes) {
      const kind = classifyAccentMesh(mesh)
      if (kind === 'skip') continue
      buckets[kind].push(mesh)
    }

    const order: Array<{ kind: Exclude<SemanticBucket, 'skip'>; budget: number; minLen: number; dotRate: number }> = [
      { kind: 'superstructure', budget: 18000, minLen: baseMinLen, dotRate: 0.42 },
      { kind: 'railway', budget: 5000, minLen: Math.max(0.35, baseMinLen * 0.7), dotRate: 0.35 },
      { kind: 'substructure', budget: 10000, minLen: baseMinLen * 1.15, dotRate: 0.24 },
      { kind: 'context', budget: 2000, minLen: baseMinLen * 1.5, dotRate: 0.14 },
      { kind: 'pile', budget: 2500, minLen: Math.max(2.2, baseMinLen * 3.0), dotRate: 0.08 },
    ]

    const line: number[] = []
    const other: number[] = []
    const sides: number[] = []
    const colors: number[] = []
    const indices: number[] = []

    const dots: number[] = []
    const dotColors: number[] = []
    const seeds: number[] = []
    const seenPins = new Set<string>()
    const MAX_DOTS = 14000

    for (const plan of order) {
      const list = buckets[plan.kind]
      if (!list.length) continue
      const [cr, cg, cb] = BUCKET_COLOR[plan.kind]
      let used = 0
      const stepMesh = list.length > 160 && plan.kind === 'pile' ? 2 : 1

      for (let mi = 0; mi < list.length; mi += stepMesh) {
        if (used >= plan.budget) break
        const mesh = list[mi]!
        const segs = extractCreaseSegmentsFromGeometry(mesh.geometry, mesh.matrixWorld, plan.minLen, 0.86)
        for (const seg of segs) {
          if (used >= plan.budget) break
          const [ax, ay, az, bx, by, bz] = seg
          const baseIdx = line.length / 3
          line.push(ax, ay, az, ax, ay, az, bx, by, bz, bx, by, bz)
          other.push(bx, by, bz, bx, by, bz, ax, ay, az, ax, ay, az)
          sides.push(-1, 1, 2, -2)
          colors.push(cr, cg, cb, cr, cg, cb, cr, cg, cb, cr, cg, cb)
          indices.push(baseIdx, baseIdx + 1, baseIdx + 2, baseIdx + 1, baseIdx + 3, baseIdx + 2)
          used++

          if (dots.length / 3 < MAX_DOTS) {
            const len = Math.hypot(bx - ax, by - ay, bz - az)
            if (len > plan.minLen * 2.4) {
              const samplesOnEdge = plan.kind === 'superstructure' || plan.kind === 'railway' ? Math.min(4, Math.max(1, Math.floor(len / 8))) : 1
              for (let s = 0; s < samplesOnEdge; s++) {
                if (dots.length / 3 >= MAX_DOTS) break
                const hash =
                  Math.abs(Math.sin(Math.round(ax + s * 3.1) * 12.17 + Math.round(az) * 7.31 + Math.round(ay) * 3.13) * 915.71) %
                  1
                if (hash < plan.dotRate) {
                  const t = (s + 0.2 + 0.6 * hash) / samplesOnEdge
                  const px = ax + (bx - ax) * t
                  const py = ay + (by - ay) * t
                  const pz = az + (bz - az) * t
                  const key = `${Math.round(px * 0.45)}:${Math.round(py * 0.45)}:${Math.round(pz * 0.45)}`
                  if (!seenPins.has(key)) {
                    seenPins.add(key)
                    dots.push(px, py, pz)
                    dotColors.push(cr, cg, cb)
                    seeds.push(hash)
                  }
                }
              }
            }
          }
        }
      }
    }

    if (indices.length > 0) {
      const ribbonGeo = new THREE.BufferGeometry()
      ribbonGeo.setAttribute('position', new THREE.Float32BufferAttribute(line, 3))
      ribbonGeo.setAttribute('aOther', new THREE.Float32BufferAttribute(other, 3))
      ribbonGeo.setAttribute('aSide', new THREE.Float32BufferAttribute(sides, 1))
      ribbonGeo.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3))
      ribbonGeo.setIndex(indices)
      ribbonGeo.computeBoundingSphere()
      const ribbonMat = new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: RIBBON_VERT,
        fragmentShader: RIBBON_FRAG,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        side: THREE.DoubleSide,
        toneMapped: false,
      })
      const ribbonMesh = new THREE.Mesh(ribbonGeo, ribbonMat)
      ribbonMesh.frustumCulled = false
      this.accentGroup.add(ribbonMesh)
      this.ribbonMesh = ribbonMesh
      this.ribbonTotalIndices = indices.length
    }

    if (dots.length > 0) {
      const dotGeo = new THREE.BufferGeometry()
      dotGeo.setAttribute('position', new THREE.Float32BufferAttribute(dots, 3))
      dotGeo.setAttribute('aColor', new THREE.Float32BufferAttribute(dotColors, 3))
      dotGeo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 1))
      dotGeo.computeBoundingSphere()
      const dotMat = new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: ACCENT_DOT_VERT,
        fragmentShader: ACCENT_DOT_FRAG,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      })
      const dotPoints = new THREE.Points(dotGeo, dotMat)
      dotPoints.frustumCulled = false
      this.accentGroup.add(dotPoints)
      this.dotPoints = dotPoints
      this.dotTotalPoints = dots.length / 3
    }
  }

  /** 构建工程概况焦点 3D 高亮 + 节点全息投影抬升 & 体积光束 */
  private rebuildTourOverlay(meshById: ReadonlyMap<string, THREE.Mesh>, focus: TourFocusOptions): void {
    this.clearGroup(this.tourGroup)
    const targets: THREE.Mesh[] = []
    const focusBox = new THREE.Box3()
    for (const id of focus.focusIds) {
      const m = meshById.get(id)
      if (!m || !m.visible) continue
      targets.push(m)
      focusBox.expandByObject(m)
    }
    if (!targets.length || focusBox.isEmpty()) return

    // 1. 原位高亮轮廓层（柔和菲涅尔青绿/青蓝自发光叠加，不改原业务材质）
    const hlMat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: HIGHLIGHT_VERT,
      fragmentShader: HIGHLIGHT_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
      toneMapped: false,
    })

    for (const src of targets) {
      const copy = new THREE.Mesh(src.geometry.clone(), hlMat.clone())
      copy.matrixAutoUpdate = false
      copy.matrix.copy(src.matrixWorld)
      copy.matrixWorld.copy(src.matrixWorld)
      copy.renderOrder = 12
      copy.frustumCulled = false
      this.tourGroup.add(copy)
    }
    hlMat.dispose()

    // 2. 节点全息投影抬升 + 体积光束（严格受限于绑定章节且非粒子模式）
    if (!focus.hologram || this.mode === 'particle') return

    // 若同时选中了主桥构件与地面环境（如跨铁主桥 + 下方三条营业线），仅将主桥结构抬升为悬浮全息，
    // 下方铁路保留原位高亮对照，彻底避免 180m 铁路道床悬浮半空与主梁穿插遮挡！
    const structuralTargets = targets.filter((m) => {
      const layer = String(m.userData.layerId ?? '')
      const name = String(m.userData.objectName ?? m.name ?? '')
      return layer !== 'layer-context' && !/铁路|钢轨|道砟|接触网|护坡|航道|水体|道路/.test(name)
    })
    const holoTargets = structuralTargets.length > 0 ? structuralTargets : targets
    const holoBox = new THREE.Box3()
    for (const m of holoTargets) holoBox.expandByObject(m)

    const size = new THREE.Vector3()
    const center = new THREE.Vector3()
    holoBox.getSize(size)
    holoBox.getCenter(center)
    const lift =
      typeof focus.hologramLift === 'number' && Number.isFinite(focus.hologramLift)
        ? focus.hologramLift
        : Math.max(20, Math.min(46, Math.max(size.y * 1.4, 24)))

    // 核心：采用 NormalBlending + depthWrite:true + FrontSide，让全息玻璃实体拥有真实前后遮挡与三维明暗，
    // 在明亮白昼背景下也能清晰辨认每一片钢板梁、横联隔板、箱室腹板与桥面板细节！
    const holoMat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: HOLO_VERT,
      fragmentShader: HOLO_FRAG,
      transparent: true,
      depthWrite: true,
      depthTest: true,
      side: THREE.FrontSide,
      blending: THREE.NormalBlending,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
      toneMapped: false,
    })

    const holoGroup = new THREE.Group()
    holoGroup.position.set(0, lift, 0)
    const edgeColor = this.uniforms.uAccent.value.clone().lerp(new THREE.Color(0xe6fbff), 0.48)
    const edgeMat = new THREE.LineBasicMaterial({
      color: edgeColor,
      transparent: true,
      opacity: 0.86,
      depthTest: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    })
    for (const src of holoTargets) {
      const m = new THREE.Mesh(src.geometry.clone(), holoMat.clone())
      m.matrixAutoUpdate = false
      m.matrix.copy(src.matrixWorld)
      m.matrixWorld.copy(src.matrixWorld)
      m.renderOrder = 22
      m.frustumCulled = false
      holoGroup.add(m)

      const edges = new THREE.EdgesGeometry(src.geometry, 24)
      const wire = new THREE.LineSegments(edges, edgeMat.clone())
      wire.matrixAutoUpdate = false
      wire.matrix.copy(src.matrixWorld)
      wire.matrixWorld.copy(src.matrixWorld)
      wire.renderOrder = 23
      wire.frustumCulled = false
      holoGroup.add(wire)
    }
    holoMat.dispose()
    edgeMat.dispose()
    this.tourGroup.add(holoGroup)

    // 3. 克制清晰的垂直投影光帘（NormalBlending，不泛白遮挡下方实景结构）
    const padX = Math.max(1.2, size.x * 0.025)
    const padZ = Math.max(1.2, size.z * 0.025)
    const x0 = holoBox.min.x - padX
    const x1 = holoBox.max.x + padX
    const z0 = holoBox.min.z - padZ
    const z1 = holoBox.max.z + padZ
    const yBot = Math.max(this.bounds?.minY ?? 0, holoBox.min.y)
    const yTop = holoBox.min.y + lift + Math.min(2.5, size.y * 0.2)

    const beamCorners: Array<[number, number]> = [
      [x0, z0],
      [x1, z0],
      [x1, z1],
      [x0, z1],
    ]
    const bPos: number[] = []
    const bCoord: number[] = []
    const bIdx: number[] = []
    let accU = 0
    for (let i = 0; i < 4; i++) {
      const a = beamCorners[i]!
      const c = beamCorners[(i + 1) % 4]!
      const segU = Math.hypot(c[0] - a[0], c[1] - a[1]) / Math.max(1, size.x + size.z)
      const n = bPos.length / 3
      bPos.push(a[0], yBot, a[1], c[0], yBot, c[1], c[0], yTop, c[1], a[0], yTop, a[1])
      bCoord.push(accU, 0, accU + segU, 0, accU + segU, 1, accU, 1)
      bIdx.push(n, n + 1, n + 2, n, n + 2, n + 3)
      accU += segU
    }
    const beamGeo = new THREE.BufferGeometry()
    beamGeo.setAttribute('position', new THREE.Float32BufferAttribute(bPos, 3))
    beamGeo.setAttribute('aBeamCoord', new THREE.Float32BufferAttribute(bCoord, 2))
    beamGeo.setIndex(bIdx)
    const beamMat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: BEAM_VERT,
      fragmentShader: BEAM_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
      toneMapped: false,
    })
    const beam = new THREE.Mesh(beamGeo, beamMat)
    beam.renderOrder = 18
    beam.frustumCulled = false
    this.tourGroup.add(beam)
  }

  dispose(): void {
    this.clearGroup(this.baseGroup)
    this.clearGroup(this.rulerGroup)
    this.clearGroup(this.glowGroup)
    this.clearGroup(this.accentGroup)
    this.clearGroup(this.tourGroup)
    this.ribbonMesh = null
    this.dotPoints = null
    this.secondaryGlowNodes = []
    this.waveRibbonNode = null
    this.bounds = null
    this.accentSignature = ''
    this.tourSignature = ''
  }
}
