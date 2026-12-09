/**
 * 倾斜摄影 / 实景地面贴图：渲染进程状态编排、.esscene 轻量路径引用持久化与自动原点探测。
 *
 * 设计约束：
 * - 零侵入 A 线契约：geoOrigin 与 obliqueLayers 存放在场景元宿主 group 的 userData 中，
 *   随 .esscene 原样 JSON 序列化并受 Ctrl+Z 撤销栈管理。
 * - .esscene 绝不保存任何二进制影像/瓦片数据，仅存路径引用与相对 .esscene 回退路径。
 * - 运行时流式 URL（bimvz-oblique://root/<token>/...）仅保存在内存缓存中，
 *   打开 .esscene 时自动向主进程重新申请白名单授权。
 */

import type { ObjectId, SceneDocument, SceneObject } from '@bimvz/core-types'
import type { createSceneApi } from '@bimvz/scene-core'
import type { ObliqueLayerRenderItem } from '@bimvz/viewport'

export type SceneApiInstance = ReturnType<typeof createSceneApi>
import {
  detectChineseCrsFromCoords,
  normalizeCrsString,
  type CrsDetectionResult,
  type FlattenCutoutZone,
  type GeoOriginConfig,
  type ObliqueLayerConfig,
} from '@bimvz/geo-oblique'

export interface ObliqueLayerRuntimeEntry {
  layerId: string
  authState: 'resolving' | 'authorized' | 'missing' | 'error'
  entryUrl?: string
  dsmUrl?: string
  worldFileText?: string
  prjText?: string
  metadataXmlText?: string
  meshUrls?: string[]
  missingPath?: string
  errorMessage?: string
}

export interface SceneGeoOriginCandidate {
  found: boolean
  sourceKind: 'existing-geo-origin' | 'bridge-meta-origin' | 'dwg-origin' | 'model-raw-origin' | 'none'
  sourceLabel: string
  rawCoords?: [number, number, number]
  detection?: CrsDetectionResult
  suggestedGeoOrigin?: GeoOriginConfig
}

export interface SceneModelBounds {
  min: [number, number, number]
  max: [number, number, number]
  center: [number, number, number]
  meshCount: number
}

const runtimeCache = new Map<string, ObliqueLayerRuntimeEntry>()
const runtimeListeners = new Set<() => void>()

export function subscribeObliqueRuntime(listener: () => void): () => void {
  runtimeListeners.add(listener)
  return () => {
    runtimeListeners.delete(listener)
  }
}

function emitObliqueRuntimeChange(): void {
  for (const fn of runtimeListeners) {
    try {
      fn()
    } catch {
      // ignore listener errors
    }
  }
}

export function clearObliqueRuntimeCache(): void {
  runtimeCache.clear()
  emitObliqueRuntimeChange()
}

export function getObliqueRuntimeEntry(layerId: string): ObliqueLayerRuntimeEntry | undefined {
  return runtimeCache.get(layerId)
}

export function listObliqueRuntimeEntries(): Record<string, ObliqueLayerRuntimeEntry> {
  const out: Record<string, ObliqueLayerRuntimeEntry> = {}
  for (const [k, v] of runtimeCache.entries()) {
    out[k] = v
  }
  return out
}

// ── 跨平台轻量路径工具（零 node:path 依赖）─────────────────────────────

function splitPathNormalized(p: string): { drive: string; isUnc: boolean; parts: string[] } {
  const norm = p.replace(/\\/g, '/')
  const isUnc = norm.startsWith('//')
  const driveMatch = /^([a-zA-Z]:)(?:\/(.*))?$/.exec(norm)
  if (driveMatch) {
    const drive = driveMatch[1].toUpperCase()
    const rest = driveMatch[2] ?? ''
    const parts = rest.split('/').filter((s) => s.length > 0 && s !== '.')
    return { drive, isUnc: false, parts: resolveDotDot(parts) }
  }
  const parts = norm.split('/').filter((s) => s.length > 0 && s !== '.')
  return { drive: '', isUnc, parts: resolveDotDot(parts) }
}

