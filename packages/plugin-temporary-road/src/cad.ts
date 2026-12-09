/**
 * CAD 图纸 → 便道走线环。
 *
 * 复用 @bimvz/plugin-dwg 的读图能力：闭合轮廓（含圆）、散线串接成环，
 * 全部转成 XZ 平面的走线点列，交给 buildRoads 铺便道。
 *
 * 图纸坐标 (x, y) 映射到场景 (x, z=-y)：图纸 y 向上，世界 -z 向前，
 * 与 plugin-dwg 的 buildScene 一致。
 */

import { SceneError, type SceneApi } from '@bimvz/core-types'
import {
  chainOpens,
  normalizeUnits,
  type Drawing,
  type DrawShape,
  type UnitChoice,
} from '@bimvz/plugin-dwg'
import type { Ring2D } from './ring.js'
import { buildRoads, type BuildRoadsOptions, type BuildRoadsResult } from './road.js'

export interface DrawingRing {
  /** 走线点列（XZ 平面 [x, z]，米） */
  points: Ring2D
  /** 来源图层名 */
  label: string
  /** 轮廓面积（平方米） */
  area: number
  /** 来源：闭合轮廓 / 散线串接 / 圆 */
  source: 'closed' | 'chained' | 'circle'
}

export interface RingsFromDrawingOptions {
  /** 只取这些图层；省略取全部 */
  layers?: string[]
  /** 最小轮廓面积（平方米），过滤噪声 */
  minArea?: number
  /** 最大轮廓面积（平方米），过滤整个场地的大轮廓 */
  maxArea?: number
  /** 最小长边（米），过滤碎线拼出的小环 */
  minEdge?: number
  /** 是否把散线串接成环，默认 true */
  chainOpens?: boolean
  /** 散线串接的端点吸附容差（米），默认 0.05 */
  chainTolerance?: number
}

function polyToRing(s: DrawShape): Ring2D {
  // 0 - y 而非 -y，避免 y=0 时得到 -0（场景坐标里无意义，还会干扰相等比较）
  return s.pts.map((p) => [p.x, 0 - p.y] as [number, number])
}

function circleToRing(s: DrawShape): Ring2D {
  const cx = s.center ? s.center.x : (s.bbox[0] + s.bbox[2]) / 2
  const cy = s.center ? s.center.y : (s.bbox[1] + s.bbox[3]) / 2
  const r = s.r ?? Math.max(0.1, (s.bbox[2] - s.bbox[0]) / 2)
  const N = 32
  const pts: Ring2D = []
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2
    pts.push([cx + r * Math.cos(a), 0 - (cy + r * Math.sin(a))])
  }
  return pts
}

/**
 * 从一张（建议已归一到米制的）图纸里提取便道走线环。
 * 闭合轮廓、圆、散线串接成的环都会被提取，按图层标记来源。
 */
export function ringsFromDrawing(d: Drawing, opts: RingsFromDrawingOptions = {}): DrawingRing[] {
  const layerSet = opts.layers && opts.layers.length ? new Set(opts.layers) : null
  const minArea = opts.minArea ?? 0
  const maxArea = opts.maxArea ?? Infinity
  const minEdge = opts.minEdge ?? 0

  let work = d
  if (opts.chainOpens !== false && d.opens.length) {
    work = chainOpens(d, {
      tolerance: opts.chainTolerance ?? 0.05,
      ...(layerSet ? { layers: layerSet } : {}),
    }).drawing
  }

  const out: DrawingRing[] = []
  for (const s of work.shapes) {
    if (layerSet && !layerSet.has(s.layer)) continue
    if (!(s.area >= minArea) || !(s.area <= maxArea)) continue
    const longEdge = Math.max(s.bbox[2] - s.bbox[0], s.bbox[3] - s.bbox[1])
    if (longEdge < minEdge) continue

    if (s.kind === 'circle') {
      out.push({ points: circleToRing(s), label: s.layer, area: s.area, source: 'circle' })
    } else if (s.pts.length >= 3) {
      out.push({
        points: polyToRing(s),
        label: s.layer,
        area: s.area,
        source: s.fromChain ? 'chained' : 'closed',
      })
    }
  }
  return out
}

export interface BuildRoadFromDrawingOptions extends BuildRoadsOptions {
  /** 图纸单位；省略则按 drawing.guess.unit 归一 */
  unit?: UnitChoice
  /** 只取这些图层 */
  layers?: string[]
  /** 最小 / 最大轮廓面积（平方米） */
  minArea?: number
  maxArea?: number
  /** 最小长边（米） */
  minEdge?: number
  /** 散线串接容差（米） */
  chainTolerance?: number
}

/**
 * 从 CAD 图纸一步铺便道：归一单位 → 串散线 → 提取环 → buildRoads。
 * 需要「读文件」的步骤由调用方用 readDrawing（file:read 能力）完成，
 * 这里只接收已解析的 Drawing。
 */
export function buildRoadFromDrawing(api: SceneApi, d: Drawing, opts: BuildRoadFromDrawingOptions = {}): BuildRoadsResult {
  const unit = opts.unit ?? d.guess.unit
  const norm = normalizeUnits(d, unit)
  const rings = ringsFromDrawing(norm, opts).map((r) => ({ points: r.points, label: r.label }))
  if (!rings.length) {
    throw new SceneError('E_INVALID_ARGUMENT', 'no road ring extracted from drawing', {
      file: d.fileName,
      layers: opts.layers ?? [],
    })
  }
  return buildRoads(api, rings, {
    ...opts,
    groupName: opts.groupName ?? `施工便道-${d.fileName}`,
  })
}
