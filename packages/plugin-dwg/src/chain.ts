/**
 * 散线串接成环：把未闭合折线/直线按端点容差拼合成闭合轮廓。
 *
 * 真实工程图纸（如挡块、盖梁）里经常用几十条 LINE / 未闭合 LWPOLYLINE 围出轮廓。
 * 原则：能闭合的串接成 fromChain=true 的轮廓；串不闭的留在 opens 里并如实统计，绝不硬凑。
 */

import { cleanRing, signedArea } from './triangulate.js'
import type { DrawOpen, DrawShape, Drawing, Pt } from './types.js'

export interface ChainOptions {
  /** 端点吸附容差（与图纸当前单位一致，米制建议 0.02~0.08），默认 0.05 */
  tolerance?: number
  /** 只串接这些图层；省略则处理全部图层 */
  layers?: Iterable<string>
  /** 最小有效轮廓面积，避免拼出极小噪声环，默认 1e-4 */
  minArea?: number
}

export interface ChainResult {
  drawing: Drawing
  /** 各层新串接出的闭合轮廓数 */
  chainedByLayer: Record<string, number>
  /** 新串接总数 */
  chainedTotal: number
  /** 仍未闭合的散线数 */
  remainingOpens: number
}

function dist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function bboxOf(pts: Pt[]): [number, number, number, number] {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of pts) {
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  return [minX, minY, maxX, maxY]
}

/** 清理连续重复点，保留至少 2 个有效点 */
function simplifyOpen(pts: Pt[], tol: number): Pt[] {
  const out: Pt[] = []
  for (const p of pts) {
    const last = out[out.length - 1]
    if (last && dist(last, p) < tol * 0.1) continue
    out.push(p)
  }
  return out
}

/**
 * 对同一图层内的一组未闭合折线进行端点串接。
 * 返回新闭合的轮廓点集 + 仍未闭合的散线。
 */
function chainLayerOpens(
  opens: DrawOpen[],
  tol: number,
  minArea: number,
): { closed: Pt[][]; remaining: DrawOpen[] } {
  const pool: { src: DrawOpen; pts: Pt[] }[] = []
  for (const o of opens) {
    const pts = simplifyOpen(o.pts, tol)
    if (pts.length < 2) continue
    pool.push({ src: o, pts })
  }

  const used = new Array<boolean>(pool.length).fill(false)
  const closed: Pt[][] = []
  const remaining: DrawOpen[] = []

  for (let i = 0; i < pool.length; i++) {
    if (used[i]) continue
    used[i] = true
    const chain: Pt[] = [...pool[i].pts]
    const mergedIndices: number[] = [i]

    // 如果单条折线本身已经接近闭合，直接成环
    const isClosedNow = (): boolean => chain.length >= 3 && dist(chain[0], chain[chain.length - 1]) <= tol

    let grew = true
    while (grew && !isClosedNow()) {
      grew = false
      const head = chain[0]
      const tail = chain[chain.length - 1]

      let bestIdx = -1
      let bestDist = tol
      let bestMode: 'tail-start' | 'tail-end' | 'head-end' | 'head-start' = 'tail-start'

      for (let j = 0; j < pool.length; j++) {
        if (used[j]) continue
        const cand = pool[j].pts
        const cStart = cand[0]
        const cEnd = cand[cand.length - 1]

        const dTS = dist(tail, cStart)
        if (dTS <= bestDist) {
          bestDist = dTS
          bestIdx = j
          bestMode = 'tail-start'
        }
        const dTE = dist(tail, cEnd)
        if (dTE <= bestDist) {
          bestDist = dTE
          bestIdx = j
          bestMode = 'tail-end'
        }
        const dHE = dist(head, cEnd)
        if (dHE <= bestDist) {
          bestDist = dHE
          bestIdx = j
          bestMode = 'head-end'
        }
        const dHS = dist(head, cStart)
        if (dHS <= bestDist) {
          bestDist = dHS
          bestIdx = j
          bestMode = 'head-start'
        }
      }

      if (bestIdx >= 0) {
        used[bestIdx] = true
        mergedIndices.push(bestIdx)
        const cand = pool[bestIdx].pts
        if (bestMode === 'tail-start') {
          chain.push(...cand.slice(1))
        } else if (bestMode === 'tail-end') {
          chain.push(...[...cand].reverse().slice(1))
        } else if (bestMode === 'head-end') {
          chain.unshift(...cand.slice(0, -1))
        } else {
          chain.unshift(...[...cand].reverse().slice(0, -1))
        }
        grew = true
      }
    }

    if (isClosedNow()) {
      const ring = cleanRing(chain, Math.min(tol * 0.25, 1e-4))
      const area = Math.abs(signedArea(ring))
      if (ring.length >= 3 && area >= minArea) {
        closed.push(ring)
        continue
      }
    }

    // 未闭合或退化：原样放回剩余散线，不丢原始数据也不硬凑
    for (const idx of mergedIndices) remaining.push(pool[idx].src)
  }

  return { closed, remaining }
}