function resolveDotDot(parts: string[]): string[] {
  const stack: string[] = []
  for (const seg of parts) {
    if (seg === '..') {
      if (stack.length > 0) stack.pop()
    } else {
      stack.push(seg)
    }
  }
  return stack
}

/**
 * 计算目标文件相对 .esscene 所在目录的相对路径（POSIX 斜杠）。
 * 跨 Windows 盘符或路径无效时返回 undefined。
 */
export function computeRelativePathFromScene(
  sceneFilePath: string | null | undefined,
  targetFilePath: string | null | undefined,
): string | undefined {
  if (!sceneFilePath || !targetFilePath) return undefined
  const fromFull = splitPathNormalized(sceneFilePath)
  const toFull = splitPathNormalized(targetFilePath)

  if (fromFull.drive !== toFull.drive || fromFull.isUnc !== toFull.isUnc) {
    return undefined
  }

  // fromDir 去掉 .esscene 文件名
  const fromDir = fromFull.parts.slice(0, -1)
  const toParts = toFull.parts
  if (toParts.length === 0) return undefined

  const caseInsensitive = fromFull.drive.length > 0 || fromFull.isUnc
  let common = 0
  while (common < fromDir.length && common < toParts.length) {
    const a = caseInsensitive ? fromDir[common].toLowerCase() : fromDir[common]
    const b = caseInsensitive ? toParts[common].toLowerCase() : toParts[common]
    if (a !== b) break
    common++
  }

  const ups = Array<string>(fromDir.length - common).fill('..')
  const downs = toParts.slice(common)
  const joined = [...ups, ...downs].join('/')
  return joined || undefined
}

export function joinLocalPath(rootDir: string, relativePath: string): string {
  const sep = rootDir.includes('\\') ? '\\' : '/'
  const cleanRoot = rootDir.replace(/[\\/]+$/, '')
  const cleanRel = relativePath.replace(/^[\\/]+/, '').replace(/[\\/]+/g, sep)
  return cleanRel ? `${cleanRoot}${sep}${cleanRel}` : cleanRoot
}

// ── userData 宿主管理（严格对齐 overviewTour / sandtable 模式）──────────

export function isGeoMetaHostObject(obj: SceneObject | null | undefined): boolean {
  return Boolean(obj?.userData && (obj.userData as Record<string, unknown>).isGeoMetaHost === true)
}

function findGeoMetaHost(doc: SceneDocument): SceneObject | null {
  const all = Object.values(doc.objects)
  const existing =
    all.find((o) => o.userData?.geoOrigin !== undefined || o.userData?.obliqueLayers !== undefined) ??
    all.find((o) => isGeoMetaHostObject(o)) ??
    all.find((o) => o.userData?.overviewTour !== undefined || o.userData?.sandtable !== undefined)
  if (existing) return existing

  const firstRootGroup = doc.rootIds
    .map((id) => doc.objects[id])
    .find((o) => o && o.kind === 'group')
  return firstRootGroup ?? null
}

function ensureGeoMetaHost(sceneApi: SceneApiInstance): SceneObject {
  const doc = sceneApi.getDocument()
  const existing = findGeoMetaHost(doc)
  if (existing) return existing

  const id = sceneApi.createObject({
    name: '__scene_geo_meta',
    kind: 'group',
    tags: ['__meta'],
    userData: { isGeoMetaHost: true },
  }) as ObjectId
  return sceneApi.getObject(id)!
}

