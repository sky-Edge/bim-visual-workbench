/**
 * 施工便道生成：把用户绘制的多边形轮廓或折线/闭环中心线落成精确贴合的三维实体网格。
 *
 * - polygon 模式（默认）：对闭合多边形做耳切三角剖分 + 实体挤出，100% 还原用户绘制形状，
 *   绝不拆成矩形块拼接或用外接矩形替代。
 * - ribbon 模式：沿开放折线或闭合走线按宽度做连续斜接（miter）/ 锐角斜切（bevel）扫掠，
 *   生成一整块无缝、无穿插、无矩形伸出角的连续路面实体。
 * - 全程走 registerImportedGeometry + importedGeometryKey 写入场景（自动随 .esscene 持久化），
 *   整批一个事务，Ctrl+Z 一次撤销干净。
 */

import {
  quatFromEulerDeg,
  SceneError,
  type GeometryData,
  type MaterialId,
  type ObjectId,
  type SceneApi,
} from '@bimvz/core-types'
import { extrudeRoadPolygon, extrudeRoadRibbon } from './geometry.js'
import { closeRing, planRoad, ringPerimeter, type Ring2D, type RoadSegmentPlan } from './ring.js'

/** 便道几何构建模式：polygon = 按多边形轮廓实心挤出；ribbon = 按中心线+宽度连续扫掠 */
export type RoadBuildMode = 'polygon' | 'ribbon'

const DEFAULT_ASPHALT_MATERIAL = {
  name: '施工便道沥青路面',
  baseColor: [0.36, 0.38, 0.41] as [number, number, number],
  roughness: 0.9,
  metalness: 0.04,
  opacity: 1,
  doubleSided: false,
}

let geometrySeq = 0
function nextRoadGeometryKey(mode: RoadBuildMode): string {
  geometrySeq += 1
  return `temp-road:${mode}:${Date.now().toString(36)}:${geometrySeq}`
}

export interface BuildRoadOptions {
  /**
   * 几何构建模式：
   * - 'polygon'（默认）：按闭合多边形轮廓精确挤出实体，100% 贴合所画形状
   * - 'ribbon'：沿折线/闭环中心线按 width 连续斜接扫掠
   */
  mode?: RoadBuildMode
  /** 仅 ribbon 模式有效：是否首尾闭合为环形便道；buildRoad 默认 true，buildRoadPath 默认 false */
  closed?: boolean
  /** 路面宽度（米），默认 4（ribbon 模式及兼容分段参数使用） */
  width?: number
  /** 路面厚度（米），默认 0.3 */
  thickness?: number
  /** 底面标高（米），默认 0 */
  baseY?: number
  /** ribbon 模式拐角斜接倍率上限，默认 2.5（超限时外角自动斜切 bevel） */
  miterLimit?: number
  /** 单段最大长度（米），仅受限插件沙箱回退分段模式时使用 */
  segmentLength?: number
  /** 对象名称，默认「施工便道」 */
  name?: string
  /** 额外标签（会追加到默认标签之后） */
  tags?: string[]
  /** 挂到指定父对象下 */
  parentId?: ObjectId | null
  /** 指定材质 id；省略时自动复用或创建「施工便道沥青路面」材质 */
  materialId?: MaterialId | null
}

export interface BuildRoadResult {
  /** 新建的便道对象 id */
  objects: ObjectId[]
  /** 几何构建模式 */
  mode: RoadBuildMode
  /** 轮廓边数 / 中心线段数 */
  segmentCount: number
  /** 清洗后的有效顶点数 */
  vertexCount: number
  /** 周长（polygon 模式）或中心线总长（ribbon 模式），单位米 */
  totalLength: number
  /** 路面顶面精确面积（平方米） */
  area: number
  /** 实际采用的路面宽度 / 厚度 */
  width: number
  thickness: number
  /** 注册到场景几何仓库的键（受限沙箱回退时为空） */
  geometryKey?: string
}

const need = (name: string, v: number): number => {
  if (!Number.isFinite(v) || v <= 0) {
    throw new SceneError('E_INVALID_ARGUMENT', `${name} must be positive`, { name, v })
  }
  return v
}

