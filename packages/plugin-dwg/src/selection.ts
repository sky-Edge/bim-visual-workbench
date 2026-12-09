/**
 * CAD 风格 2D 平面拾取与选区几何算法（纯函数，零外部依赖）：
 * - 矩形窗选（左→右蓝框：全包才选）与交叉窗选（右→左绿框：碰边即选）
 * - 自由套索 / 多边形选区（支持全包模式与碰边模式，适配斜桥与不规则承台/桩群）
 * - Ctrl 加选 / Shift 减选布尔运算
 */

import { shapeCenter } from './elevation.js'
import { pointInPolygon } from './triangulate.js'
import type { DrawShape, Drawing, Pt } from './types.js'

export type SelectionBoolOp = 'replace' | 'add' | 'subtract'

function cross2(a: Pt, b: Pt, c: Pt): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
}

function onSegment(p: Pt, a: Pt, b: Pt): boolean {
  return (
    p.x >= Math.min(a.x, b.x) - 1e-9 &&
    p.x <= Math.max(a.x, b.x) + 1e-9 &&
    p.y >= Math.min(a.y, b.y) - 1e-9 &&
    p.y <= Math.max(a.y, b.y) + 1e-9
  )
}

/** 两条二维线段是否相交（含端点与共线重叠） */
export function segmentsIntersect(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const d1 = cross2(a, b, c)
  const d2 = cross2(a, b, d)
  const d3 = cross2(c, d, a)
  const d4 = cross2(c, d, b)
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true
  }
  if (Math.abs(d1) < 1e-9 && onSegment(c, a, b)) return true
  if (Math.abs(d2) < 1e-9 && onSegment(d, a, b)) return true
  if (Math.abs(d3) < 1e-9 && onSegment(a, c, d)) return true
  if (Math.abs(d4) < 1e-9 && onSegment(b, c, d)) return true
  return false
}

function pointToSegmentDistSq(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lenSq = dx * dx + dy * dy
  if (lenSq <= 1e-12) {
    const px = p.x - a.x
    const py = p.y - a.y
    return px * px + py * py
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq))
  const projX = a.x + t * dx
  const projY = a.y + t * dy
  const ex = p.x - projX
  const ey = p.y - projY
  return ex * ex + ey * ey
}

function shapeHitsRectCrossing(s: DrawShape, minX: number, minY: number, maxX: number, maxY: number): boolean {
  if (s.bbox[2] < minX || s.bbox[0] > maxX || s.bbox[3] < minY || s.bbox[1] > maxY) return false

  if (s.kind === 'circle' && s.center && s.r !== undefined) {
    const clampedX = Math.max(minX, Math.min(maxX, s.center.x))
    const clampedY = Math.max(minY, Math.min(maxY, s.center.y))
    const dx = s.center.x - clampedX
    const dy = s.center.y - clampedY
    return dx * dx + dy * dy <= s.r * s.r + 1e-9
  }

  if (s.pts.length < 3) {
    const c = shapeCenter(s)
    return c.x >= minX && c.x <= maxX && c.y >= minY && c.y <= maxY
  }

  // 1. 任意顶点在矩形内
  for (const p of s.pts) {
    if (p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) return true
  }

  // 2. 矩形四角之一在多边形内
  const corners: Pt[] = [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ]
  for (const corner of corners) {
    if (pointInPolygon(corner, s.pts)) return true
  }

  // 3. 多边形边与矩形边相交
  for (let i = 0; i < s.pts.length; i++) {
    const a = s.pts[i]!
    const b = s.pts[(i + 1) % s.pts.length]!
    for (let j = 0; j < 4; j++) {
      if (segmentsIntersect(a, b, corners[j]!, corners[(j + 1) % 4]!)) return true
    }
  }
  return false
}

/**
 * CAD 矩形选择：
 * - `crossing = false`（左→右蓝实线窗选）：构件整个轮廓完全在矩形内才选中；
 * - `crossing = true`（右→左绿虚线交叉窗选）：构件任意部分碰到或位于矩形内即选中。
 */