export function readSceneGeoOrigin(
  sceneApi: SceneApiInstance,
  doc?: Readonly<SceneDocument>,
): GeoOriginConfig | undefined {
  const sourceDoc = doc ?? sceneApi.getDocument()
  for (const obj of Object.values(sourceDoc.objects)) {
    const raw = obj.userData?.geoOrigin as Partial<GeoOriginConfig> | undefined
    if (
      raw &&
      typeof raw === 'object' &&
      typeof raw.crs === 'string' &&
      raw.crs.trim().length > 0 &&
      typeof raw.originEasting === 'number' &&
      Number.isFinite(raw.originEasting) &&
      typeof raw.originNorthing === 'number' &&
      Number.isFinite(raw.originNorthing)
    ) {
      return {
        crs: raw.crs.trim(),
        originEasting: raw.originEasting,
        originNorthing: raw.originNorthing,
        originElevation:
          typeof raw.originElevation === 'number' && Number.isFinite(raw.originElevation)
            ? raw.originElevation
            : 0,
        ...(typeof raw.northRotationDeg === 'number' && Number.isFinite(raw.northRotationDeg)
          ? { northRotationDeg: raw.northRotationDeg }
          : {}),
        ...(typeof raw.eastNorthSwapped === 'boolean' ? { eastNorthSwapped: raw.eastNorthSwapped } : {}),
        ...(raw.heightDatum ? { heightDatum: raw.heightDatum } : {}),
        ...(typeof raw.geoidOffsetM === 'number' && Number.isFinite(raw.geoidOffsetM)
          ? { geoidOffsetM: raw.geoidOffsetM }
          : {}),
      }
    }
  }
  return undefined
}

export function writeSceneGeoOrigin(sceneApi: SceneApiInstance, origin: GeoOriginConfig | undefined): void {
  const host = ensureGeoMetaHost(sceneApi)
  const nextUserData: Record<string, unknown> = { ...(host.userData ?? {}) }
  if (origin) {
    nextUserData.geoOrigin = { ...origin }
  } else {
    delete nextUserData.geoOrigin
  }
  sceneApi.updateObject(host.id, { userData: nextUserData })
}

export function readSceneObliqueLayers(
  sceneApi: SceneApiInstance,
  doc?: Readonly<SceneDocument>,
): ObliqueLayerConfig[] {
  const sourceDoc = doc ?? sceneApi.getDocument()
  for (const obj of Object.values(sourceDoc.objects)) {
    const raw = obj.userData?.obliqueLayers
    if (Array.isArray(raw)) {
      return raw.filter(
        (item): item is ObliqueLayerConfig =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as ObliqueLayerConfig).id === 'string' &&
          typeof (item as ObliqueLayerConfig).entryFilePath === 'string',
      )
    }
  }
  return []
}

export function writeSceneObliqueLayers(
  sceneApi: SceneApiInstance,
  layers: ObliqueLayerConfig[],
  txName?: string,
): void {
  const apply = (): void => {
    const host = ensureGeoMetaHost(sceneApi)
    const nextUserData: Record<string, unknown> = {
      ...(host.userData ?? {}),
      obliqueLayers: layers.map((l) => ({
        ...l,
        zones: Array.isArray(l.zones) ? l.zones.map((z) => ({ ...z, polygonXZ: z.polygonXZ.map((p) => [...p] as [number, number]) })) : [],
      })),
    }
    sceneApi.updateObject(host.id, { userData: nextUserData })
  }
  if (txName) {
    sceneApi.transaction(txName, apply)
  } else {
    apply()
  }
}

export function addObliqueLayersToScene(
  sceneApi: SceneApiInstance,
  newLayers: ObliqueLayerConfig[],
  geoOrigin?: GeoOriginConfig,
  sceneFilePath?: string | null,
): void {
  if (newLayers.length === 0) return
  const existing = readSceneObliqueLayers(sceneApi)
  const enriched = newLayers.map((layer) => {
    const relEntry = computeRelativePathFromScene(sceneFilePath, layer.entryFilePath)
    const relDsm = computeRelativePathFromScene(sceneFilePath, layer.dsmFilePath)
    return {
      ...layer,
      ...(relEntry ? { relativeEntryPath: relEntry } : {}),
      ...(relDsm ? { relativeDsmPath: relDsm } : {}),
    }
  })

  sceneApi.transaction(`导入倾斜摄影 (${newLayers.map((l) => l.name).join('、')})`, () => {
    const host = ensureGeoMetaHost(sceneApi)
    const nextUserData: Record<string, unknown> = {
      ...(host.userData ?? {}),
      obliqueLayers: [...existing, ...enriched],
    }
    if (geoOrigin) {
      nextUserData.geoOrigin = { ...geoOrigin }
    }
    sceneApi.updateObject(host.id, { userData: nextUserData })
  })
}

