/**
 * 十种圆润写实施工机械部件原语。
 *
 * 统一坐标约定：
 * - +Z 为车头 / 作业主方向，+Y 向上，原点位于底面水平中心（minY ≈ 0），
 *   仅 tireWheel 的 part='rim' 与轮轴保持同心（cy = outerRadius），方便与 part='tire' 同坐标直接拼装；
 *   taperedBoom 根部底面在原点并沿 +Z 延伸至 +length，便于绕根部铰点俯仰旋转。
 * - 全部纯函数 + 纯标量参数，输出平滑法线与连续比例 UV 的封闭正体积 GeometryData。
 */

import { SceneError, type GeometryData } from '@bimvz/core-types'
import { GeoBuilder, filletPolygon2D, type Axis3 } from './builder.js'

type Vec2 = [number, number]
type Vec3 = [number, number, number]

function posNum(name: string, v: number, allowZero = false): number {
  if (!Number.isFinite(v)) {
    throw new SceneError('E_INVALID_ARGUMENT', `${name} must be finite`, { name, v })
  }
  if (allowZero ? v < 0 : v <= 0) {
    throw new SceneError('E_INVALID_ARGUMENT', `${name} must be positive`, { name, v })
  }
  return v
}

function clampSeg(n: number | undefined, fallback: number, min = 2, max = 64): number {
  if (n === undefined || !Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.round(n)))
}

function validAxis(a: string | undefined): Axis3 {
  if (a === 'x' || a === 'y' || a === 'z') return a
  return 'y'
}

// ============================================================================
// 1. roundedBox：12 棱 8 角全圆角长方体（底面中心原点）
// ============================================================================
export interface RoundedBoxParams {
  width?: number
  height?: number
  depth?: number
  radius?: number
  segments?: number
}

export function makeRoundedBox(p: RoundedBoxParams = {}): GeometryData {
  const w = posNum('width', p.width ?? 1)
  const h = posNum('height', p.height ?? 1)
  const d = posNum('depth', p.depth ?? 1)
  const rawR = posNum('radius', p.radius ?? 0.12, true)
  const r = Math.min(rawR, Math.min(w, h, d) * 0.45)
  const seg = clampSeg(p.segments, 4, 1, 12)
  return new GeoBuilder().addRoundedBox(0, h / 2, 0, w, h, d, r, seg).build()
}

// ============================================================================
// 2. chamferCylinder：端面倒圆光滑圆柱（支持三轴，底面贴 Y=0）
// ============================================================================
export interface ChamferCylinderParams {
  radiusTop?: number
  radiusBottom?: number
  height?: number
  bevel?: number
  radialSegments?: number
  axis?: Axis3
}

export function makeChamferCylinder(p: ChamferCylinderParams = {}): GeometryData {
  const rt = posNum('radiusTop', p.radiusTop ?? 0.5, true)
  const rb = posNum('radiusBottom', p.radiusBottom ?? 0.5, true)
  if (rt <= 1e-6 && rb <= 1e-6) {
    throw new SceneError('E_INVALID_ARGUMENT', 'radiusTop and radiusBottom cannot both be zero', { rt, rb })
  }
  const h = posNum('height', p.height ?? 1)
  const bevel = posNum('bevel', p.bevel ?? 0.06, true)
  const seg = clampSeg(p.radialSegments, 24, 8, 64)
  const axis = validAxis(p.axis)
  const cy = axis === 'y' ? h / 2 : Math.max(rt, rb)
  return new GeoBuilder().addChamferCylinder(0, cy, 0, rt, rb, h, bevel, seg, axis).build()
}

// ============================================================================
// 3. tireWheel：真实鼓包橡胶工程轮胎 + 凹陷钢轮毂（轴沿 X，底面贴 Y=0）
// ============================================================================
export interface TireWheelParams {
  outerRadius?: number
  width?: number
  rimRadius?: number
  radialSegments?: number
  part?: 'tire' | 'rim' | 'both'
}

