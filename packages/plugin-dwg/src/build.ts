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
  type Quat,
  type SceneApi,
} from '@bimvz/core-types'
import { extrudeShape } from './extrude.js'
import {
  guessStructuralRole,
  slopeRotationQuat,
  type ShapeElevationResolver,
  type ShapeParamOverride,
  type StructuralRole,
} from './elevation.js'
import { cleanRing, signedArea } from './triangulate.js'
import type { DrawShape, Drawing, Pt } from './types.js'

export interface OrientedBox2D {
  cx: number
  cy: number
  /** 主轴方向尺寸（米） */
  width: number
  /** 副轴方向尺寸（米） */
  depth: number
  /** 图纸平面内主轴倾角（弧度），与世界绕 +Y 旋转角一致 */
  yaw: number
  /** 轮廓实际面积 / OBB 面积，越接近 1 越像标准矩形 */
  fillRatio: number
}

/** 尺寸取整到 5 cm 分档，消除 CAD 图面毫米级浮点抖动 */
export function snapDim(v: number, step = 0.05): number {
  return Math.max(step, Math.round(v / step) * step)
}

/** 绕世界 Y 轴旋转 yaw 弧度的四元数 */
export function yawQuat(yaw: number): Quat {
  return [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]
}

/**
 * 计算闭合多边形的最小面积定向包围盒（OBB）。
 * 旋转卡壳思想：最优 OBB 必有一条边与多边形某条边共线，遍历各边方向投影取最小面积。
 */
export function fitOrientedBox(pts: Pt[]): OrientedBox2D | null {
  const ring = cleanRing(pts)
  if (ring.length < 3) return null
  const area = Math.abs(signedArea(ring))
  if (area < 1e-6) return null

  let bestArea = Infinity
  let best: OrientedBox2D | null = null

  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len = Math.hypot(dx, dy)
    if (len < 1e-8) continue
    const ux = dx / len
    const uy = dy / len
    const vx = -uy
    const vy = ux

    let minU = Infinity
    let maxU = -Infinity
    let minV = Infinity
    let maxV = -Infinity
    for (const p of ring) {
      const pu = p.x * ux + p.y * uy
      const pv = p.x * vx + p.y * vy
      if (pu < minU) minU = pu
      if (pu > maxU) maxU = pu
      if (pv < minV) minV = pv
      if (pv > maxV) maxV = pv
    }

    const w = maxU - minU
    const d = maxV - minV
    const boxArea = w * d
    if (boxArea < bestArea && w > 1e-6 && d > 1e-6) {
      bestArea = boxArea
      const cu = (minU + maxU) / 2
      const cv = (minV + maxV) / 2
      let width = w
      let depth = d
      let yaw = Math.atan2(uy, ux)
      // 保持 width >= depth，角度归约到 (-π/2, π/2]
      if (depth > width) {
        const tmp = width
        width = depth
        depth = tmp
        yaw += Math.PI / 2
      }
      while (yaw > Math.PI / 2) yaw -= Math.PI
      while (yaw <= -Math.PI / 2) yaw += Math.PI
      best = {
        cx: cu * ux + cv * vx,
        cy: cu * uy + cv * vy,
        width,
        depth,
        yaw,
        fillRatio: Math.min(1, area / boxArea),
      }
    }
  }
  return best
}

export interface LayerPlan {
  layer: string
  /** 整层跳过 */
  ignore?: boolean
  /** 翻成参数化构件；params 返回 null 时自动回落保真挤出 */
  component?: {
    kind: ComponentKind
    /** 按轮廓算参数，比如桩的 diameter 取自圆半径；返回 null 表示该轮廓异形不适合参数化 */
    params: (s: DrawShape) => Record<string, number> | null
    /** 可选旋转角（如斜向承台/墩柱的 OBB 偏航角） */
    rotation?: (s: DrawShape) => Quat
    /** 可选中心覆盖（图纸 XY） */
    center?: (s: DrawShape) => Pt
  }
  /** 挤出高度（米）；负值向下。不填用 plan 的默认值 */
  height?: number
  /** 底面标高（米） */
  baseY?: number
  /** 在桥梁竖向咬合体系中的结构角色（未填时按图层名与构件类型自动推断） */
  role?: StructuralRole
}