/**
 * 串接图纸中的未闭合散线，返回包含新闭合轮廓的新 Drawing。
 * 建议在 normalizeUnits 之后（米制下）调用，使 tolerance 语义稳定。
 */
export function chainOpens(d: Drawing, opts: ChainOptions = {}): ChainResult {
  const tol = opts.tolerance ?? 0.05
  const minArea = opts.minArea ?? 1e-4
  const filter = opts.layers ? new Set(opts.layers) : null

  const byLayer = new Map<string, DrawOpen[]>()
  const untouchedOpens: DrawOpen[] = []
  for (const o of d.opens) {
    if (filter && !filter.has(o.layer)) {
      untouchedOpens.push(o)
      continue
    }
    const arr = byLayer.get(o.layer) ?? []
    arr.push(o)
    byLayer.set(o.layer, arr)
  }

  let nextId = d.shapes.reduce((m, s) => Math.max(m, s.id), 0) + 1
  const addedShapes: DrawShape[] = []
  const remainingOpens: DrawOpen[] = [...untouchedOpens]
  const chainedByLayer: Record<string, number> = {}
  const addedSizesByLayer = new Map<string, [number, number][]>()

  for (const [layer, list] of byLayer) {
    const { closed, remaining } = chainLayerOpens(list, tol, minArea)
    remainingOpens.push(...remaining)
    if (!closed.length) continue
    chainedByLayer[layer] = closed.length
    const sizes: [number, number][] = []
    for (const ring of closed) {
      const area = Math.abs(signedArea(ring))
      const bbox = bboxOf(ring)
      const longEdge = Math.max(bbox[2] - bbox[0], bbox[3] - bbox[1])
      sizes.push([area, longEdge])
      addedShapes.push({
        id: nextId++,
        layer,
        kind: 'poly',
        pts: ring,
        area,
        bbox,
        fromChain: true,
      })
    }
    addedSizesByLayer.set(layer, sizes)
  }

  if (!addedShapes.length) {
    return {
      drawing: d,
      chainedByLayer: {},
      chainedTotal: 0,
      remainingOpens: d.opens.length,
    }
  }

  const layers = d.layers.map((l) => {
    const add = chainedByLayer[l.name]
    if (!add) return l
    const extraSizes = addedSizesByLayer.get(l.name) ?? []
    return {
      ...l,
      closedPolys: l.closedPolys + add,
      polySizes: [...(l.polySizes ?? []), ...extraSizes].slice(0, 400),
    }
  })

  return {
    drawing: {
      ...d,
      shapes: [...d.shapes, ...addedShapes],
      opens: remainingOpens,
      layers,
    },
    chainedByLayer,
    chainedTotal: addedShapes.length,
    remainingOpens: remainingOpens.length,
  }
}