export function makeTireWheel(p: TireWheelParams = {}): GeometryData {
  const R = posNum('outerRadius', p.outerRadius ?? 0.58)
  const w = posNum('width', p.width ?? 0.36)
  const rRimRaw = posNum('rimRadius', p.rimRadius ?? 0.28)
  if (rRimRaw >= R * 0.92) {
    throw new SceneError('E_INVALID_ARGUMENT', 'rimRadius must be smaller than outerRadius', {
      rimRadius: rRimRaw,
      outerRadius: R,
    })
  }
  const rRim = rRimRaw
  const seg = clampSeg(p.radialSegments, 28, 12, 64)
  const part = p.part === 'tire' || p.part === 'rim' || p.part === 'both' ? p.part : 'both'

  const b = new GeoBuilder()
  const hw = w / 2
  const cy = R
  const secH = R - rRim

  if (part === 'tire' || part === 'both') {
    // 闭合鼓包工程轮胎断面（(r, x) 平面逆时针 CCW，外法线严格朝外）
    const tireProfile: Array<[number, number]> = [
      [rRim * 0.985, -hw * 0.7],
      [rRim + secH * 0.14, -hw * 0.78],
      [rRim + secH * 0.34, -hw * 0.95],
      [rRim + secH * 0.56, -hw * 1.0],
      [rRim + secH * 0.78, -hw * 0.96],
      [rRim + secH * 0.92, -hw * 0.85],
      [rRim + secH * 0.985, -hw * 0.68],
      [R * 0.998, -hw * 0.34],
      [R, 0],
      [R * 0.998, hw * 0.34],
      [rRim + secH * 0.985, hw * 0.68],
      [rRim + secH * 0.92, hw * 0.85],
      [rRim + secH * 0.78, hw * 0.96],
      [rRim + secH * 0.56, hw * 1.0],
      [rRim + secH * 0.34, hw * 0.95],
      [rRim + secH * 0.14, hw * 0.78],
      [rRim * 0.985, hw * 0.7],
      [rRim * 0.985, -hw * 0.7],
    ]
    b.addLathe(0, cy, 0, tireProfile, seg, 'x', false)
  }

  if (part === 'rim' || part === 'both') {
    // 内凹深盘钢制轮辋 + 凸起中心轴头（沿 X 轴对称）
    const rimProfile: Array<[number, number]> = [
      [0, -hw * 0.56],
      [rRim * 0.32, -hw * 0.56],
      [rRim * 0.36, -hw * 0.51],
      [rRim * 0.38, -hw * 0.36],
      [rRim * 0.76, -hw * 0.34],
      [rRim * 0.88, -hw * 0.52],
      [rRim * 0.96, -hw * 0.7],
      [rRim * 1.02, -hw * 0.72],
      [rRim * 1.02, -hw * 0.66],
      [rRim * 0.99, -hw * 0.6],
      [rRim * 0.99, hw * 0.6],
      [rRim * 1.02, hw * 0.66],
      [rRim * 1.02, hw * 0.72],
      [rRim * 0.96, hw * 0.7],
      [rRim * 0.88, hw * 0.52],
      [rRim * 0.76, hw * 0.34],
      [rRim * 0.38, hw * 0.36],
      [rRim * 0.36, hw * 0.51],
      [rRim * 0.32, hw * 0.56],
      [0, hw * 0.56],
    ]
    b.addLathe(0, cy, 0, rimProfile, seg, 'x', false)

    // 两侧各 6 颗轮毂螺栓细节
    const boltCircleR = rRim * 0.57
    const boltR = Math.max(0.012, rRim * 0.08)
    const boltH = Math.max(0.02, hw * 0.16)
    const boltX = hw * 0.42
    for (let i = 0; i < 6; i++) {
      const ang = (i * Math.PI) / 3
      const by = cy + Math.cos(ang) * boltCircleR
      const bz = Math.sin(ang) * boltCircleR
      b.addChamferCylinder(-boltX, by, bz, boltR, boltR, boltH, boltR * 0.25, 8, 'x')
      b.addChamferCylinder(boltX, by, bz, boltR, boltR, boltH, boltR * 0.25, 8, 'x')
    }
  }

  return b.build()
}

// ============================================================================
// 4. crawlerTrack：跑道形圆头履带（沿 Z 展开，宽沿 X，高沿 Y，底面贴 Y=0）
// ============================================================================
export interface CrawlerTrackParams {
  length?: number
  width?: number
  height?: number
  bevel?: number
  segments?: number
}

export function makeCrawlerTrack(p: CrawlerTrackParams = {}): GeometryData {
  const L = posNum('length', p.length ?? 4.0)
  const w = posNum('width', p.width ?? 0.6)
  const h = posNum('height', p.height ?? 0.85)
  const bevel = posNum('bevel', p.bevel ?? 0.06, true)
  const seg = clampSeg(p.segments, 16, 6, 40)

  const R = h / 2
  const span = Math.max(0.04, L - h)
  const halfSpan = span / 2

  // XZ/YZ 侧剖面跑道轮廓 [z, y]（CCW，底面严格贴 y=0，顶面 y=h）
  const stadium: Vec2[] = []
  // 前半圆（+Z 端，角度 -π/2 → +π/2）
  for (let i = 0; i <= seg; i++) {
    const ang = -Math.PI / 2 + (i / seg) * Math.PI
    stadium.push([halfSpan + Math.cos(ang) * R, R + Math.sin(ang) * R])
  }
  // 后半圆（-Z 端，角度 +π/2 → +3π/2）
  for (let i = 0; i <= seg; i++) {
    const ang = Math.PI / 2 + (i / seg) * Math.PI
    stadium.push([-halfSpan + Math.cos(ang) * R, R + Math.sin(ang) * R])
  }

  const b = new GeoBuilder()
  const beltW = w * 0.94
  const effBevel = Math.min(bevel, beltW * 0.32, h * 0.2)
  b.addBevelExtrude(0, 0, 0, stadium, beltW, effBevel, 'x', 3)

  // 中央支重轮护梁（微微凸出至全宽 w，增加真实履带侧影层次）
  const frameLen = Math.max(0.08, span * 0.92)
  const frameH = h * 0.42
  b.addRoundedBox(0, h * 0.48, 0, w, frameH, frameLen, Math.min(effBevel, frameH * 0.25), 3)

  // 前引导轮 & 后驱动链轮轴头
  const hubR = R * 0.56
  const hubBevel = Math.min(effBevel * 0.75, w * 0.12, hubR * 0.3)
  b.addChamferCylinder(0, R, halfSpan, hubR, hubR, w, hubBevel, 16, 'x')
  b.addChamferCylinder(0, R, -halfSpan, hubR, hubR, w, hubBevel, 16, 'x')

  return b.build()
}