export function updateObliqueLayerInScene(
  sceneApi: SceneApiInstance,
  layerId: string,
  patch: Partial<ObliqueLayerConfig>,
): boolean {
  const layers = readSceneObliqueLayers(sceneApi)
  const idx = layers.findIndex((l) => l.id === layerId)
  if (idx < 0) return false
  const next = [...layers]
  next[idx] = { ...layers[idx], ...patch }
  writeSceneObliqueLayers(sceneApi, next)
  return true
}

export function removeObliqueLayerFromScene(sceneApi: SceneApiInstance, layerId: string): boolean {
  const layers = readSceneObliqueLayers(sceneApi)
  const next = layers.filter((l) => l.id !== layerId)
  if (next.length === layers.length) return false
  writeSceneObliqueLayers(sceneApi, next, '移除倾斜摄影图层')
  runtimeCache.delete(layerId)
  emitObliqueRuntimeChange()
  return true
}

export function addZoneToObliqueLayer(
  sceneApi: SceneApiInstance,
  layerId: string,
  zone: FlattenCutoutZone,
): boolean {
  const layers = readSceneObliqueLayers(sceneApi)
  const idx = layers.findIndex((l) => l.id === layerId)
  if (idx < 0) return false
  const target = layers[idx]
  const next = [...layers]
  next[idx] = {
    ...target,
    zones: [...(target.zones ?? []), zone],
  }
  writeSceneObliqueLayers(sceneApi, next, `新增${zone.mode === 'cutout' ? '挖洞' : '压平'}区域`)
  return true
}

export function updateZoneInObliqueLayer(
  sceneApi: SceneApiInstance,
  layerId: string,
  zoneId: string,
  patch: Partial<FlattenCutoutZone>,
): boolean {
  const layers = readSceneObliqueLayers(sceneApi)
  const idx = layers.findIndex((l) => l.id === layerId)
  if (idx < 0) return false
  const target = layers[idx]
  const zones = (target.zones ?? []).map((z) => (z.id === zoneId ? { ...z, ...patch } : z))
  const next = [...layers]
  next[idx] = { ...target, zones }
  writeSceneObliqueLayers(sceneApi, next)
  return true
}

export function removeZoneFromObliqueLayer(
  sceneApi: SceneApiInstance,
  layerId: string,
  zoneId: string,
): boolean {
  const layers = readSceneObliqueLayers(sceneApi)
  const idx = layers.findIndex((l) => l.id === layerId)
  if (idx < 0) return false
  const target = layers[idx]
  const zones = (target.zones ?? []).filter((z) => z.id !== zoneId)
  const next = [...layers]
  next[idx] = { ...target, zones }
  writeSceneObliqueLayers(sceneApi, next, '删除压平/挖洞区域')
  return true
}

/**
 * 保存 .esscene 前调用：根据目标场景路径更新每个图层的 relativeEntryPath / relativeDsmPath，
 * 以便项目文件夹整体迁移后仍可自动回退找到本地实景数据。
 */
export function refreshObliqueRelativePathsBeforeSave(
  sceneApi: SceneApiInstance,
  sceneFilePath: string,
): void {
  const layers = readSceneObliqueLayers(sceneApi)
  if (layers.length === 0) return

  let changed = false
  const next = layers.map((layer) => {
    const relEntry = computeRelativePathFromScene(sceneFilePath, layer.entryFilePath)
    const relDsm = computeRelativePathFromScene(sceneFilePath, layer.dsmFilePath)
    if (relEntry !== layer.relativeEntryPath || relDsm !== layer.relativeDsmPath) {
      changed = true
      const copy: ObliqueLayerConfig = { ...layer }
      if (relEntry) copy.relativeEntryPath = relEntry
      else delete copy.relativeEntryPath
      if (relDsm) copy.relativeDsmPath = relDsm
      else delete copy.relativeDsmPath
      return copy
    }
    return layer
  })

  if (changed) {
    writeSceneObliqueLayers(sceneApi, next)
  }
}