/** 构造承台参数化识别方案：矩形度 >= 0.72 且无洞的轮廓转为参数化 pileCap，其余自动回落挤出 */
export function pileCapComponent(height = 2, minFillRatio = 0.72): NonNullable<LayerPlan['component']> {
  return {
    kind: 'pileCap',
    params: (s) => {
      if (s.kind !== 'poly' || s.holes?.length) return null
      const obb = fitOrientedBox(s.pts)
      if (!obb || obb.fillRatio < minFillRatio) return null
      return {
        width: snapDim(obb.width),
        height: Math.max(0.1, Math.abs(height)),
        depth: snapDim(obb.depth),
      }
    },
    rotation: (s) => {
      const obb = fitOrientedBox(s.pts)
      return obb ? yawQuat(obb.yaw) : [0, 0, 0, 1]
    },
    center: (s) => {
      const obb = fitOrientedBox(s.pts)
      return obb ? { x: obb.cx, y: obb.cy } : { x: (s.bbox[0] + s.bbox[2]) / 2, y: (s.bbox[1] + s.bbox[3]) / 2 }
    },
  }
}

/** 构造墩柱参数化识别方案：矩形轮廓转为参数化 pierShaft，异形/带洞自动回落挤出 */
export function pierShaftComponent(height = 6, minFillRatio = 0.72): NonNullable<LayerPlan['component']> {
  return {
    kind: 'pierShaft',
    params: (s) => {
      if (s.kind === 'circle' && s.r) {
        const d = snapDim(s.r * 2)
        return { width: d, height: Math.max(0.1, Math.abs(height)), depth: d, taperRatio: 0 }
      }
      if (s.holes?.length) return null
      const obb = fitOrientedBox(s.pts)
      if (!obb || obb.fillRatio < minFillRatio) return null
      return {
        width: snapDim(obb.width),
        height: Math.max(0.1, Math.abs(height)),
        depth: snapDim(obb.depth),
        taperRatio: 0.08,
      }
    },
    rotation: (s) => {
      if (s.kind === 'circle') return [0, 0, 0, 1]
      const obb = fitOrientedBox(s.pts)
      return obb ? yawQuat(obb.yaw) : [0, 0, 0, 1]
    },
    center: (s) => {
      if (s.center) return s.center
      const obb = fitOrientedBox(s.pts)
      return obb ? { x: obb.cx, y: obb.cy } : { x: (s.bbox[0] + s.bbox[2]) / 2, y: (s.bbox[1] + s.bbox[3]) / 2 }
    },
  }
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
  /** 可选：将本次翻模所有构件收入一个新建父组，便于大纲管理与聚焦 */
  groupName?: string
  /** 可选：逐构件标高与高度解析器（支持按墩标高表或沿线纵坡插值） */
  resolveElevation?: ShapeElevationResolver
  /** 可选：当解析器返回 pierLabel 时，在父组下按墩号自动建子组，方便整墩微调 */
  groupByPier?: boolean
  /** 可选：在每座墩顶自动生成「墩号 + 标高」三维核对标注（出图时可用工具栏标注开关一键隐藏） */
  createPierLabels?: boolean
  /** 可选：可视化点选单个轮廓填写的工程参数覆写（按 DrawShape.id 索引，优先级高于按墩/纵坡/图层默认） */
  shapeOverrides?: Record<number, ShapeParamOverride>
  /** 若启用相对标高归零，传入减去的基准海拔，确保单构件覆写的绝对标高与全桥统一基准 */
  datumOffset?: number
}

export interface MassingIssue {
  layer: string
  reason: string
  count: number
}

export interface MassingResult {
  objects: ObjectId[]
  /** 若指定了 groupName，返回新建的编组对象 id */
  groupId?: ObjectId
  /** 若开启了 groupByPier，返回各墩号对应的子组 id */
  pierGroupIds?: Record<string, ObjectId>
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
  let groupId: ObjectId | undefined
  const pierGroupIds: Record<string, ObjectId> = {}
  /** 记录每座墩的最高点与中心，用于在墩顶挂三维核对标牌 */
  const pierExtents = new Map<
    string,
    { sumX: number; sumZ: number; count: number; maxY: number; text: string }
  >()

  const ensurePierGroup = (pierLabel: string): ObjectId => {
    const existing = pierGroupIds[pierLabel]
    if (existing) return existing
    const pid = api.createObject({
      name: pierLabel,
      kind: 'group',
      ...(groupId ? { parentId: groupId } : {}),
      tags: ['dwg', '墩位组', pierLabel],
      userData: { source: 'dwg', pierLabel, origin: plan.origin },
    })
    pierGroupIds[pierLabel] = pid
    return pid
  }