// ============================================================================
// 5. cabShell：流线斜坡前挡驾驶室壳体（朝向 +Z，底面贴 Y=0）
// ============================================================================
export interface CabShellParams {
  width?: number
  height?: number
  depth?: number
  roofDepth?: number
  frontSlope?: number
  radius?: number
  segments?: number
}

export function makeCabShell(p: CabShellParams = {}): GeometryData {
  const w = posNum('width', p.width ?? 1.1)
  const h = posNum('height', p.height ?? 1.65)
  const d = posNum('depth', p.depth ?? 1.8)
  const roofDepthRaw = posNum('roofDepth', p.roofDepth ?? 1.25)
  const frontSlopeRaw = posNum('frontSlope', p.frontSlope ?? 0.35, true)
  const rawR = posNum('radius', p.radius ?? 0.12, true)
  const seg = clampSeg(p.segments, 4, 2, 12)

  const hd = d / 2
  const fs = Math.min(d * 0.55, frontSlopeRaw)
  const rd = Math.min(d * 0.95, Math.max(d * 0.25, roofDepthRaw))
  const zFrontTop = hd - fs
  const zRearTop = Math.max(-hd, zFrontTop - rd)
  const beltY = h * 0.34

  // 驾驶室侧剖面 [z, y]（CCW）：底部平整、前下护板、后倾风挡、弧形车顶、略微收窄的后窗
  const rawProfile: Vec2[] = [
    [-hd, 0],
    [hd, 0],
    [hd, beltY],
    [zFrontTop, h],
    [zRearTop, h],
  ]

  const r = Math.min(rawR, w * 0.36, h * 0.24, d * 0.22)
  const profile = filletPolygon2D(rawProfile, r, seg)
  return new GeoBuilder().addBevelExtrude(0, 0, 0, profile, w, r, 'x', seg).build()
}

// ============================================================================
// 6. curvedCounterweight：尾部大圆弧流线铸铁配重（向 -Z 弧形鼓出，底面贴 Y=0）
// ============================================================================
export interface CurvedCounterweightParams {
  width?: number
  height?: number
  depth?: number
  curveBulge?: number
  bevel?: number
  segments?: number
}

export function makeCurvedCounterweight(p: CurvedCounterweightParams = {}): GeometryData {
  const w = posNum('width', p.width ?? 2.6)
  const h = posNum('height', p.height ?? 1.15)
  const d = posNum('depth', p.depth ?? 1.1)
  const bulgeRaw = posNum('curveBulge', p.curveBulge ?? 0.45, true)
  const bevelRaw = posNum('bevel', p.bevel ?? 0.1, true)
  const seg = clampSeg(p.segments, 18, 6, 48)

  const hw = w / 2
  const hd = d / 2
  const bulge = Math.max(0.04, Math.min(bulgeRaw, d * 0.85))
  const zArcStart = -hd + bulge
  const frontFillet = Math.min(w * 0.08, Math.max(0.02, (d - bulge) * 0.42), 0.14)

  // 俯视轮廓 [x, z]：前方平直贴合机架（左右前角略倒圆），后方椭圆大弧包覆至 -d/2
  const outline: Vec2[] = []
  const cornerSteps = 3
  // 右前角圆弧 (+hw - r, +hd) -> (+hw, +hd - r)
  for (let i = 0; i <= cornerSteps; i++) {
    const ang = Math.PI / 2 - (i / cornerSteps) * (Math.PI / 2)
    outline.push([hw - frontFillet + Math.cos(ang) * frontFillet, hd - frontFillet + Math.sin(ang) * frontFillet])
  }
  // 后方大圆弧 (+hw, zArcStart) 经 (0, -hd) 至 (-hw, zArcStart)
  for (let i = 0; i <= seg; i++) {
    const theta = (i / seg) * Math.PI
    outline.push([hw * Math.cos(theta), zArcStart - bulge * Math.sin(theta)])
  }
  // 左前角圆弧 (-hw, +hd - r) -> (-hw + r, +hd)
  for (let i = 0; i <= cornerSteps; i++) {
    const ang = Math.PI - (i / cornerSteps) * (Math.PI / 2)
    outline.push([-hw + frontFillet + Math.cos(ang) * frontFillet, hd - frontFillet + Math.sin(ang) * frontFillet])
  }

  const effBevel = Math.min(bevelRaw, h * 0.38, d * 0.28)
  return new GeoBuilder().addBevelExtrude(0, h / 2, 0, outline, h, effBevel, 'y', 3).build()
}