// ── 主进程白名单授权与场景重开还原 ─────────────────────────────────────

export async function authorizeAndCacheObliqueLayer(
  layer: ObliqueLayerConfig,
  sceneFilePath?: string | null,
): Promise<ObliqueLayerRuntimeEntry> {
  const pending: ObliqueLayerRuntimeEntry = {
    layerId: layer.id,
    authState: 'resolving',
  }
  runtimeCache.set(layer.id, pending)
  emitObliqueRuntimeChange()

  try {
    const res = await window.bimvz.oblique.resolveAndAuthorize({
      sourceRootPath: layer.sourceRootPath,
      entryFilePath: layer.entryFilePath,
      dsmFilePath: layer.dsmFilePath,
      metadataPath: layer.metadataPath,
      relativeEntryPath: layer.relativeEntryPath,
      relativeDsmPath: layer.relativeDsmPath,
      sceneFilePath: sceneFilePath ?? undefined,
      format: layer.format,
    })

    if (!res.ok) {
      const entry: ObliqueLayerRuntimeEntry = {
        layerId: layer.id,
        authState: res.missingPath ? 'missing' : 'error',
        missingPath: res.missingPath,
        errorMessage: res.error ?? '无法授权倾斜摄影路径',
      }
      runtimeCache.set(layer.id, entry)
      emitObliqueRuntimeChange()
      return entry
    }

    const entry: ObliqueLayerRuntimeEntry = {
      layerId: layer.id,
      authState: 'authorized',
      entryUrl: res.entryUrl,
      dsmUrl: res.dsmUrl,
      worldFileText: res.worldFileText,
      prjText: res.prjText,
      metadataXmlText: res.metadataXmlText,
      meshUrls: res.meshUrls,
    }
    runtimeCache.set(layer.id, entry)
    emitObliqueRuntimeChange()
    return entry
  } catch (err) {
    const entry: ObliqueLayerRuntimeEntry = {
      layerId: layer.id,
      authState: 'error',
      errorMessage: err instanceof Error ? err.message : String(err),
    }
    runtimeCache.set(layer.id, entry)
    emitObliqueRuntimeChange()
    return entry
  }
}

/**
 * 打开 .esscene 或从自动保存恢复后调用：重新授权所有图层路径并填充流式 URL 缓存。
 */
export async function rehydrateObliqueLayersFromScene(
  sceneApi: SceneApiInstance,
  sceneFilePath?: string | null,
): Promise<{ total: number; authorized: number; missing: number }> {
  runtimeCache.clear()
  const layers = readSceneObliqueLayers(sceneApi)
  if (layers.length === 0) {
    emitObliqueRuntimeChange()
    return { total: 0, authorized: 0, missing: 0 }
  }

  let authorized = 0
  let missing = 0
  await Promise.all(
    layers.map(async (layer) => {
      const rt = await authorizeAndCacheObliqueLayer(layer, sceneFilePath)
      if (rt.authState === 'authorized') authorized++
      else if (rt.authState === 'missing') missing++
    }),
  )
  return { total: layers.length, authorized, missing }
}

/**
 * 轻量估算场景可见工程模型的水平中心 [centerX, centerZ]（供无 GeoOrigin 智能居中模式精确对准模型）。
 */
export function computeSceneModelCenterXZ(
  sceneApi: SceneApiInstance,
  doc?: Readonly<SceneDocument>,
): [number, number] | undefined {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  let count = 0
  const objects = doc ? Object.values(doc.objects) : sceneApi.listObjects()
  for (const obj of objects) {
    if (obj.kind !== 'mesh' || !obj.visible) continue
    if (obj.userData?.highlightZone || isGeoMetaHostObject(obj)) continue
    const pos = obj.transform?.position
    if (!Array.isArray(pos) || pos.length < 3) continue
    const x = Number(pos[0])
    const z = Number(pos[2])
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
    count++
  }
  if (count === 0 || !Number.isFinite(minX)) return undefined
  return [(minX + maxX) * 0.5, (minZ + maxZ) * 0.5]
}

