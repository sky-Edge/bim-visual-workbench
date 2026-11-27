/**
 * 图纸 → 场景对象。
 *
 * 两种表达：
 * - 能识别的（桩按直径分档）用参数化构件 —— 以后能在属性面板里改参数
 * - 认不出的用挤出几何 —— 保真，但不可参数化
 *
 * 整批一个事务，撤销一次全退。
 */

import {
  boundsSize,
  type ComponentKind,
  type ComponentRef,
  type GeometryData,
  type ObjectId,
  type SceneApi,
} from '@bimvz/core-types'
import { extrudeShape } from './extrude.js'
import type { DrawShape, Drawing, Pt } from './types.js'

export interface LayerPlan {
  layer: string
  /** 整层跳过 */
  ignore?: boolean
  /** 翻成参数化构件；给了这个就不走挤出 */
  component?: {
    kind: ComponentKind
    /** 按轮廓算参数，比如桩的 diameter 取自圆半径 */
    params: (s: DrawShape) => Record<string, number>
  }
  /** 挤出高度（米）；负值向下。不填用 plan 的默认值 */
  height?: number
  /** 底面标高（米） */
  baseY?: number
}

export interface MassingPlan {
  /** 逐层说明 */
  layers: LayerPlan[]
  /** 没列出来的层怎么办，默认忽略（安全） */
  unmapped?: 'ignore' | 'extrude'
  /** 未映射层挤出时的高度 */
  defaultHeight?: number
  /** 是否自动排除填充图案，默认 true */
  dropHatch?: boolean
  /** 世界坐标原点（recenter 用的），记进对象的 userData 以便还原 */
  origin: Pt
}

export interface MassingIssue {
  layer: string
  reason: string
  count: number
}

export interface MassingResult {
  objects: ObjectId[]
  byLayer: Record<string, number>
  /** 试过但没生成的（退化轮廓、空几何） */
  skipped: number
  issues: MassingIssue[]
  /** 生成耗时 */
  ms: number
}

/** 给未映射的层一个兜底高度：按层内轮廓的中位边长估 */
function guessHeight(shapes: DrawShape[]): number {
  if (!shapes.length) return 1
  const edges = shapes.map((s) => Math.sqrt(Math.max(0, s.area))).sort((a, b) => a - b)
  const med = edges[Math.floor(edges.length / 2)]
  return Math.max(0.3, Math.min(12, med))
}

export function buildScene(api: SceneApi, d: Drawing, plan: MassingPlan): MassingResult {
  const t0 = Date.now()
  const byLayer: Record<string, number> = {}
  const issues: MassingIssue[] = []
  const objects: ObjectId[] = []
  let skipped = 0

  const layerPlans = new Map(plan.layers.map((l) => [l.layer, l]))
  const groups = new Map<string, DrawShape[]>()
  for (const s of d.shapes) {
    const arr = groups.get(s.layer) ?? []
    arr.push(s)
    groups.set(s.layer, arr)
  }

  const defaultMat = api.getDocument().settings.defaultMaterialId

  api.transaction(`翻模 ${d.fileName}`, () => {
    for (const [layer, shapes] of groups) {
      const lp = layerPlans.get(layer)
      if (lp?.ignore) continue
      if (!lp && (plan.unmapped ?? 'ignore') === 'ignore') continue

      const height = lp?.height ?? plan.defaultHeight ?? guessHeight(shapes)
      const baseY = lp?.baseY ?? 0
      let made = 0
      let localSkip = 0

      for (let i = 0; i < shapes.length; i++) {
        const s = shapes[i]
        let component: ComponentRef | undefined
        let geometry: GeometryData | null = null
        let geometryKey: string | undefined

        if (lp?.component) {
          component = { kind: lp.component.kind, params: lp.component.params(s) }
        } else {
          geometry = extrudeShape(s, { height, baseY })
          if (!geometry) {
            localSkip++
            continue
          }
          geometryKey = `dwg:${d.fileName}:${layer}:${s.id}`
          api.registerImportedGeometry(geometryKey, geometry)
        }

        // 图纸 y 向上，世界 -z 向前：位置取轮廓中心
        const cx = s.center ? s.center.x : (s.bbox[0] + s.bbox[2]) / 2
        const cy = s.center ? s.center.y : (s.bbox[1] + s.bbox[3]) / 2

        const id = api.createObject({
          name: `${layer}-${i + 1}`,
          kind: 'mesh',
          transform: {
            // 挤出的几何已经带绝对坐标，对象放在原点即可；
            // 参数化构件是"底面中心"原点，要挪到轮廓位置
            position: component ? [cx, baseY, -cy] : [0, 0, 0],
          },
          ...(component ? { component } : {}),
          ...(geometryKey ? { importedGeometryKey: geometryKey } : {}),
          ...(defaultMat ? { materialId: defaultMat } : {}),
          tags: ['dwg', layer],
          userData: { source: 'dwg', layer, origin: plan.origin },
        })
        objects.push(id)
        made++
      }

      if (made) byLayer[layer] = made
      skipped += localSkip
      if (localSkip) {
        issues.push({ layer, reason: '轮廓退化（面积过小或点数不足）', count: localSkip })
      }
    }
  })

  return { objects, byLayer, skipped, issues, ms: Date.now() - t0 }
}

/**
 * 生成一份默认映射：按图层名猜。
 *
 * 只说得出把握大的：桩基、承台、墩柱、垫层、钢板桩。
 * 猜不出的不给默认，让调用方（或界面上的用户）决定。
 */
export function defaultPlans(d: Drawing): LayerPlan[] {
  const out: LayerPlan[] = []
  for (const l of d.layers) {
    const n = l.name
    if (/桩基|桩位$/.test(n) && l.circles > 0) {
      out.push({
        layer: n,
        component: {
          kind: 'pile',
          // 圆半径 → 直径，取整到 5 cm：图纸里有 0.7501 这种误差，
          // 不取整会出现"1.5m / 1.5002m"两个档位的假象
          params: (s) => ({
            diameter: Math.round(Math.max(0.3, (s.r ?? 0.75) * 2) * 20) / 20,
            length: 12,
          }),
        },
        baseY: -12,
      })
    } else if (/角点|轴线/.test(n)) {
      // 角点标记、轴线：和主体重复表达，翻了会重影
      out.push({ layer: n, ignore: true })
    } else if (/承台垫层/.test(n)) {
      out.push({ layer: n, height: 0.2, baseY: -0.2 })
    } else if (/承台/.test(n) && l.closedPolys > 0) {
      out.push({ layer: n, height: 2 })
    } else if (/墩柱$/.test(n) && l.closedPolys > 0) {
      out.push({ layer: n, height: 6, baseY: 2 })
    } else if (/钢板桩/.test(n) && l.closedPolys > 0) {
      out.push({ layer: n, height: 9, baseY: -9 })
    } else {
      out.push({ layer: n, ignore: true })
    }
  }
  return out
}

/** 汇总各层轮廓的尺寸，给界面做决策用 */
export function layerSizes(d: Drawing): { layer: string; count: number; medianEdge: number }[] {
  const m = new Map<string, number[]>()
  for (const s of d.shapes) {
    const arr = m.get(s.layer) ?? []
    arr.push(Math.sqrt(Math.max(0, s.area)))
    m.set(s.layer, arr)
  }
  return [...m.entries()]
    .map(([layer, arr]) => {
      const sorted = [...arr].sort((a, b) => a - b)
      return { layer, count: arr.length, medianEdge: sorted[Math.floor(sorted.length / 2)] }
    })
    .sort((a, b) => b.count - a.count)
}

export { boundsSize }