// ============================================================================
// 7. mixerDrum：搅拌车梨形圆滑双锥滚筒（轴沿 Z，底面贴 Y=0）
// ============================================================================
export interface MixerDrumParams {
  length?: number
  maxRadius?: number
  frontRadius?: number
  rearRadius?: number
  radialSegments?: number
}

export function makeMixerDrum(p: MixerDrumParams = {}): GeometryData {
  const L = posNum('length', p.length ?? 5.2)
  const maxR = posNum('maxRadius', p.maxRadius ?? 1.12)
  const frontR = Math.min(maxR * 0.92, posNum('frontRadius', p.frontRadius ?? 0.62))
  const rearR = Math.min(maxR * 0.92, posNum('rearRadius', p.rearRadius ?? 0.52))
  const seg = clampSeg(p.radialSegments, 28, 12, 64)

  const hl = L / 2
  const lipR = Math.min(maxR, rearR * 1.05)

  // 梨形搅拌滚筒截面 [radius, z]，从 -L/2（后卸料口）到 +L/2（前驱动法兰）
  // 后口内凹喉道 + 卷边加强环 → 光滑后锥 → 饱满圆腹 → 平滑前锥 → 前法兰封头
  const profile: Array<[number, number]> = [
    [0, -hl + L * 0.045],
    [rearR * 0.74, -hl + L * 0.045],
    [rearR * 0.82, -hl],
    [rearR * 0.98, -hl],
    [lipR, -hl + L * 0.022],
    [rearR * 1.01, -hl + L * 0.05],
    [rearR + (maxR - rearR) * 0.24, -hl + L * 0.14],
    [rearR + (maxR - rearR) * 0.54, -hl + L * 0.25],
    [rearR + (maxR - rearR) * 0.8, -hl + L * 0.36],
    [maxR * 0.97, -hl + L * 0.45],
    [maxR, -hl + L * 0.53],
    [maxR, -hl + L * 0.63],
    [maxR * 0.965, -hl + L * 0.72],
    [frontR + (maxR - frontR) * 0.68, -hl + L * 0.8],
    [frontR + (maxR - frontR) * 0.32, -hl + L * 0.89],
    [frontR * 1.02, -hl + L * 0.955],
    [frontR * 0.96, -hl + L * 0.985],
    [frontR * 0.78, hl],
    [0, hl],
  ]

  return new GeoBuilder().addLathe(0, maxR, 0, profile, seg, 'z', false).build()
}

// ============================================================================
// 8. excavatorBucket：圆弧曲面铲斗/挖斗/推土铲（底面贴 Y=0）
// ============================================================================
export interface ExcavatorBucketParams {
  width?: number
  height?: number
  depth?: number
  teeth?: number
  style?: 'excavator' | 'loader' | 'dozer'
}