/**
 * 构造注入 ViewportFrame.obliqueLayers 的纯渲染输入数组。
 */
export function buildObliqueLayerRenderItems(
  sceneApi: SceneApiInstance,
  sceneGroundY?: number,
  sceneModelCenterXZ?: [number, number],
  doc?: Readonly<SceneDocument>,
): ObliqueLayerRenderItem[] {
  const layers = readSceneObliqueLayers(sceneApi, doc)
  if (layers.length === 0) return []

  const items: ObliqueLayerRenderItem[] = []
  for (const layer of layers) {
    const rt = runtimeCache.get(layer.id)
    if (!rt || rt.authState !== 'authorized' || !rt.entryUrl) continue
    items.push({
      config: layer,
      entryUrl: rt.entryUrl,
      ...(rt.dsmUrl ? { dsmUrl: rt.dsmUrl } : {}),
      ...(rt.worldFileText ? { worldFileText: rt.worldFileText } : {}),
      ...(rt.prjText ? { prjText: rt.prjText } : {}),
      ...(rt.metadataXmlText ? { metadataXmlText: rt.metadataXmlText } : {}),
      ...(rt.meshUrls ? { meshUrls: rt.meshUrls } : {}),
      ...(sceneGroundY !== undefined && Number.isFinite(sceneGroundY) ? { sceneGroundY } : {}),
      ...(sceneModelCenterXZ ? { sceneModelCenterXZ } : {}),
    })
  }
  return items
}

// ── 自动探测场景现有 DWG / 模型大地原点 ────────────────────────────────