function isPluginDeniedError(err: unknown): boolean {
  return err instanceof SceneError && err.code === 'E_PLUGIN_DENIED'
}

/** 获取或创建默认沥青便道材质；在无 material:write 权限的受限沙箱里安全返回 undefined */
function ensureRoadMaterial(api: SceneApi, explicit?: MaterialId | null): MaterialId | undefined {
  if (explicit) return explicit
  if (explicit === null) return undefined
  try {
    const existing = api.listMaterials().find((m) => m.name === DEFAULT_ASPHALT_MATERIAL.name)
    if (existing) return existing.id
    return api.createMaterial(DEFAULT_ASPHALT_MATERIAL)
  } catch (err) {
    if (isPluginDeniedError(err)) return undefined
    throw err
  }
}

interface SegmentTemplate {
  name: string
  width: number
  thickness: number
  parentId?: ObjectId | null
  materialId?: MaterialId
  tags: string[]
  userData: Record<string, unknown>
}

/** 内部回退：仅当调用方受冻结插件宿主权限裁剪无法注册自定义几何时，沿环放 temporaryRoad 构件 */
function placeSegmentsFallback(api: SceneApi, plan: RoadSegmentPlan[], tpl: SegmentTemplate): ObjectId[] {
  const ids: ObjectId[] = []
  plan.forEach((seg, i) => {
    const id = api.createObject({
      name: `${tpl.name}-${i + 1}`,
      kind: 'mesh',
      ...(tpl.parentId !== undefined && tpl.parentId !== null ? { parentId: tpl.parentId } : {}),
      ...(tpl.materialId ? { materialId: tpl.materialId } : {}),
      component: { kind: 'temporaryRoad', params: { length: seg.length, width: tpl.width, thickness: tpl.thickness } },
      transform: {
        position: seg.position,
        rotation: quatFromEulerDeg(seg.yawDeg, 0, 0),
      },
      tags: tpl.tags,
      userData: tpl.userData,
    })
    ids.push(id)
  })
  return ids
}

interface PreparedRoadMesh {
  mode: RoadBuildMode
  geometry: GeometryData
  origin: [number, number]
  vertices: Ring2D
  segmentCount: number
  totalLength: number
  area: number
  closed: boolean
}

function prepareRoadMesh(points: Ring2D, mode: RoadBuildMode, closed: boolean, width: number, thickness: number, miterLimit?: number): PreparedRoadMesh {
  if (mode === 'polygon') {
    const ext = extrudeRoadPolygon(points, { thickness })
    return {
      mode,
      geometry: ext.geometry,
      origin: ext.origin,
      vertices: ext.vertices,
      segmentCount: ext.vertices.length,
      totalLength: ext.perimeter,
      area: ext.area,
      closed: true,
    }
  }
  const ext = extrudeRoadRibbon(points, { width, thickness, closed, miterLimit })
  return {
    mode,
    geometry: ext.geometry,
    origin: ext.origin,
    vertices: ext.centerline,
    segmentCount: ext.segmentCount,
    totalLength: ext.length,
    area: ext.area,
    closed,
  }
}

/**
 * 在场景里创建单个便道实体：
 * - 优先通过 registerImportedGeometry + importedGeometryKey 写入精确多边形/连续扫掠网格；
 * - 若调用方受限于冻结插件宿主代理（无 registerImportedGeometry 权限），安全回退到分段构件。
 */