export function makeExcavatorBucket(p: ExcavatorBucketParams = {}): GeometryData {
  const w = posNum('width', p.width ?? 1.2)
  const h = posNum('height', p.height ?? 0.95)
  const d = posNum('depth', p.depth ?? 1.1)
  const teeth = Math.max(0, Math.min(12, Math.round(p.teeth ?? 5)))
  const style =
    p.style === 'excavator' || p.style === 'loader' || p.style === 'dozer' ? p.style : 'excavator'

  const b = new GeoBuilder()
  const shellT = Math.max(0.04, Math.min(h, d) * 0.068)
  const cheekT = Math.max(0.04, w * 0.055)
  const halfT = shellT / 2
  const toothLen = teeth > 0 ? Math.min(d * 0.22, Math.max(0.1, h * 0.2)) : 0

  if (style === 'excavator') {
    // 挖斗：C 形圆弧背板 + 底部平直切刃
    const lipZ = d * 0.5 - toothLen
    const spine: Vec2[] = [
      [d * 0.08, h - halfT],
      [-d * 0.22, h * 0.92],
      [-d * 0.44, h * 0.72],
      [-d * 0.47, h * 0.44],
      [-d * 0.36, h * 0.18],
      [-d * 0.14, halfT],
      [lipZ, halfT],
    ]
    const shellPoly = shiftOutlineToZeroY(buildCurvedPlate2D(spine, shellT))
    b.addBevelExtrude(0, 0, 0, shellPoly, w, Math.min(0.02, shellT * 0.28), 'x', 2)

    // 两侧弧形护板
    const cheekRaw: Vec2[] = [
      [d * 0.08, h],
      [-d * 0.24, h * 0.93],
      [-d * 0.48, h * 0.72],
      [-d * 0.49, h * 0.44],
      [-d * 0.37, h * 0.16],
      [-d * 0.14, 0],
      [lipZ, 0],
      [lipZ * 0.78, h * 0.24],
      [d * 0.14, h * 0.78],
    ]
    const cheekPoly = shiftOutlineToZeroY(filletPolygon2D(cheekRaw, Math.min(0.06, d * 0.06), 2))
    const cheekX = w / 2 - cheekT / 2
    b.addBevelExtrude(-cheekX, 0, 0, cheekPoly, cheekT, cheekT * 0.25, 'x', 2)
    b.addBevelExtrude(cheekX, 0, 0, cheekPoly, cheekT, cheekT * 0.25, 'x', 2)

    // 顶部双耳挂接板（连接斗杆与连杆销轴）
    const earW = Math.max(0.05, w * 0.065)
    const earH = h * 0.22
    const earZ = -d * 0.08
    const earOffset = Math.min(w * 0.22, w * 0.5 - cheekT - earW)
    if (earOffset > earW) {
      b.addRoundedBox(-earOffset, h - earH * 0.25, earZ, earW, earH, d * 0.34, earW * 0.3, 2)
      b.addRoundedBox(earOffset, h - earH * 0.25, earZ, earW, earH, d * 0.34, earW * 0.3, 2)
    }

    if (teeth > 0) {
      addBucketTeeth(b, w - cheekT * 2.2, lipZ, toothLen, shellT * 1.15, teeth)
    }
  } else if (style === 'loader') {
    // 装载机铲斗：宽浅流畅弧背 + 长底铲板
    const lipZ = d * 0.5 - toothLen
    const spine: Vec2[] = [
      [-d * 0.16, h - halfT],
      [-d * 0.36, h * 0.84],
      [-d * 0.47, h * 0.52],
      [-d * 0.4, h * 0.18],
      [-d * 0.16, halfT],
      [lipZ, halfT],
    ]
    const shellPoly = shiftOutlineToZeroY(buildCurvedPlate2D(spine, shellT))
    b.addBevelExtrude(0, 0, 0, shellPoly, w, Math.min(0.02, shellT * 0.28), 'x', 2)

    const cheekRaw: Vec2[] = [
      [-d * 0.16, h],
      [-d * 0.38, h * 0.84],
      [-d * 0.49, h * 0.52],
      [-d * 0.41, h * 0.16],
      [-d * 0.16, 0],
      [lipZ, 0],
      [lipZ * 0.6, h * 0.32],
      [-d * 0.02, h * 0.86],
    ]
    const cheekPoly = shiftOutlineToZeroY(filletPolygon2D(cheekRaw, Math.min(0.05, d * 0.05), 2))
    const cheekX = w / 2 - cheekT / 2
    b.addBevelExtrude(-cheekX, 0, 0, cheekPoly, cheekT, cheekT * 0.25, 'x', 2)
    b.addBevelExtrude(cheekX, 0, 0, cheekPoly, cheekT, cheekT * 0.25, 'x', 2)

    if (teeth > 0) {
      addBucketTeeth(b, w - cheekT * 2.2, lipZ, toothLen, shellT * 1.1, teeth)
    }
  } else {
    // 推土铲（dozer）：深内凹 S 形弧面推土板 + 两侧前探端翼 + 后部加强箱梁
    const lipZ = d * 0.28 - toothLen * 0.4
    const spine: Vec2[] = [
      [-d * 0.02, h - halfT],
      [-d * 0.24, h * 0.82],
      [-d * 0.34, h * 0.5],
      [-d * 0.22, h * 0.2],
      [lipZ, halfT],
    ]
    const bladePoly = shiftOutlineToZeroY(buildCurvedPlate2D(spine, shellT))
    b.addBevelExtrude(0, 0, 0, bladePoly, w, Math.min(0.025, shellT * 0.3), 'x', 2)

    // 两侧微前倾推土翼板
    const wingRaw: Vec2[] = [
      [d * 0.04, h * 0.96],
      [-d * 0.28, h * 0.8],
      [-d * 0.38, h * 0.48],
      [-d * 0.24, h * 0.14],
      [lipZ + d * 0.06, 0],
      [lipZ + d * 0.12, h * 0.26],
      [d * 0.08, h * 0.72],
    ]
    const wingPoly = shiftOutlineToZeroY(filletPolygon2D(wingRaw, Math.min(0.04, d * 0.04), 2))
    const wingX = w / 2 - cheekT / 2
    b.addBevelExtrude(-wingX, 0, 0, wingPoly, cheekT, cheekT * 0.25, 'x', 2)
    b.addBevelExtrude(wingX, 0, 0, wingPoly, cheekT, cheekT * 0.25, 'x', 2)

    // 后部加强推梁
    const ribD = Math.max(0.08, d * 0.24)
    const ribH = Math.max(0.12, h * 0.28)
    b.addRoundedBox(0, h * 0.36, -d * 0.36, w * 0.84, ribH, ribD, Math.min(0.04, ribD * 0.25), 2)

    if (teeth > 0) {
      addBucketTeeth(b, w - cheekT * 2.2, lipZ, Math.max(0.08, toothLen), shellT * 1.05, teeth)
    }
  }

  return b.build()
}