  api.transaction(`翻模 ${d.fileName}`, () => {
    if (plan.groupName) {
      groupId = api.createObject({
        name: plan.groupName,
        kind: 'group',
        tags: ['dwg', '翻模组'],
        userData: { source: 'dwg', fileName: d.fileName, origin: plan.origin },
      })
    }

    for (const [layer, shapes] of groups) {
      const lp = layerPlans.get(layer)
      if (lp?.ignore) continue
      if (!lp && (plan.unmapped ?? 'ignore') === 'ignore') continue

      const layerHeight = lp?.height ?? plan.defaultHeight ?? guessHeight(shapes)
      const layerBaseY = lp?.baseY ?? 0
      const role = lp?.role ?? guessStructuralRole(layer, lp?.component?.kind)
      let made = 0
      let localSkip = 0
      let fallbackExtrude = 0

      for (let i = 0; i < shapes.length; i++) {
        const s = shapes[i]!
        const resolved = plan.resolveElevation?.(s, {
          layer,
          role,
          height: layerHeight,
          baseY: layerBaseY,
        })
        const ov = plan.shapeOverrides?.[s.id]
        const datumOffset = plan.datumOffset ?? 0

        let effectiveBaseY = resolved ? resolved.baseY : layerBaseY
        let effectiveHeight = resolved?.height !== undefined ? resolved.height : layerHeight
        let absoluteBaseY = resolved?.absoluteBaseY

        if (ov) {
          if (ov.height !== undefined && Math.abs(ov.height) > 1e-4) {
            effectiveHeight = ov.height
          }
          if (ov.baseY !== undefined && ov.topY !== undefined) {
            effectiveBaseY = ov.baseY - datumOffset
            effectiveHeight = Math.max(0.05, ov.topY - ov.baseY)
            absoluteBaseY = ov.baseY
          } else if (ov.baseY !== undefined) {
            effectiveBaseY = ov.baseY - datumOffset
            absoluteBaseY = ov.baseY
          } else if (ov.topY !== undefined) {
            const absBase = ov.topY - Math.abs(effectiveHeight)
            effectiveBaseY = absBase - datumOffset
            absoluteBaseY = absBase
          }
        }

        const crossSlopePct = ov?.crossSlopePct ?? 0
        const longSlopePct = ov?.longSlopePct ?? 0
        const hasSlope = Math.abs(crossSlopePct) > 1e-4 || Math.abs(longSlopePct) > 1e-4
        const pierLabel = resolved?.pierLabel

        let component: ComponentRef | undefined
        let rotation: Quat | undefined
        let centerOverride: Pt | undefined
        let geometry: GeometryData | null = null
        let geometryKey: string | undefined

        if (lp?.component) {
          const parsedParams = lp.component.params(s)
          if (parsedParams) {
            const nextParams = { ...parsedParams }
            if (resolved?.height !== undefined || ov?.height !== undefined || (ov?.baseY !== undefined && ov?.topY !== undefined)) {
              if (lp.component.kind === 'pile') nextParams.length = Math.max(0.1, Math.abs(effectiveHeight))
              else nextParams.height = Math.max(0.1, Math.abs(effectiveHeight))
            }
            component = { kind: lp.component.kind, params: nextParams }
            if (lp.component.rotation) rotation = lp.component.rotation(s)
            if (lp.component.center) centerOverride = lp.component.center(s)
            if (hasSlope) {
              // 从已有偏航四元数 [0, sin(yaw/2), 0, cos(yaw/2)] 还原 yaw 再叠加横纵坡
              const yaw = rotation ? 2 * Math.atan2(rotation[1], rotation[3]) : 0
              rotation = slopeRotationQuat(yaw, crossSlopePct, longSlopePct)
            }
          } else {
            // 异形/带洞轮廓不强行参数化，平滑回落到保真挤出
            fallbackExtrude++
          }
        }

        // 图纸 y 向上，世界 -z 向前：位置取轮廓中心
        const cx = centerOverride ? centerOverride.x : s.center ? s.center.x : (s.bbox[0] + s.bbox[2]) / 2
        const cy = centerOverride ? centerOverride.y : s.center ? s.center.y : (s.bbox[1] + s.bbox[3]) / 2
        // 使用局部原点的挤出几何：让对象 transform.position 落在构件底面中心，支持三维横纵坡倾斜与手柄居中
        const useLocalExtrude = !component && (hasSlope || Boolean(ov))

        if (!component) {
          geometry = extrudeShape(s, {
            height: effectiveHeight,
            baseY: useLocalExtrude ? 0 : effectiveBaseY,
            ...(useLocalExtrude ? { localOrigin: { x: cx, y: cy } } : {}),
          })
          if (!geometry) {
            localSkip++
            continue
          }
          geometryKey = `dwg:${d.fileName}:${layer}:${s.id}`
          api.registerImportedGeometry(geometryKey, geometry)
          if (hasSlope) {
            const obb = s.kind === 'poly' ? fitOrientedBox(s.pts) : null
            rotation = slopeRotationQuat(obb?.yaw ?? 0, crossSlopePct, longSlopePct)
          }
        }

        const parentId = plan.groupByPier && pierLabel ? ensurePierGroup(pierLabel) : groupId
        const tags = pierLabel ? ['dwg', layer, pierLabel] : ['dwg', layer]
        const objName = ov?.note?.trim()
          ? ov.note.trim()
          : pierLabel
            ? `${pierLabel}-${layer}-${i + 1}`
            : `${layer}-${i + 1}`

        const id = api.createObject({
          name: objName,
          kind: 'mesh',
          ...(parentId ? { parentId } : {}),
          transform: {
            // 参数化构件与局部挤出几何均以底面中心为原点，直接放到 [cx, effectiveBaseY, -cy]
            position: component || useLocalExtrude ? [cx, effectiveBaseY, -cy] : [0, 0, 0],
            ...(rotation ? { rotation } : {}),
          },
          ...(component ? { component } : {}),
          ...(geometryKey ? { importedGeometryKey: geometryKey } : {}),
          ...(defaultMat ? { materialId: defaultMat } : {}),
          tags,
          userData: {
            source: 'dwg',
            layer,
            role,
            origin: plan.origin,
            baseY: effectiveBaseY,
            height: effectiveHeight,
            ...(crossSlopePct ? { crossSlopePct } : {}),
            ...(longSlopePct ? { longSlopePct } : {}),
            ...(pierLabel ? { pierLabel } : {}),
            ...(absoluteBaseY !== undefined ? { absoluteBaseY } : {}),
          },
        })
        objects.push(id)
        made++

        if (plan.createPierLabels && pierLabel) {
          const topY =
            geometry !== null
              ? (useLocalExtrude ? effectiveBaseY : 0) + geometry.bounds.max[1]
              : effectiveBaseY + Math.max(0, effectiveHeight)
          const prev = pierExtents.get(pierLabel)
          const labelText = resolved?.pierSummaryText ?? pierLabel
          if (prev) {
            prev.sumX += cx
            prev.sumZ += -cy
            prev.count += 1
            if (topY > prev.maxY) prev.maxY = topY
          } else {
            pierExtents.set(pierLabel, {
              sumX: cx,
              sumZ: -cy,
              count: 1,
              maxY: topY,
              text: labelText,
            })
          }
        }
      }

      if (made) byLayer[layer] = made
      skipped += localSkip
      if (localSkip) {
        issues.push({ layer, reason: '轮廓退化（面积过小或点数不足）', count: localSkip })
      }
      if (fallbackExtrude) {
        issues.push({ layer, reason: '异形或带洞轮廓已自动改用保真挤出', count: fallbackExtrude })
      }
    }

    if (plan.createPierLabels && pierExtents.size > 0) {
      for (const [pierLabel, ext] of pierExtents) {
        const parentId = plan.groupByPier ? pierGroupIds[pierLabel] ?? groupId : groupId
        const ax = ext.sumX / ext.count
        const az = ext.sumZ / ext.count
        api.createObject({
          name: `标高核对 · ${pierLabel}`,
          kind: 'annotation',
          ...(parentId ? { parentId } : {}),
          annotation: {
            type: 'text',
            text: ext.text,
            from: [ax, ext.maxY + 1.8, az],
            size: 0.42,
          },
          tags: ['dwg', '标注', '墩号核对', pierLabel],
          userData: { source: 'dwg', pierLabel },
        })
      }
    }
  })

  const hasPierGroups = Object.keys(pierGroupIds).length > 0
  return {
    objects,
    ...(groupId ? { groupId } : {}),
    ...(hasPierGroups ? { pierGroupIds } : {}),
    byLayer,
    skipped,
    issues,
    ms: Date.now() - t0,
  }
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