export function detectSceneCandidateGeoOrigin(sceneApi: SceneApiInstance): SceneGeoOriginCandidate {
  const existing = readSceneGeoOrigin(sceneApi)
  if (existing) {
    return {
      found: true,
      sourceKind: 'existing-geo-origin',
      sourceLabel: `当前场景已绑定大地原点（${existing.crs}）`,
      rawCoords: [existing.originEasting, existing.originNorthing, existing.originElevation],
      suggestedGeoOrigin: existing,
    }
  }

  const doc = sceneApi.getDocument()
  const objects = Object.values(doc.objects)

  // 0. 扫描工程场景根节点自定义大地坐标元数据（如 build-xingshan-bridge.mjs 写入的 originE/originN/crs/chordVecNE）
  for (const obj of objects) {
    const ud = obj.userData as Record<string, unknown> | undefined
    if (!ud) continue
    const oe = Number(ud.originE)
    const on = Number(ud.originN)
    if (!Number.isFinite(oe) || !Number.isFinite(on)) continue
    if (Math.abs(oe) <= 1000 && Math.abs(on) <= 1000) continue
    const rawCrs = typeof ud.crs === 'string' && ud.crs.trim().length > 0 ? ud.crs.trim() : undefined
    const det = detectChineseCrsFromCoords(oe, on)
    const resolvedCrs = rawCrs ? normalizeCrsString(rawCrs) : det.suggestedCrs ?? det.candidateCrs[0] ?? 'EPSG:4549'
    let northRotationDeg: number | undefined
    const chord = ud.chordVecNE as { dn?: unknown; de?: unknown } | undefined
    if (chord && typeof chord === 'object') {
      const dn = Number(chord.dn)
      const de = Number(chord.de)
      if (Number.isFinite(dn) && Number.isFinite(de) && Math.hypot(dn, de) > 1e-6) {
        northRotationDeg = Number(((Math.atan2(-dn, de) * 180) / Math.PI).toFixed(6))
      }
    }
    const elev =
      typeof ud.originElevation === 'number' && Number.isFinite(ud.originElevation) ? ud.originElevation : 0
    return {
      found: true,
      sourceKind: 'bridge-meta-origin',
      sourceLabel: `已从工程模型「${obj.name || '主工程'}」自动探测到大地原点与弦向偏角`,
      rawCoords: [oe, on, elev],
      detection: det,
      suggestedGeoOrigin: {
        crs: resolvedCrs,
        originEasting: oe,
        originNorthing: on,
        originElevation: elev,
        ...(northRotationDeg !== undefined ? { northRotationDeg } : {}),
        heightDatum: 'cgcs-1985',
      },
    }
  }

  // 1. 优先扫描 plugin-dwg（userData.source === 'dwg'）写入的 origin + baseY / absoluteBaseY
  //    场景 Y=0 对应的真实基准海拔 = absoluteBaseY - baseY（归零与非归零模式均精确等于 datumOffset）
  const dwgFirst = [
    ...objects.filter((o) => (o.userData as Record<string, unknown> | undefined)?.source === 'dwg'),
    ...objects.filter((o) => (o.userData as Record<string, unknown> | undefined)?.source !== 'dwg'),
  ]

  let dwgOrigin: { x: number; y: number } | null = null
  let dwgHostName = ''
  let exactDwgElevation: number | undefined
  let fallbackDwgElevation: number | undefined

  for (const obj of dwgFirst) {
    const ud = obj.userData as Record<string, unknown> | undefined
    if (!ud) continue

    if (exactDwgElevation === undefined) {
      if (typeof ud.datumOffset === 'number' && Number.isFinite(ud.datumOffset)) {
        exactDwgElevation = ud.datumOffset
      } else if (
        typeof ud.absoluteBaseY === 'number' &&
        Number.isFinite(ud.absoluteBaseY) &&
        typeof ud.baseY === 'number' &&
        Number.isFinite(ud.baseY)
      ) {
        exactDwgElevation = ud.absoluteBaseY - ud.baseY
      } else if (
        fallbackDwgElevation === undefined &&
        typeof ud.absoluteBaseY === 'number' &&
        Number.isFinite(ud.absoluteBaseY) &&
        Math.abs(ud.absoluteBaseY) > 1
      ) {
        fallbackDwgElevation = ud.absoluteBaseY
      }
    }

    if (!dwgOrigin && ud.origin && typeof ud.origin === 'object') {
      const o = ud.origin as { x?: unknown; y?: unknown } | unknown[]
      const ox = Array.isArray(o) ? Number(o[0]) : Number((o as { x?: unknown }).x)
      const oy = Array.isArray(o) ? Number(o[1]) : Number((o as { y?: unknown }).y)
      if (Number.isFinite(ox) && Number.isFinite(oy) && (Math.abs(ox) > 1000 || Math.abs(oy) > 1000)) {
        dwgOrigin = { x: ox, y: oy }
        dwgHostName = obj.name || 'CAD 翻模'
      }
    }
  }

  if (dwgOrigin) {
    const detection = detectChineseCrsFromCoords(dwgOrigin.x, dwgOrigin.y)
    const elev = exactDwgElevation ?? fallbackDwgElevation ?? 0
    return {
      found: true,
      sourceKind: 'dwg-origin',
      sourceLabel: `已从 CAD 翻模「${dwgHostName}」自动探测到图纸原点`,
      rawCoords: [dwgOrigin.x, dwgOrigin.y, elev],
      detection,
      suggestedGeoOrigin: {
        crs: detection.suggestedCrs ?? detection.candidateCrs[0] ?? 'EPSG:4526',
        originEasting: detection.normalizedEasting,
        originNorthing: detection.normalizedNorthing,
        originElevation: elev,
        eastNorthSwapped: detection.eastNorthSwapped,
        heightDatum: 'cgcs-1985',
      },
    }
  }

  // 2. 扫描通用三维模型导入保存的 userData.rawOrigin（大坐标 > 10000 m）
  for (const obj of objects) {
    const ud = obj.userData as Record<string, unknown> | undefined
    const raw = ud?.rawOrigin
    if (!Array.isArray(raw) || raw.length < 3) continue
    const rx = Number(raw[0])
    const ry = Number(raw[1])
    const rz = Number(raw[2])
    if (!Number.isFinite(rx) || !Number.isFinite(ry) || !Number.isFinite(rz)) continue
    if (Math.abs(rx) <= 10_000 && Math.abs(rz) <= 10_000) continue

    // Three.js Y-up: X=E, Y=Elev, Z=-N（如果原始模型未取反则 Z≈+N，取正值供分带探测）
    const candidateNorth = rz < -10_000 ? -rz : rz
    const detection = detectChineseCrsFromCoords(rx, candidateNorth)
    return {
      found: true,
      sourceKind: 'model-raw-origin',
      sourceLabel: `已从导入模型「${obj.name}」自动探测到大坐标原点`,
      rawCoords: [rx, candidateNorth, ry],
      detection,
      suggestedGeoOrigin: {
        crs: detection.suggestedCrs ?? detection.candidateCrs[0] ?? 'EPSG:4526',
        originEasting: detection.normalizedEasting,
        originNorthing: detection.normalizedNorthing,
        originElevation: ry,
        eastNorthSwapped: detection.eastNorthSwapped,
        heightDatum: 'cgcs-1985',
      },
    }
  }

  return {
    found: false,
    sourceKind: 'none',
    sourceLabel: '当前场景尚未绑定大地坐标系原点',
  }
}