function placeRoadMesh(
  api: SceneApi,
  prepared: PreparedRoadMesh,
  rawPoints: Ring2D,
  opts: {
    name: string
    width: number
    thickness: number
    baseY: number
    segmentLength?: number
    parentId?: ObjectId | null
    materialId?: MaterialId
    tags: string[]
    label?: string
  },
): { objects: ObjectId[]; geometryKey?: string; segmentCount: number } {
  const geometryKey = nextRoadGeometryKey(prepared.mode)
  let registered = false
  try {
    api.registerImportedGeometry(geometryKey, prepared.geometry)
    registered = true
  } catch (err) {
    if (!isPluginDeniedError(err)) throw err
  }

  if (registered) {
    const id = api.createObject({
      name: opts.name,
      kind: 'mesh',
      ...(opts.parentId !== undefined && opts.parentId !== null ? { parentId: opts.parentId } : {}),
      ...(opts.materialId ? { materialId: opts.materialId } : {}),
      importedGeometryKey: geometryKey,
      transform: {
        position: [prepared.origin[0], opts.baseY, prepared.origin[1]],
      },
      tags: opts.tags,
      userData: {
        source: 'plugin-temporary-road',
        mode: prepared.mode,
        closed: prepared.closed,
        width: opts.width,
        thickness: opts.thickness,
        baseY: opts.baseY,
        area: prepared.area,
        totalLength: prepared.totalLength,
        points: prepared.vertices,
        ...(opts.label ? { label: opts.label } : {}),
      },
    })
    return { objects: [id], geometryKey, segmentCount: prepared.segmentCount }
  }

  // 受限插件宿主代理回退
  const cleaned = closeRing(rawPoints)
  const plan = planRoad(cleaned, { baseY: opts.baseY, segmentLength: opts.segmentLength })
  const objects = placeSegmentsFallback(api, plan, {
    name: opts.name,
    width: opts.width,
    thickness: opts.thickness,
    parentId: opts.parentId,
    materialId: opts.materialId,
    tags: opts.tags,
    userData: {
      source: 'plugin-temporary-road',
      mode: prepared.mode,
      width: opts.width,
      thickness: opts.thickness,
      baseY: opts.baseY,
      ...(opts.label ? { label: opts.label } : {}),
    },
  })
  return { objects, segmentCount: plan.length }
}

/**
 * 生成施工便道：
 * - 默认 `mode: 'polygon'`：按用户绘制的闭合多边形轮廓精确挤出实体，100% 保持原形；
 * - 传入 `mode: 'ribbon'`：按中心线与宽度生成连续斜接/斜切路面实体（支持闭环或开放折线）。
 * 整批一个事务，Ctrl+Z 一次撤销。
 */
export function buildRoad(api: SceneApi, ring: Ring2D, opts: BuildRoadOptions = {}): BuildRoadResult {
  const mode: RoadBuildMode = opts.mode ?? 'polygon'
  const closed = mode === 'polygon' ? true : (opts.closed ?? true)
  const width = need('width', opts.width ?? 4)
  const thickness = need('thickness', opts.thickness ?? 0.3)
  const baseY = opts.baseY ?? 0
  if (!Number.isFinite(baseY)) {
    throw new SceneError('E_INVALID_ARGUMENT', 'baseY must be finite', { baseY })
  }

  const prepared = prepareRoadMesh(ring, mode, closed, width, thickness, opts.miterLimit)
  const name = opts.name ?? '施工便道'
  const tags = ['施工便道', '插件', ...(opts.tags ?? [])]

  let placed: { objects: ObjectId[]; geometryKey?: string; segmentCount: number } = {
    objects: [],
    segmentCount: prepared.segmentCount,
  }

  const label =
    mode === 'polygon'
      ? `生成施工便道（${prepared.vertices.length} 边形）`
      : `生成施工便道（${prepared.segmentCount} 段）`

  api.transaction(label, () => {
    const materialId = ensureRoadMaterial(api, opts.materialId)
    placed = placeRoadMesh(api, prepared, ring, {
      name,
      width,
      thickness,
      baseY,
      segmentLength: opts.segmentLength,
      parentId: opts.parentId,
      materialId,
      tags,
    })
  })

  return {
    objects: placed.objects,
    mode,
    segmentCount: placed.segmentCount,
    vertexCount: prepared.vertices.length,
    totalLength: prepared.totalLength,
    area: prepared.area,
    width,
    thickness,
    ...(placed.geometryKey ? { geometryKey: placed.geometryKey } : {}),
  }
}

/**
 * 按开放折线（中心线）+ 路面宽度生成连续无缝施工便道：
 * 拐角自动做平滑斜接 / 锐角斜切，不生成独立矩形盒拼接。
 */
