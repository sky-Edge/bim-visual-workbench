/**
 * 便道走线的环几何。
 *
 * 施工便道是一条有宽度的带状物，沿一条闭合折线（环）的中线铺设。
 * 这里的「环」是 XZ 平面上的 [x, z] 点列（场景向上轴是 Y，标高另给）。
 * 全部纯函数：点列进，分段结果出，不碰场景。
 */

import { SceneError } from '@bimvz/core-types'

/** 便道走线环：XZ 平面上的闭合折线点列，单位米 */
export type Ring2D = [number, number][]

/** 一条边对应的便道段 */
export interface RoadSegment {
  /** 边起点 [x, z] */
  from: [number, number]
  /** 边终点 [x, z] */
  to: [number, number]
  /** 边中点 [x, z] */
  mid: [number, number]
  /** 边长（米） */
  length: number
  /** 绕 Y 轴朝向（度）：便道 box 沿 +X 生长，转这个角度对齐边方向 */
  yawDeg: number
}

/** 一段待放置的便道（planRoad 的输出） */
export interface RoadSegmentPlan {
  /** 段中点世界坐标 [x, y, z] */
  position: [number, number, number]
  /** 绕 Y 轴朝向（度） */
  yawDeg: number
  /** 段长（米） */
  length: number
}

const EPS = 1e-9

/** 鞋带公式求有向面积：>0 逆时针、<0 顺时针 */
export function signedArea(ring: Ring2D): number {
  let s = 0
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i]
    const [x1, z1] = ring[(i + 1) % ring.length]
    s += x0 * z1 - x1 * z0
  }
  return s / 2
}

/**
 * 清洗点列成合法闭合环：
 * 1. 去掉相邻重复点；
 * 2. 去掉首尾重复点（闭合多段线的末点常与首点重合）；
 * 3. 校验至少 3 个不共线点（面积非零），否则抛 SceneError。
 */
export function closeRing(points: Ring2D): Ring2D {
  const deduped: Ring2D = []
  for (const p of points) {
    const last = deduped[deduped.length - 1]
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > EPS) deduped.push(p)
  }
  if (deduped.length > 2) {
    const a = deduped[0]
    const b = deduped[deduped.length - 1]
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) <= EPS) deduped.pop()
  }
  if (deduped.length < 3) {
    throw new SceneError('E_INVALID_ARGUMENT', 'ring needs at least 3 distinct points', {
      count: deduped.length,
    })
  }
  if (Math.abs(signedArea(deduped)) < 1e-6) {
    throw new SceneError('E_INVALID_ARGUMENT', 'ring is degenerate (zero area)', {
      count: deduped.length,
    })
  }
  return deduped
}

/** 把闭合环切成一条条边（首尾相连） */
export function ringSegments(ring: Ring2D): RoadSegment[] {
  const n = ring.length
  const out: RoadSegment[] = []
  for (let i = 0; i < n; i++) {
    const from = ring[i]
    const to = ring[(i + 1) % n]
    const dx = to[0] - from[0]
    const dz = to[1] - from[1]
    const length = Math.hypot(dx, dz)
    if (length < 1e-9) continue
    out.push({
      from,
      to,
      mid: [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2],
      length,
      // 右手系 Y-up 中 quatFromEulerDeg(yaw, 0, 0) 将 +X 映到 (cos yaw, 0, -sin yaw)，故取 atan2(-dz, dx)
      yawDeg: (Math.atan2(-dz, dx) * 180) / Math.PI,
    })
  }
  return out
}

export interface PlanRoadOptions {
  /** 底面标高（米），默认 0 */
  baseY?: number
  /**
   * 单段最大长度（米）。某条边超过它时沿线切分成若干段；
   * 0 或省略表示每条边整体一段。
   */
  segmentLength?: number
}

/**
 * 把闭合环规划成一段段待放置的便道（每段长度 = 边长或切分后长度）。
 * 纯函数，不碰场景，方便单测与预览。
 */
export function planRoad(ring: Ring2D, opts: PlanRoadOptions = {}): RoadSegmentPlan[] {
  const cleaned = closeRing(ring)
  const baseY = opts.baseY ?? 0
  const maxLen = opts.segmentLength ?? 0

  const out: RoadSegmentPlan[] = []
  for (const seg of ringSegments(cleaned)) {
    if (maxLen > 0 && seg.length > maxLen + EPS) {
      const count = Math.max(1, Math.ceil(seg.length / maxLen))
      const sub = seg.length / count
      for (let k = 0; k < count; k++) {
        const t = (k + 0.5) / count
        const mx = seg.from[0] + (seg.to[0] - seg.from[0]) * t
        const mz = seg.from[1] + (seg.to[1] - seg.from[1]) * t
        out.push({ position: [mx, baseY, mz], yawDeg: seg.yawDeg, length: sub })
      }
    } else {
      out.push({ position: [seg.mid[0], baseY, seg.mid[1]], yawDeg: seg.yawDeg, length: seg.length })
    }
  }
  return out
}

/** 环的周长（米），用于展示与校验 */
export function ringPerimeter(ring: Ring2D): number {
  return ringSegments(ring).reduce((sum, s) => sum + s.length, 0)
}
