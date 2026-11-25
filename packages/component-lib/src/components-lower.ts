/**
 * 下部结构七种：桩、承台、墩身、盖梁、桥台、扩大基础、支座。
 * 全部按「原点在底面中心、向 +Y 生长」的约定生成。
 */

import { SceneError, type GeometryData } from '@bimvz/core-types'
import { GeoBuilder } from './builder.js'

const need = (name: string, v: number): number => {
  if (!Number.isFinite(v) || v <= 0) {
    throw new SceneError('E_INVALID_ARGUMENT', `${name} must be positive`, { name, v })
  }
  return v
}

export interface PileParams {
  diameter: number
  length: number
  segments?: number
}
/** 桩：圆柱，桩底在 y=0 */
export function makePile(p: PileParams): GeometryData {
  const d = need('diameter', p.diameter)
  return new GeoBuilder().cylinder(d / 2, need('length', p.length), p.segments ?? 16).build()
}

export interface PileCapParams {
  width: number
  height: number
  depth: number
  /** 四角倒角尺寸，0 表示不倒角 */
  chamfer?: number
}
/** 承台：带倒角的长方体（桥梁承台四角都是斜的，方正一块看着像混凝土墩） */
export function makePileCap(p: PileCapParams): GeometryData {
  const w = need('width', p.width)
  const h = need('height', p.height)
  const d = need('depth', p.depth)
  const c = Math.max(0, Math.min(p.chamfer ?? Math.min(w, d) * 0.08, Math.min(w, d) / 2 - 0.01))
  const hw = w / 2
  const hd = d / 2
  const pts: [number, number][] = [
    [-hw + c, -hd],
    [hw - c, -hd],
    [hw, -hd + c],
    [hw, hd - c],
    [hw - c, hd],
    [-hw + c, hd],
    [-hw, hd - c],
    [-hw, -hd + c],
  ]
  return new GeoBuilder().prism(pts, h).build()
}

export interface PierShaftParams {
  width: number
  height: number
  depth: number
  /** 顶部收坡比例 0~0.4，墩身常见 1:40 收紧 */
  taperRatio?: number
}
/** 墩身：带收坡的方柱 */
export function makePierShaft(p: PierShaftParams): GeometryData {
  const w = need('width', p.width)
  const d = need('depth', p.depth)
  const h = need('height', p.height)
  const t = Math.max(0, Math.min(p.taperRatio ?? 0.12, 0.45))
  const b = new GeoBuilder()
  if (t < 1e-4) return b.box(w, h, d).build()
  // 用两段棱柱近似收坡：下半等截面，上半收窄
  const h1 = h * 0.5
  const w2 = w * (1 - t)
  const d2 = d * (1 - t)
  b.prism(
    [
      [-w / 2, -d / 2],
      [w / 2, -d / 2],
      [w / 2, d / 2],
      [-w / 2, d / 2],
    ],
    h1,
  )
  const pts2: [number, number][] = [
    [-w2 / 2, -d2 / 2],
    [w2 / 2, -d2 / 2],
    [w2 / 2, d2 / 2],
    [-w2 / 2, d2 / 2],
  ]
  b.prism(pts2, h - h1, 0, h1, 0)
  return b.build()
}

export interface PierCapParams {
  width: number
  height: number
  depth: number
  /** 梁端外挑长度，缺省 0 */
  overhang?: number
}
/** 盖梁：主体 + 两端略高的挡块 */
export function makePierCap(p: PierCapParams): GeometryData {
  const w = need('width', p.width)
  const h = need('height', p.height)
  const d = need('depth', p.depth)
  const oh = Math.max(0, p.overhang ?? 0)
  const b = new GeoBuilder().box(w, h, d)
  if (oh > 0) {
    // 两端挡块，防止梁体横向滑移
    b.box(oh, h * 0.18, d, -w / 2 + oh / 2, h, 0)
    b.box(oh, h * 0.18, d, w / 2 - oh / 2, h, 0)
  }
  return b.build()
}

export interface AbutmentParams {
  width: number
  height: number
  depth: number
  /** 背墙高度，占 height 的比例 */
  backWallRatio?: number
}
/** 桥台：台身 + 背后挡墙 */
export function makeAbutment(p: AbutmentParams): GeometryData {
  const w = need('width', p.width)
  const h = need('height', p.height)
  const d = need('depth', p.depth)
  const r = Math.max(0.05, Math.min(p.backWallRatio ?? 0.25, 0.8))
  return new GeoBuilder()
    .box(w, h, d)
    .box(w, h * r, d * 0.3, 0, h, -d * 0.35)
    .build()
}

export interface FootingParams {
  width: number
  height: number
  depth: number
  /** 阶梯层数，默认 2 */
  steps?: number
}
/** 扩大基础：两级台阶 */
export function makeFooting(p: FootingParams): GeometryData {
  const w = need('width', p.width)
  const h = need('height', p.height)
  const d = need('depth', p.depth)
  const steps = Math.max(1, Math.min(3, Math.round(p.steps ?? 2)))
  const b = new GeoBuilder()
  const sh = h / steps
  for (let i = 0; i < steps; i++) {
    const k = 1 - i * 0.18
    b.box(w * k, sh, d * k, 0, i * sh, 0)
  }
  return b.build()
}

export interface BearingParams {
  width: number
  height: number
  depth: number
}
/** 支座：上下钢板夹橡胶块 */
export function makeBearing(p: BearingParams): GeometryData {
  const w = need('width', p.width)
  const h = need('height', p.height)
  const d = need('depth', p.depth)
  const plate = h * 0.18
  return new GeoBuilder()
    .box(w * 1.25, plate, d * 1.25, 0, 0, 0)
    .box(w, h - plate * 2, d, 0, plate, 0)
    .box(w * 1.25, plate, d * 1.25, 0, h - plate, 0)
    .build()
}