export function buildRoadPath(
  api: SceneApi,
  path: Ring2D,
  opts: Omit<BuildRoadOptions, 'mode'> = {},
): BuildRoadResult {
  return buildRoad(api, path, {
    ...opts,
    mode: 'ribbon',
    closed: opts.closed ?? false,
  })
}

/** 一个走线环（带可选来源标签，CAD 导入时用来命名子组） */
export interface RoadRingInput {
  points: Ring2D
  /** 来源标签（如 CAD 图层名），用于命名子组 */
  label?: string
}

export interface BuildRoadsOptions extends BuildRoadOptions {
  /** 收纳全部便道的总组名；省略则不建总组，各环直接挂到场景根或 parentId */
  groupName?: string
}

export interface BuildRoadsResult {
  objects: ObjectId[]
  /** 总组 id（若建了总组） */
  groupId?: ObjectId
  /** 每环对应的子组 id（若建了总组） */
  ringGroupIds: ObjectId[]
  segmentCount: number
  ringCount: number
  totalLength: number
  area: number
  width: number
  thickness: number
  mode: RoadBuildMode
}

/**
 * 多个多边形/环一次性生成施工便道：每个轮廓独立生成保真实体并收纳到总组与子组下，
 * 便于大纲管理与整批撤销。
 */
export function buildRoads(api: SceneApi, rings: RoadRingInput[], opts: BuildRoadsOptions = {}): BuildRoadsResult {
  const mode: RoadBuildMode = opts.mode ?? 'polygon'
  const closed = mode === 'polygon' ? true : (opts.closed ?? true)
  const width = need('width', opts.width ?? 4)
  const thickness = need('thickness', opts.thickness ?? 0.3)
  const baseY = opts.baseY ?? 0
  if (!Number.isFinite(baseY)) {
    throw new SceneError('E_INVALID_ARGUMENT', 'baseY must be finite', { baseY })
  }
  const name = opts.name ?? '施工便道'

  const preparedRings = rings.map((r) => ({
    ...r,
    prepared: prepareRoadMesh(r.points, mode, closed, width, thickness, opts.miterLimit),
  }))

  let groupId: ObjectId | undefined
  const ringGroupIds: ObjectId[] = []
  const objects: ObjectId[] = []
  let segmentCount = 0
  let totalLength = 0
  let totalArea = 0

  api.transaction(`生成施工便道 ${preparedRings.length} 条`, () => {
    const materialId = ensureRoadMaterial(api, opts.materialId)
    if (opts.groupName) {
      groupId = api.createObject({
        name: opts.groupName,
        kind: 'group',
        ...(opts.parentId !== undefined && opts.parentId !== null ? { parentId: opts.parentId } : {}),
        tags: ['便道组', '插件', ...(opts.tags ?? [])],
        userData: { source: 'plugin-temporary-road', ringCount: preparedRings.length, mode },
      })
    }

    preparedRings.forEach((ring, i) => {
      let parent: ObjectId | undefined = groupId ?? (opts.parentId ?? undefined)
      if (groupId) {
        parent = api.createObject({
          name: ring.label ? `${ring.label}` : `${name}环-${i + 1}`,
          kind: 'group',
          parentId: groupId,
          tags: ['便道组', '便道环'],
          userData: { source: 'plugin-temporary-road', label: ring.label, mode },
        })
        ringGroupIds.push(parent)
      }

      const placed = placeRoadMesh(api, ring.prepared, ring.points, {
        name: ring.label ? `${name}-${ring.label}` : `${name}-${i + 1}`,
        width,
        thickness,
        baseY,
        segmentLength: opts.segmentLength,
        parentId: parent,
        materialId,
        tags: ['施工便道', '插件', ...(opts.tags ?? [])],
        label: ring.label,
      })

      objects.push(...placed.objects)
      segmentCount += placed.segmentCount
      totalLength += ring.prepared.totalLength
      totalArea += ring.prepared.area
    })
  })

  return {
    objects,
    ...(groupId ? { groupId } : {}),
    ringGroupIds,
    segmentCount,
    ringCount: preparedRings.length,
    totalLength,
    area: totalArea,
    width,
    thickness,
    mode,
  }
}

export { ringPerimeter }