function addBucketTeeth(
  b: GeoBuilder,
  usableW: number,
  lipZ: number,
  toothLen: number,
  toothH: number,
  count: number,
): void {
  const toothRBot = Math.min(toothH * 0.48, usableW / Math.max(2, count * 2.4))
  const toothRTop = toothRBot * 0.28
  const cy = toothRBot
  const cz = lipZ + toothLen * 0.46
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0.5 : i / (count - 1)
    const x = -usableW * 0.46 + t * usableW * 0.92
    b.addChamferCylinder(x, cy, cz, toothRTop, toothRBot, toothLen, toothRTop * 0.5, 10, 'z')
  }
}

/** 将 2D 开放弧线骨架偏移为带圆弧端头的闭合厚壁轮廓（[z, y]） */
function buildCurvedPlate2D(spine: Vec2[], thickness: number, capSeg = 3): Vec2[] {
  const m = spine.length
  const halfT = thickness / 2
  const normals: Vec2[] = new Array(m)

  for (let i = 0; i < m; i++) {
    const prev = spine[Math.max(0, i - 1)]
    const next = spine[Math.min(m - 1, i + 1)]
    const tx = next[0] - prev[0]
    const ty = next[1] - prev[1]
    const len = Math.hypot(tx, ty) || 1
    // 左侧法线 (-ty, tx)
    normals[i] = [-ty / len, tx / len]
  }

  const out: Vec2[] = []
  // 正侧外壁
  for (let i = 0; i < m; i++) {
    out.push([spine[i][0] + normals[i][0] * halfT, spine[i][1] + normals[i][1] * halfT])
  }
  // 末端圆弧封头
  const endPt = spine[m - 1]
  const endN = normals[m - 1]
  const endAng0 = Math.atan2(endN[1], endN[0])
  for (let k = 1; k < capSeg; k++) {
    const ang = endAng0 - (k / capSeg) * Math.PI
    out.push([endPt[0] + Math.cos(ang) * halfT, endPt[1] + Math.sin(ang) * halfT])
  }
  // 负侧内壁（反向回来）
  for (let i = m - 1; i >= 0; i--) {
    out.push([spine[i][0] - normals[i][0] * halfT, spine[i][1] - normals[i][1] * halfT])
  }
  // 始端圆弧封头
  const startPt = spine[0]
  const startN = normals[0]
  const startAng0 = Math.atan2(-startN[1], -startN[0])
  for (let k = 1; k < capSeg; k++) {
    const ang = startAng0 - (k / capSeg) * Math.PI
    out.push([startPt[0] + Math.cos(ang) * halfT, startPt[1] + Math.sin(ang) * halfT])
  }
  return out
}

function shiftOutlineToZeroY(poly: Vec2[]): Vec2[] {
  let minY = Infinity
  for (const p of poly) {
    if (p[1] < minY) minY = p[1]
  }
  if (!Number.isFinite(minY) || Math.abs(minY) < 1e-9) return poly
  return poly.map(([z, y]) => [z, y - minY])
}

// ============================================================================
// 9. taperedBoom：圆角变截面吊臂/动臂/泵臂（沿 +Z 延伸，根部底面在原点）
// ============================================================================
export interface TaperedBoomParams {
  length?: number
  rootWidth?: number
  rootHeight?: number
  tipWidth?: number
  tipHeight?: number
  radius?: number
  arch?: number
}