export function selectShapesByRect(
  shapes: readonly DrawShape[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  crossing: boolean
): DrawShape[] {
  const minX = Math.min(x0, x1)
  const maxX = Math.max(x0, x1)
  const minY = Math.min(y0, y1)
  const maxY = Math.max(y0, y1)
  const out: DrawShape[] = []

  for (const s of shapes) {
    if (!crossing) {
      if (s.bbox[0] >= minX && s.bbox[2] <= maxX && s.bbox[1] >= minY && s.bbox[3] <= maxY) {
        out.push(s)
      }
    } else if (shapeHitsRectCrossing(s, minX, minY, maxX, maxY)) {
      out.push(s)
    }
  }
  return out
}

/**
 * CAD 自由套索 / 多边形选择（适配斜桥与不规则轮廓）：
 * - `crossing = false`（全包模式）：多边形构件全部顶点落在选区内、圆构件圆心及主体落在选区内才选中（紧贴圈桩基时绝不误选外圈大承台）；
 * - `crossing = true`（碰边模式）：构件任意顶点、圆心或边线与选区相交即选中。
 */
export function selectShapesByPolygon(
  shapes: readonly DrawShape[],
  polyPts: readonly Pt[],
  crossing: boolean
): DrawShape[] {
  if (polyPts.length < 3) return []
  const poly: Pt[] = [...polyPts]
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of poly) {
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }

  const out: DrawShape[] = []
  for (const s of shapes) {
    // 快速包围盒排斥
    if (s.bbox[2] < minX || s.bbox[0] > maxX || s.bbox[3] < minY || s.bbox[1] > maxY) continue

    if (!crossing) {
      if (s.kind === 'circle' && s.center && s.r !== undefined) {
        if (!pointInPolygon(s.center, poly)) continue
        // 要求圆的 4 个 0.7R 方向点也都在套索内（或套索包围盒包含该圆），防止小套索误选中巨型圆
        const d = s.r * 0.7
        const ok =
          pointInPolygon({ x: s.center.x + d, y: s.center.y }, poly) &&
          pointInPolygon({ x: s.center.x - d, y: s.center.y }, poly) &&
          pointInPolygon({ x: s.center.x, y: s.center.y + d }, poly) &&
          pointInPolygon({ x: s.center.x, y: s.center.y - d }, poly)
        if (ok) out.push(s)
      } else if (s.pts.length >= 3) {
        if (s.pts.every((pt) => pointInPolygon(pt, poly))) out.push(s)
      } else {
        if (pointInPolygon(shapeCenter(s), poly)) out.push(s)
      }
      continue
    }

    // crossing = true（碰边即选）
    if (s.kind === 'circle' && s.center && s.r !== undefined) {
      if (pointInPolygon(s.center, poly)) {
        out.push(s)
        continue
      }
      const rSq = s.r * s.r + 1e-9
      let hit = false
      for (let i = 0; i < poly.length; i++) {
        if (pointToSegmentDistSq(s.center, poly[i]!, poly[(i + 1) % poly.length]!) <= rSq) {
          hit = true
          break
        }
      }
      if (hit) out.push(s)
      continue
    }

    if (s.pts.length < 3) {
      if (pointInPolygon(shapeCenter(s), poly)) out.push(s)
      continue
    }

    let hit = false
    for (const p of s.pts) {
      if (pointInPolygon(p, poly)) {
        hit = true
        break
      }
    }
    if (!hit) {
      for (const p of poly) {
        if (pointInPolygon(p, s.pts)) {
          hit = true
          break
        }
      }
    }
    if (!hit) {
      outer: for (let i = 0; i < s.pts.length; i++) {
        const a = s.pts[i]!
        const b = s.pts[(i + 1) % s.pts.length]!
        for (let j = 0; j < poly.length; j++) {
          if (segmentsIntersect(a, b, poly[j]!, poly[(j + 1) % poly.length]!)) {
            hit = true
            break outer
          }
        }
      }
    }
    if (hit) out.push(s)
  }

  return out
}

/**
 * CAD 选区布尔合并：
 * - `replace`：替换当前选区
 * - `add`（Ctrl）：加选（合并去重）
 * - `subtract`（Shift）：减选（从当前选区移除）
 */
export function applySelectionOp(
  currentIds: readonly number[],
  hitIds: readonly number[],
  op: SelectionBoolOp
): number[] {
  if (op === 'replace') return Array.from(new Set(hitIds))
  if (op === 'add') return Array.from(new Set([...currentIds, ...hitIds]))
  const removeSet = new Set(hitIds)
  return currentIds.filter((id) => !removeSet.has(id))
}

/** 根据选定构件群的包围盒就近猜测原图上的墩号文字，用作手动划定墩位的默认名称 */
export function suggestPierLabelFromShapes(
  drawing: Drawing,
  shapes: readonly DrawShape[],
  fallbackIdx: number
): string {
  if (!shapes.length) return `${fallbackIdx}#墩`
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const s of shapes) {
    if (s.bbox[0] < x0) x0 = s.bbox[0]
    if (s.bbox[1] < y0) y0 = s.bbox[1]
    if (s.bbox[2] > x1) x1 = s.bbox[2]
    if (s.bbox[3] > y1) y1 = s.bbox[3]
  }
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  let bestText = ''
  let bestDist = Infinity
  for (const t of drawing.texts) {
    const txt = t.text.trim()
    if (!txt || txt.length > 14) continue
    if (!/^(?:[A-Z]?\d+#[墩台]?|\d+#|\d+[号]?[墩台]|P\d+|A\d+)$/i.test(txt)) continue
    if (t.at.x < x0 - 12 || t.at.x > x1 + 12 || t.at.y < y0 - 12 || t.at.y > y1 + 12) continue
    const d = Math.hypot(t.at.x - cx, t.at.y - cy)
    if (d < bestDist) {
      bestDist = d
      bestText = txt
    }
  }
  return bestText || `${fallbackIdx}#墩`
}