/**
 * 统计当前场景中所有可见工程模型网格的局部包围盒（供贴合底面与自动挖洞/压平使用）。
 */
export function computeSceneModelBounds(
  sceneApi: SceneApiInstance,
  getObjectBox: (id: string) => { min: [number, number, number]; max: [number, number, number] } | null,
): SceneModelBounds | null {
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  let meshCount = 0

  for (const obj of sceneApi.listObjects()) {
    if (obj.kind !== 'mesh' || !obj.visible) continue
    if (obj.userData?.highlightZone || isGeoMetaHostObject(obj)) continue
    const box = getObjectBox(obj.id as string)
    if (!box) continue
    minX = Math.min(minX, box.min[0])
    minY = Math.min(minY, box.min[1])
    minZ = Math.min(minZ, box.min[2])
    maxX = Math.max(maxX, box.max[0])
    maxY = Math.max(maxY, box.max[1])
    maxZ = Math.max(maxZ, box.max[2])
    meshCount++
  }

  if (meshCount === 0 || !Number.isFinite(minX)) return null
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    center: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
    meshCount,
  }
}

/**
 * 估算工程模型地面标高（自动过滤深入地下的桩基/地下构件，避免被 -90m 钻孔灌注桩拖入地底）。
 */
export function computeSceneModelGroundY(
  sceneApi: SceneApiInstance,
  getObjectBox: (id: string) => { min: [number, number, number]; max: [number, number, number] } | null,
): { y: number; sourceLabel: string } | null {
  let surfaceMinY = Infinity
  let allMinY = Infinity

  for (const obj of sceneApi.listObjects()) {
    if (obj.kind !== 'mesh' || !obj.visible) continue
    if (obj.userData?.highlightZone || isGeoMetaHostObject(obj)) continue
    const box = getObjectBox(obj.id as string)
    if (!box || !Number.isFinite(box.min[1]) || !Number.isFinite(box.max[1])) continue
    if (box.min[1] < allMinY) allMinY = box.min[1]

    const isPile =
      obj.component?.kind === 'pile' ||
      /桩基|灌注桩|钻孔桩|\bpile\b/i.test(obj.name || '') ||
      (Array.isArray(obj.tags) && obj.tags.some((t) => /桩基|桩/i.test(t)))
    if (isPile) continue

    // 排除完全位于地下深处的地下构件
    if (box.max[1] <= -1) continue
    if (box.min[1] < surfaceMinY) surfaceMinY = box.min[1]
  }

  if (Number.isFinite(surfaceMinY)) {
    return { y: surfaceMinY, sourceLabel: '模型地上底面（已自动排除地下桩基）' }
  }
  if (Number.isFinite(allMinY)) {
    return { y: allMinY, sourceLabel: '模型最底面' }
  }
  return null
}