export function makeTaperedBoom(p: TaperedBoomParams = {}): GeometryData {
  const L = posNum('length', p.length ?? 5.0)
  const rw = posNum('rootWidth', p.rootWidth ?? 0.55)
  const rh = posNum('rootHeight', p.rootHeight ?? 0.68)
  const tw = posNum('tipWidth', p.tipWidth ?? 0.34)
  const th = posNum('tipHeight', p.tipHeight ?? 0.42)
  const rawR = posNum('radius', p.radius ?? 0.07, true)
  const arch = Number.isFinite(p.arch ?? 0) ? (p.arch ?? 0) : 0

  const cornerSeg = 3
  const ringPts = 4 * (cornerSeg + 1)
  const bodySteps = Math.abs(arch) > 1e-4 ? 20 : 8
  const capBevelSteps = 3
  const capBevel = Math.min(rawR, Math.min(rw, rh, tw, th) * 0.32, L * 0.08)

  // 生成单位化圆角矩形截面模板（按角度均匀分布在 4 个圆角上）
  const sampleRoundedRect = (w: number, h: number, r: number): { pts: Vec2[]; nor: Vec2[]; arc: number[] } => {
    const hw = w / 2
    const hh = h / 2
    const rad = Math.max(1e-4, Math.min(r, hw * 0.88, hh * 0.88))
    const ix = hw - rad
    const iy = hh - rad
    const corners: Array<{ cx: number; cy: number; a0: number }> = [
      { cx: ix, cy: -iy, a0: -Math.PI / 2 }, // 右下
      { cx: ix, cy: iy, a0: 0 }, // 右上
      { cx: -ix, cy: iy, a0: Math.PI / 2 }, // 左上
      { cx: -ix, cy: -iy, a0: Math.PI }, // 左下
    ]
    const pts: Vec2[] = []
    const nor: Vec2[] = []
    for (const c of corners) {
      for (let k = 0; k <= cornerSeg; k++) {
        const ang = c.a0 + (k / cornerSeg) * (Math.PI / 2)
        const ca = Math.cos(ang)
        const sa = Math.sin(ang)
        pts.push([c.cx + ca * rad, c.cy + sa * rad])
        nor.push([ca, sa])
      }
    }
    const arc: number[] = new Array(pts.length + 1)
    arc[0] = 0
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]
      const nb = pts[(i + 1) % pts.length]
      arc[i + 1] = arc[i] + Math.hypot(nb[0] - a[0], nb[1] - a[1])
    }
    return { pts, nor, arc }
  }

  const archAt = (s: number): number => {
    if (Math.abs(arch) < 1e-6) return 0
    const clamped = Math.max(0, Math.min(1, s))
    return arch * Math.sin(Math.PI * Math.pow(clamped, 0.85))
  }

  interface BoomStation {
    z: number
    cy: number
    w: number
    h: number
    r: number
    nzBias: number // 端面倒角时的轴向法线分量
    n2Scale: number
  }
  const stations: BoomStation[] = []

  const pushBodyStation = (z: number, inset: number, nzBias: number, n2Scale: number): void => {
    const s = Math.max(0, Math.min(1, z / L))
    const wBase = rw + (tw - rw) * s
    const hBase = rh + (th - rh) * s
    const wEff = Math.max(0.01, wBase - inset * 2)
    const hEff = Math.max(0.01, hBase - inset * 2)
    const rEff = Math.max(0.004, Math.min(rawR, Math.min(wEff, hEff) * 0.42))
    stations.push({
      z,
      cy: archAt(s),
      w: wEff,
      h: hEff,
      r: rEff,
      nzBias,
      n2Scale,
    })
  }

  // 根部圆角端面倒角
  if (capBevel > 1e-4) {
    for (let k = 0; k < capBevelSteps; k++) {
      const phi = (k / capBevelSteps) * (Math.PI / 2)
      const z = capBevel * (1 - Math.cos(phi))
      const inset = capBevel * (1 - Math.sin(phi))
      pushBodyStation(z, inset, -Math.cos(phi), Math.sin(phi))
    }
  }

  // 主体变截面（含可选向上弓弧）
  const zStart = capBevel > 1e-4 ? capBevel : 0
  const zEnd = capBevel > 1e-4 ? L - capBevel : L
  for (let k = 0; k <= bodySteps; k++) {
    const z = zStart + ((zEnd - zStart) * k) / bodySteps
    pushBodyStation(z, 0, 0, 1)
  }

  // 端部圆角端面倒角
  if (capBevel > 1e-4) {
    for (let k = 1; k <= capBevelSteps; k++) {
      const phi = (k / capBevelSteps) * (Math.PI / 2)
      const z = L - capBevel * (1 - Math.sin(phi))
      const inset = capBevel * (1 - Math.cos(phi))
      pushBodyStation(z, inset, Math.sin(phi), Math.cos(phi))
    }
  }

  // 平移全部站点使实际几何最低点严格贴合 Y = 0
  let actualMinY = Infinity
  for (const st of stations) {
    const bot = st.cy - st.h / 2
    if (bot < actualMinY) actualMinY = bot
  }
  const yShift = -actualMinY
  for (const st of stations) st.cy += yShift

  // 采样每个站点的 3D 环顶点
  const stCount = stations.length
  const ringData = stations.map((st) => sampleRoundedRect(st.w, st.h, st.r))
  const posGrid: Vec3[][] = stations.map((st, si) =>
    ringData[si].pts.map(([lx, ly]) => [lx, st.cy + ly, st.z]),
  )

  const b = new GeoBuilder()
  const vGrid: number[][] = new Array(stCount)

  for (let si = 0; si < stCount; si++) {
    const st = stations[si]
    const rd = ringData[si]
    const row: number[] = new Array(ringPts + 1)
    for (let i = 0; i <= ringPts; i++) {
      const idx = i % ringPts
      const p3 = posGrid[si][idx]
      let nx: number
      let ny: number
      let nz: number

      if (Math.abs(st.nzBias) > 1e-4) {
        // 端面倒角环使用解析混合法线
        nx = rd.nor[idx][0] * st.n2Scale
        ny = rd.nor[idx][1] * st.n2Scale
        nz = st.nzBias
      } else {
        // 主体放样环按相邻站点切线叉积计算精确平滑外法线
        const siPrev = Math.max(0, si - 1)
        const siNext = Math.min(stCount - 1, si + 1)
        const pPrev = posGrid[siPrev][idx]
        const pNext = posGrid[siNext][idx]
        const szx = pNext[0] - pPrev[0]
        const szy = pNext[1] - pPrev[1]
        const szz = pNext[2] - pPrev[2]
        // 环向切线：由外法线 (nrx, nry) 旋转 +90° 得 (-nry, nrx, 0)
        const rtx = -rd.nor[idx][1]
        const rty = rd.nor[idx][0]
        nx = rty * szz
        ny = -rtx * szz
        nz = rtx * szy - rty * szx
      }
      row[i] = b.pushVertex(p3[0], p3[1], p3[2], nx, ny, nz, rd.arc[i], st.z)
    }
    vGrid[si] = row
  }

  for (let si = 0; si < stCount - 1; si++) {
    for (let i = 0; i < ringPts; i++) {
      b.pushQuadIdx(vGrid[si][i], vGrid[si][i + 1], vGrid[si + 1][i + 1], vGrid[si + 1][i])
    }
  }

  // 根部端盖（z = 0，法线 -Z）
  const st0 = stations[0]
  const rootCenter = b.pushVertex(0, st0.cy, st0.z, 0, 0, -1, 0, 0)
  const rootRim: number[] = new Array(ringPts)
  for (let i = 0; i < ringPts; i++) {
    const p3 = posGrid[0][i]
    rootRim[i] = b.pushVertex(p3[0], p3[1], p3[2], 0, 0, -1, p3[0], p3[1])
  }
  for (let i = 0; i < ringPts; i++) {
    b.pushTriIdx(rootCenter, rootRim[(i + 1) % ringPts], rootRim[i])
  }

  // 端部端盖（z = L，法线 +Z）
  const stL = stations[stCount - 1]
  const tipCenter = b.pushVertex(0, stL.cy, stL.z, 0, 0, 1, 0, 0)
  const tipRim: number[] = new Array(ringPts)
  for (let i = 0; i < ringPts; i++) {
    const p3 = posGrid[stCount - 1][i]
    tipRim[i] = b.pushVertex(p3[0], p3[1], p3[2], 0, 0, 1, p3[0], p3[1])
  }
  for (let i = 0; i < ringPts; i++) {
    b.pushTriIdx(tipCenter, tipRim[i], tipRim[(i + 1) % ringPts])
  }

  return b.build()
}

