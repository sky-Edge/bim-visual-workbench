/**
 * 单位归一。
 *
 * 图纸里的数字没有单位。同样是 6000，可能是 6000 mm（6 米），也可能是 6000 m（6 公里）。
 * 猜错就是 1000 倍的差别，模型要么小得看不见，要么撑爆相机远平面。
 *
 * 所以：解析时只给「三种单位下的尺寸」和「猜测」，由界面让用户确认，
 * 确认后调这里把整张图缩放到米。
 */

import type { Drawing, UnitChoice } from './types.js'
import { UNIT_SCALE } from './types.js'

/**
 * 按选定单位把图纸缩放到米。已经是米时原样返回。
 * 长度 × s，面积 × s²，字号 × s。
 */
export function normalizeUnits(d: Drawing, unit: UnitChoice): Drawing {
  const s = UNIT_SCALE[unit]
  if (Math.abs(s - 1) < 1e-12) {
    return d.guess.unit === unit ? d : { ...d, guess: { unit, reason: d.guess.reason } }
  }

  const p = (q: { x: number; y: number }): { x: number; y: number } => ({ x: q.x * s, y: q.y * s })
  const bb = (b: [number, number, number, number]): [number, number, number, number] => [
    b[0] * s,
    b[1] * s,
    b[2] * s,
    b[3] * s,
  ]

  const core = bb(d.core)
  const w = core[2] - core[0]
  const h = core[3] - core[1]

  return {
    ...d,
    bbox: bb(d.bbox),
    core,
    shapes: d.shapes.map((sh) => ({
      ...sh,
      pts: sh.pts.map(p),
      ...(sh.holes ? { holes: sh.holes.map((h) => h.map(p)) } : {}),
      ...(sh.center ? { center: p(sh.center) } : {}),
      ...(sh.r !== undefined ? { r: sh.r * s } : {}),
      // 面积按平方缩放 —— 漏了这条，后面按面积判断"是不是填充图案"会全错
      area: sh.area * s * s,
      bbox: bb(sh.bbox),
    })),
    opens: d.opens.map((o) => ({ ...o, pts: o.pts.map(p) })),
    points: d.points.map((pt) => ({ ...pt, at: p(pt.at) })),
    texts: d.texts.map((t) => ({ ...t, at: p(t.at), h: t.h * s })),
    layers: d.layers.map((l) => ({
      ...l,
      bbox: l.bbox ? bb(l.bbox) : null,
      // 尺寸样本也要缩，否则建议引擎给出的高度还是旧单位
      ...(l.polySizes ? { polySizes: l.polySizes.map(([a, e]) => [a * s * s, e * s] as [number, number]) } : {}),
      ...(l.radii ? { radii: l.radii.map((r) => r * s) } : {}),
    })),
    // 归一后三种解释都指向同一个结果：现在的米
    sizeM: {
      m: { w, h },
      mm: { w, h },
      cm: { w, h },
    },
    guess: { unit, reason: `用户选定「${unit}」，已缩放到米` },
  }
}

/** 三种单位下这张图会多大 —— 直接喂给界面做单位选择器 */
export function unitOptions(d: Drawing): { unit: UnitChoice; widthM: number; heightM: number; plausible: boolean }[] {
  return (['m', 'mm', 'cm'] as UnitChoice[]).map((u) => {
    const v = d.sizeM[u]
    // 常规工点：几米到几公里。小于 1 米或大于 20 公里都不像
    const plausible = v.w >= 1 && v.w <= 20000 && v.h >= 1 && v.h <= 20000
    return { unit: u, widthM: v.w, heightM: v.h, plausible }
  })
}