// ============================================================================
// 10. curvedHood：流线斜坡发动机罩 / 重卡圆润车头（朝向 +Z，底面贴 Y=0）
// ============================================================================
export interface CurvedHoodParams {
  width?: number
  height?: number
  depth?: number
  noseDrop?: number
  radius?: number
  segments?: number
}

export function makeCurvedHood(p: CurvedHoodParams = {}): GeometryData {
  const w = posNum('width', p.width ?? 2.3)
  const h = posNum('height', p.height ?? 1.35)
  const d = posNum('depth', p.depth ?? 2.1)
  const noseDropRaw = posNum('noseDrop', p.noseDrop ?? 0.28, true)
  const rawR = posNum('radius', p.radius ?? 0.16, true)
  const seg = clampSeg(p.segments, 4, 2, 12)

  const hd = d / 2
  const drop = Math.min(noseDropRaw, h * 0.65)
  const noseY = Math.max(h * 0.22, h - drop)

  // 机舱罩/车头侧剖面 [z, y]（CCW）：后部饱满至高点 h，顶部前倾流线过渡，前端柔和下压 noseDrop
  const rawProfile: Vec2[] = [
    [-hd, 0],
    [hd, 0],
    [hd, noseY],
    [hd * 0.34, h - drop * 0.14],
    [-hd, h],
  ]

  const r = Math.min(rawR, w * 0.36, h * 0.3, d * 0.26)
  const profile = filletPolygon2D(rawProfile, r, seg)
  return new GeoBuilder().addBevelExtrude(0, 0, 0, profile, w, r, 'x', seg).build()
}
