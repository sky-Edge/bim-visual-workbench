/**
 * sceneApi 实现。
 *
 * 持久化已接文件系统：saveTo / loadFrom / recoverFromDisk 走注入的 FileIo
 * （主进程用 @bimvz/scene-core/node-io，渲染进程自己实现）。未注入时抛 E_NOT_IMPLEMENTED。
 *
 * 相机与灯光都是场景对象：createCamera / createLight 同时建对象，
 * deleteObject 级联删记录，buildFrameState 按对象可见性过滤灯光。
 *
 * 动画采样在这里做：buildFrameState 收到 time + animationId 会算出覆盖后的矩阵，
 * 时间轴只负责给时间。
 */

import {
  CAMERA_DEFAULTS,
  DEFAULT_ATMOSPHERE,
  MAT4_IDENTITY,
  LIGHT_DEFAULTS,
  MATERIAL_DEFAULTS,
  SceneError,
  composeMatrix,
  createEmptyDocument,
  deserializeGeometry,
  invalidArg,
  mat4Multiply,
  newAnimationId,
  newCameraId,
  newLayerId,
  newLightId,
  newMaterialId,
  newObjectId,
  notFound,
  serializeGeometry,
  type Animation,
  type AnimationId,
  type Camera,
  type CameraId,
  type ComponentRef,
  type CreateObjectSpec,
  type GeometryData,
  type HistoryState,
  type Keyframe,
  type LayerId,
  type Light,
  type LightId,
  type Mat4,
  type Material,
  type MaterialId,
  type ObjectFilter,
  type ObjectId,
  type ObjectPatch,
  type SceneApi,
  type SceneDocument,
  type SceneEventName,
  type SceneLayer,
  type SceneObject,
  type SceneSettings,
  type SceneStats,
  type SerializedGeometry,
  type AutoSaveOptions,
  type CreateCameraSpec,
  type CreateLightSpec,
  type CreateMaterialSpec,
  type DuplicateOptions,
  type MaterialPatch,
  type SceneEvents,
  type RenderFrameState,
  type RenderItem,
  type BuildFrameOptions,
  type AtmosphereState,
} from '@bimvz/core-types'
import { buildComponent, isRegisteredKind } from '@bimvz/component-lib'
import { lookAtView, orthographic, perspective } from './matrix.js'
import { sampleAnimation, type SampledState } from './sample.js'
import { CommandStack, command } from './command.js'
import { EventBus } from './events.js'
import { assertDocument, checkDocument } from './validate.js'
import { writeAtomic, type FileIo } from './io.js'

/** 快速深拷贝：纯 JSON 数据递归浅/深拷贝，语义与 JSON 往返一致但跳过序列化/解析开销 */
function clone<T>(v: T): T {
  if (v === null || typeof v !== 'object') return v
  if (Array.isArray(v)) {
    const len = v.length
    const out = new Array(len)
    for (let i = 0; i < len; i++) {
      const item = v[i]
      out[i] = item === undefined ? null : clone(item)
    }
    return out as unknown as T
  }
  const out: Record<string, unknown> = {}
  const src = v as Record<string, unknown>
  for (const k in src) {
    if (Object.prototype.hasOwnProperty.call(src, k)) {
      const val = src[k]
      if (val !== undefined) out[k] = clone(val)
    }
  }
  return out as T
}

const listSetCache = new WeakMap<string[], Set<string>>()

function getListSet(list: string[]): Set<string> | null {
  if (list.length <= 32) return listSetCache.get(list) ?? null
  let set = listSetCache.get(list)
  if (!set) {
    set = new Set(list)
    listSetCache.set(list, set)
  }
  return set
}

function pushId(list: string[], id: string, index?: number): void {
  const set = getListSet(list)
  if (set) {
    if (set.has(id)) return
    set.add(id)
  } else {
    if (list.includes(id)) return
  }
  if (index === undefined || index < 0 || index > list.length) list.push(id)
  else list.splice(index, 0, id)
}

function dropId(list: string[], id: string): void {
  const set = listSetCache.get(list)
  if (set) {
    if (!set.has(id)) return
    set.delete(id)
  }
  const i = list.indexOf(id)
  if (i >= 0) list.splice(i, 1)
}

/** 取某对象在父级 children（或根列表）里的位置 */
function slotOf(doc: SceneDocument, id: string): { list: string[]; index: number } | null {
  const o = doc.objects[id]
  if (!o) return null
  if (o.parentId === null) {
    const list = doc.rootIds as string[]
    const i = list.indexOf(id)
    return i >= 0 ? { list: doc.rootIds as string[], index: i } : null
  }
  const parent = doc.objects[o.parentId]
  if (!parent) return null
  const list = parent.children as string[]
  const i = list.indexOf(id)
  return i >= 0 ? { list: parent.children as string[], index: i } : null
}

/** 收集子树（含自己），父在前子在后 */
function collectSubtree(doc: SceneDocument, rootId: string): SceneObject[] {
  const out: SceneObject[] = []
  const walk = (id: string): void => {
    const o = doc.objects[id]
    if (!o) return
    out.push(o)
    for (const c of o.children) walk(c)
  }
  walk(rootId)
  return out
}

/** id 是否是 ancestorId 的后代 */
function isDescendant(doc: SceneDocument, ancestorId: string, id: string): boolean {
  let cur = doc.objects[id]
  while (cur && cur.parentId) {
    if (cur.parentId === ancestorId) return true
    cur = doc.objects[cur.parentId]
  }
  return false
}

export interface SceneApiOptions {
  /** 历史栈深度，默认 200 */
  historyLimit?: number
  /** 装载时是否校验，默认 true */
  validateOnLoad?: boolean
  /**
   * 文件读写实现。不传则在第一次落盘时懒加载 Node fs。
   * 渲染进程里请传入基于 IPC 或 IndexedDB 的实现。
   */
  io?: FileIo
}

export function createSceneApi(initial?: SceneDocument, options: SceneApiOptions = {}): SceneApi {
  const validateOnLoad = options.validateOnLoad !== false
  let doc: SceneDocument = initial ? clone(initial) : createEmptyDocument('未命名场景')
  if (initial && validateOnLoad) assertDocument(doc)

  const stack = new CommandStack(options.historyLimit ?? 200)
  const bus = new EventBus()
  let dirty = false
  let snapshot: string | null = null
  let autoTimer: ReturnType<typeof setInterval> | null = null
  /**
   * 几何缓存：
   * 1. componentGeoPool 按组件参数签名跨对象共享不可变 GeometryData（2 万同型桩基只算 1 次、省 95%+ 内存）
   * 2. geoCache 按对象 id 缓存最新命中，拖动相机热路径零计算
   */
  const geoCache = new Map<string, { key: string; geo: GeometryData | null }>()
  const componentGeoPool = new Map<string, GeometryData | null>()
  const componentKeyCache = new WeakMap<object, string>()

  /** 导入几何的运行时仓库：文档只存键，几何本体在这里 */
  const importedGeos = new Map<string, GeometryData>()

  /** 将文档内携带的 importedGeometries 恢复到运行时仓库，并剥离文档内冗余副本 */
  const hydrateImportedGeos = (d: SceneDocument): void => {
    importedGeos.clear()
    if (!d.importedGeometries) return
    for (const [key, raw] of Object.entries(d.importedGeometries)) {
      if (raw && Array.isArray(raw.positions) && Array.isArray(raw.indices)) {
        importedGeos.set(key, deserializeGeometry(raw))
      }
    }
    delete d.importedGeometries
  }

  /** 序列化文档，并把当前被引用的导入几何一并打包落盘（无导入几何时不写该字段） */
  const serializeDoc = (): string => {
    const used: Record<string, SerializedGeometry> = {}
    let hasImported = false
    for (const o of Object.values(doc.objects)) {
      const k = o.importedGeometryKey
      if (!k || used[k]) continue
      const g = importedGeos.get(k)
      if (g) {
        used[k] = serializeGeometry(g)
        hasImported = true
      }
    }
    const payload: SceneDocument = hasImported ? { ...doc, importedGeometries: used } : doc
    // 几何数组可能有数千万项；逐项缩进会将几百 MB 的模型膨胀到 V8 单字符串上限，
    // 导致手动保存报 Invalid string length（同一场景的紧凑自动保存却正常）。
    // 所有持久化入口统一使用无损紧凑 JSON，不改文件结构与数值精度。
    return JSON.stringify(payload)
  }

  // 初始文档若自带持久化导入几何，启动时直接恢复进仓库
  hydrateImportedGeos(doc)

  /** 参数键：键排序后再拼，避免 {a,b} 和 {b,a} 被当成两组；按引用缓存以加速热路径 */
  const paramKey = (c: ComponentRef): string => {
    const cached = componentKeyCache.get(c)
    if (cached !== undefined) return cached
    const params = c.params as Record<string, unknown>
    const ks = Object.keys(params)
    if (ks.length > 1) ks.sort()
    let key = c.kind
    for (let i = 0; i < ks.length; i++) {
      const k = ks[i]!
      const v = params[k]
      const vs =
        typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean' || v === null
          ? String(v)
          : JSON.stringify(v)
      key += (i === 0 ? '|' : '&') + k + '=' + vs
    }
    componentKeyCache.set(c, key)
    return key
  }

  let io: FileIo | null = options.io ?? null
  /**
   * 文件能力必须由运行环境注入：
   * 主进程用 node-io 的 createNodeFileIo，渲染进程用 IPC / IndexedDB 实现。
   * 引擎不自己加载 node 模块 —— 那会让渲染进程的打包产物里留一个空壳。
   */
  const ensureIo = async (): Promise<FileIo> => {
    if (!io) {
      throw new SceneError('E_NOT_IMPLEMENTED', 'file io not injected', {
        hint: 'pass { io } to createSceneApi; main process can use createNodeFileIo from @bimvz/scene-core/node-io',
      })
    }
    return io
  }
  /** 校验一段文本是不是合法场景 */
  const verifyText = (text: string): string | null => {
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch (e) {
      return `JSON 解析失败：${(e as Error).message}`
    }
    const errs = checkDocument(parsed)
    return errs.length ? errs[0] : null
  }

  /**
   * 文档版本号：任何写操作 +1。
   * buildFrameState 用它判断 items 能不能复用 —— 拖相机时场景没动，
   * 2 万构件重算一遍矩阵要 50ms，缓存命中后只剩算相机矩阵的几微秒。
   */
  let docRevision = 0
  let itemsCache: {
    rev: number
    animKey: string | null
    items: RenderItem[]
    materialsSnap: Record<string, Material>
  } | null = null
  let frameDocIndex: {
    rev: number
    meshes: SceneObject[]
    cameraObjs: SceneObject[]
    lightObjs: SceneObject[]
  } | null = null

  const ensureFrameDocIndex = () => {
    if (frameDocIndex && frameDocIndex.rev === docRevision) return frameDocIndex
    const meshes: SceneObject[] = []
    const cameraObjs: SceneObject[] = []
    const lightObjs: SceneObject[] = []
    const objs = doc.objects
    for (const id in objs) {
      if (!Object.prototype.hasOwnProperty.call(objs, id)) continue
      const o = objs[id]!
      if (o.kind === 'mesh') meshes.push(o)
      else if (o.kind === 'camera') cameraObjs.push(o)
      else if (o.kind === 'light') lightObjs.push(o)
    }
    frameDocIndex = { rev: docRevision, meshes, cameraObjs, lightObjs }
    return frameDocIndex
  }

  const markDirty = (): void => {
    dirty = true
    docRevision++
    doc.meta.updatedAt = Date.now()
    bus.emit('document:dirty', { dirty: true })
  }

  const emitHistory = (): void => {
    bus.emit('history:changed', stack.state())
  }

  /** 跑一条命令，统一收尾：脏标记 + 历史事件 */
  const run = (cmd: { label: string; do: (d: SceneDocument) => void; undo: (d: SceneDocument) => void }): void => {
    stack.run(cmd, doc)
    markDirty()
    emitHistory()
  }

  const requireObject = (id: ObjectId): SceneObject => {
    const o = doc.objects[id]
    if (!o) throw notFound('object', id)
    return o
  }

  /** 图层是否锁定（用于拦截对象编辑与删除） */
  const lockedLayerOf = (o: SceneObject): LayerId | null => {
    if (!o.layerId) return null
    const l = doc.layers[o.layerId]
    return l?.locked ? o.layerId : null
  }

  /** 可见性：自身可见 + 所有祖先可见 + 所属图层可见 */
  const isObjectVisible = (id: string, cache = new Map<string, boolean>()): boolean => {
    const hit = cache.get(id)
    if (hit !== undefined) return hit
    const o = doc.objects[id]
    if (!o || !o.visible) {
      cache.set(id, false)
      return false
    }
    if (o.layerId) {
      const l = doc.layers[o.layerId]
      if (l && !l.visible) {
        cache.set(id, false)
        return false
      }
    }
    const ok = o.parentId ? isObjectVisible(o.parentId, cache) : true
    cache.set(id, ok)
    return ok
  }

  /** 动画关键帧显隐覆盖：自身及祖先在当前时刻任一设为 visible=false 即隐藏（支持整机/分组显隐关键帧） */
  const isSampledVisible = (
    id: string,
    sampled: Map<string, SampledState>,
    cache: Map<string, boolean>,
  ): boolean => {
    const hit = cache.get(id)
    if (hit !== undefined) return hit
    const st = sampled.get(id)
    if (st?.visible === false) {
      cache.set(id, false)
      return false
    }
    const o = doc.objects[id]
    const ok = o?.parentId ? isSampledVisible(o.parentId, sampled, cache) : true
    cache.set(id, ok)
    return ok
  }

  const isIdentityTransform = (
    p: readonly [number, number, number],
    r: readonly [number, number, number, number],
    s: readonly [number, number, number],
  ): boolean =>
    p[0] === 0 &&
    p[1] === 0 &&
    p[2] === 0 &&
    r[0] === 0 &&
    r[1] === 0 &&
    r[2] === 0 &&
    r[3] === 1 &&
    s[0] === 1 &&
    s[1] === 1 &&
    s[2] === 1

  /** 带动画覆盖的世界矩阵：override 里有的属性优先于文档；同帧内父级矩阵记忆化复用 */
  const worldMatrixWith = (
    id: string,
    over: Map<string, SampledState> | null,
    cache?: Map<string, Mat4>,
  ): Mat4 => {
    if (cache) {
      const hit = cache.get(id)
      if (hit) return hit
    }
    const o = doc.objects[id]
    if (!o) return MAT4_IDENTITY
    const s = over?.get(o.id)
    const pos = s?.position ?? o.transform.position
    const rot = s?.rotation ?? o.transform.rotation
    const scl = s?.scale ?? o.transform.scale
    const localIdent = isIdentityTransform(pos, rot, scl)

    let res: Mat4
    if (!o.parentId) {
      res = localIdent ? MAT4_IDENTITY : composeMatrix(pos, rot, scl)
    } else {
      const parentMat = worldMatrixWith(o.parentId, over, cache)
      if (localIdent) {
        res = parentMat
      } else if (parentMat === MAT4_IDENTITY) {
        res = composeMatrix(pos, rot, scl)
      } else {
        res = mat4Multiply(parentMat, composeMatrix(pos, rot, scl))
      }
    }
    if (cache) cache.set(id, res)
    return res
  }

  /**
   * 灯光按「灯光对象」收：对象隐藏、图层隐藏、父级隐藏都不发光。
   * 关键帧打了 light.intensity 时用采样值覆盖 —— 返回副本，不动 doc.lights。
   */
  const collectLights = (
    sampled: Map<string, SampledState> | null,
    visCache: Map<string, boolean>,
    lightObjs: SceneObject[],
  ): Light[] => {
    if (!lightObjs.length) return Object.values(doc.lights) // 老文档没有灯光对象，退回全量
    const out: Light[] = []
    for (let i = 0; i < lightObjs.length; i++) {
      const o = lightObjs[i]!
      if (!isObjectVisible(o.id, visCache)) continue
      const l = o.lightId ? doc.lights[o.lightId] : undefined
      if (!l) continue
      const s = sampled?.get(o.id)
      out.push(s?.intensity !== undefined ? { ...l, intensity: s.intensity } : l)
    }
    return out
  }

  /** 全场三角形数：走几何缓存，第一次统计会生成全部几何，之后是查表 */
  const countTriangles = (): number => {
    let n = 0
    for (const o of Object.values(doc.objects)) {
      if (o.kind !== 'mesh' || (!o.component && !o.importedGeometryKey)) continue
      const g = api.getGeometry(o.id)
      if (g) n += g.indices.length / 3
    }
    return n
  }

  const requireMaterial = (id: MaterialId): Material => {
    const m = doc.materials[id]
    if (!m) throw notFound('material', id)
    return m
  }

  const api: SceneApi = {
    /* ---------------- 文档 ---------------- */

    /** 返回深拷贝：外部拿到的不是活引用，改了也不会影响场景 */
    getDocument: () => clone(doc),

    getStats(): SceneStats {
      const objs = Object.values(doc.objects)
      return {
        objects: objs.length,
        meshes: objs.filter((o) => o.kind === 'mesh').length,
        cameras: objs.filter((o) => o.kind === 'camera').length,
        lights: objs.filter((o) => o.kind === 'light').length,
        materials: Object.keys(doc.materials).length,
        keyframes: Object.values(doc.animations).reduce((n, a) => n + a.keyframes.length, 0),
        triangles: countTriangles(),
      }
    },

    isDirty: () => dirty,

    /* ---------------- 对象：读 ---------------- */

    getObject: (id) => doc.objects[id] ?? null,

    listObjects(filter?: ObjectFilter): SceneObject[] {
      let list = Object.values(doc.objects)
      if (filter) {
        if (filter.kind) list = list.filter((o) => o.kind === filter.kind)
        if (filter.layerId) list = list.filter((o) => o.layerId === filter.layerId)
        if (filter.tags && filter.tags.length) {
          list = list.filter((o) => filter.tags!.every((t) => o.tags.includes(t)))
        }
        if (filter.nameContains) {
          const q = filter.nameContains.toLowerCase()
          list = list.filter((o) => o.name.toLowerCase().includes(q))
        }
        if (filter.visibleOnly) {
          // 与 buildFrameState 同口径：自身 + 祖先 + 图层都可见才算可见
          const cache = new Map<string, boolean>()
          list = list.filter((o) => isObjectVisible(o.id, cache))
        }
      }
      return list
    },

    getChildren(id) {
      const o = doc.objects[id]
      if (!o) return []
      return o.children.map((c) => doc.objects[c]).filter(Boolean)
    },

    getPath(id) {
      const path: ObjectId[] = []
      let cur = doc.objects[id]
      while (cur) {
        path.unshift(cur.id)
        cur = cur.parentId ? doc.objects[cur.parentId] : (undefined as never)
      }
      return path
    },

    getWorldMatrix(id): Mat4 {
      const chain: SceneObject[] = []
      let cur = doc.objects[id]
      while (cur) {
        chain.unshift(cur)
        cur = cur.parentId ? doc.objects[cur.parentId] : (undefined as never)
      }
      let m = composeMatrix([0, 0, 0], [0, 0, 0, 1], [1, 1, 1])
      for (const o of chain) {
        m = mat4Multiply(m, composeMatrix(o.transform.position, o.transform.rotation, o.transform.scale))
      }
      return m
    },

    getGeometry(id): GeometryData | null {
      const o = doc.objects[id]
      if (!o) throw notFound('object', id)
      // 导入物：按键从运行时仓库取，不走参数化生成
      if (o.importedGeometryKey) return importedGeos.get(o.importedGeometryKey) ?? null
      if (!o.component) return null
      if (!isRegisteredKind(o.component.kind)) return null

      const key = paramKey(o.component)
      const hit = geoCache.get(id)
      if (hit && hit.key === key) return hit.geo

      if (componentGeoPool.has(key)) {
        const pooled = componentGeoPool.get(key) ?? null
        geoCache.set(id, { key, geo: pooled })
        return pooled
      }

      let geo: GeometryData | null = null
      try {
        geo = buildComponent(o.component.kind, o.component.params as Record<string, unknown>)
      } catch {
        // 单个构件参数不合法不该让整场渲染失败；返回 null，问题清单里另报
        geo = null
      }
      componentGeoPool.set(key, geo)
      geoCache.set(id, { key, geo })
      return geo
    },

    buildFrameState(opts: BuildFrameOptions): RenderFrameState {
      const atmo: AtmosphereState = doc.settings.atmosphere ?? DEFAULT_ATMOSPHERE
      const width = Math.max(1, Math.round(opts.width))
      const height = Math.max(1, Math.round(opts.height))
      const aspect = width / height
      const time = opts.time ?? 0

      // 动画归属在引擎：时间轴只给时间，插值与缓动在这里做
      const anim = opts.animationId ? doc.animations[opts.animationId] : undefined
      const sampled = anim && anim.keyframes.length > 0 ? sampleAnimation(anim, time) : null
      const idx = ensureFrameDocIndex()
      const visCache = new Map<string, boolean>()

      // 1) 可见 mesh：自身 + 祖先 + 图层，三级都满足才进列表
      //    没有动画且文档没变时直接复用上次的 items 与 materialsSnap —— 拖相机是最高频操作
      const animKey = opts.animationId ? `${opts.animationId}@${time}` : null
      let items: RenderItem[]
      let materials: Record<string, Material>
      if (itemsCache && itemsCache.rev === docRevision && itemsCache.animKey === animKey) {
        items = itemsCache.items
        materials = itemsCache.materialsSnap
      } else {
        items = []
        const matCache = new Map<string, Mat4>()
        const matIds = new Set<string>()
        const defaultMatId = doc.settings.defaultMaterialId ?? null
        const meshes = idx.meshes
        const visSampledCache = sampled ? new Map<string, boolean>() : null
        for (let i = 0; i < meshes.length; i++) {
          const o = meshes[i]!
          if (!isObjectVisible(o.id, visCache)) continue
          if (sampled && visSampledCache && !isSampledVisible(o.id, sampled, visSampledCache)) continue
          const mkey = o.materialId ?? defaultMatId
          if (mkey) matIds.add(mkey)
          items.push({
            objectId: o.id,
            matrix: worldMatrixWith(o.id, sampled, matCache),
            geometryKey: o.id,
            materialKey: mkey,
            castShadow: true,
            receiveShadow: true,
          })
        }
        if (defaultMatId) matIds.add(defaultMatId)
        materials = {}
        for (const id of matIds) {
          const m = doc.materials[id]
          if (m) materials[id] = clone(m)
        }
        itemsCache = { rev: docRevision, animKey, items, materialsSnap: materials }
      }

      // 2) 相机：优先指定对象，否则取第一个相机对象；朝向由 Camera 记录决定
      let camObj = opts.cameraObjectId ? doc.objects[opts.cameraObjectId] : undefined
      if (!camObj || camObj.kind !== 'camera') {
        camObj = idx.cameraObjs[0]
      }
      const cam = camObj?.cameraId ? doc.cameras[camObj.cameraId] : undefined
      const camSample = camObj ? sampled?.get(camObj.id) : undefined
      // 眼睛与目标点走关键帧优先级最高：camera.position / camera.target
      // 相机对象的 transform 不参与取景（契约规定），所以这里不读 o.transform
      const eye: [number, number, number] = camSample?.eye
        ? [...camSample.eye]
        : cam
          ? [...cam.position]
          : [60, 35, 60]
      const target: [number, number, number] = camSample?.target
        ? [...camSample.target]
        : cam
          ? [...cam.target]
          : [0, 5, 0]
      const near = cam?.near ?? 0.5
      const far = cam?.far ?? 3000
      const fov = camSample?.fov ?? cam?.fov ?? 38
      const orthoHeight = cam?.orthoHeight ?? 80
      const projection = cam?.projection ?? 'perspective'

      return {
        time,
        animationId: opts.animationId ?? null,
        camera: {
          viewMatrix: lookAtView(eye, target),
          projectionMatrix:
            projection === 'orthographic'
              ? orthographic(orthoHeight, aspect, near, far)
              : perspective(fov, aspect, near, far),
          position: eye,
          near,
          far,
          fov,
          orthoHeight,
          projection,
        },
        lights: collectLights(sampled, visCache, idx.lightObjs),
        atmosphere: atmo,
        materials,
        defaultMaterialId: doc.settings.defaultMaterialId,
        items,
        width,
        height,
        transparentBackground: opts.transparentBackground ?? false,
        quality: opts.quality ?? 'preview',
      }
    },

    /* ---------------- 对象：写 ---------------- */

    createObject(spec: CreateObjectSpec): ObjectId {
      if (!spec.name) throw invalidArg('name is required')
      const parentId = spec.parentId ?? null
      if (parentId && !doc.objects[parentId]) throw notFound('object', parentId)

      const id = newObjectId()
      const obj: SceneObject = {
        id,
        name: spec.name,
        kind: spec.kind,
        parentId,
        children: [],
        transform: {
          position: spec.transform?.position ?? [0, 0, 0],
          rotation: spec.transform?.rotation ?? [0, 0, 0, 1],
          scale: spec.transform?.scale ?? [1, 1, 1],
        },
        visible: true,
        locked: false,
        tags: spec.tags ? [...spec.tags] : [],
        ...(spec.component ? { component: spec.component } : {}),
        ...(spec.importedGeometryKey ? { importedGeometryKey: spec.importedGeometryKey } : {}),
        ...(spec.materialId ? { materialId: spec.materialId } : {}),
        ...(spec.cameraId ? { cameraId: spec.cameraId } : {}),
        ...(spec.lightId ? { lightId: spec.lightId } : {}),
        ...(spec.annotation ? { annotation: spec.annotation } : {}),
        ...(spec.layerId ? { layerId: spec.layerId } : {}),
        ...(spec.userData ? { userData: spec.userData } : {}),
      }
      const snapshotObj = clone(obj)

      run(
        command(
          `创建 ${spec.name}`,
          (d) => {
            d.objects[id] = clone(snapshotObj)
            if (parentId) pushId(d.objects[parentId].children, id)
            else pushId(d.rootIds, id)
          },
          (d) => {
            const cur = d.objects[id]
            if (cur) {
              const slot = slotOf(d, id)
              if (slot) dropId(slot.list, id)
              delete d.objects[id]
            }
          },
        ),
      )
      bus.emit('object:created', { id })
      return id
    },

    updateObject(id: ObjectId, patch: ObjectPatch): void {
      const cur = requireObject(id)
      // 图层锁定不可编辑（需先在图层侧解锁）
      const lockedLayer = lockedLayerOf(cur)
      if (lockedLayer) {
        throw new SceneError('E_LOCKED', 'layer is locked', { id, layerId: lockedLayer })
      }
      // 锁定对象不允许改；唯一例外是这次就是来解锁的
      if (cur.locked && patch.locked !== false) {
        throw new SceneError('E_LOCKED', 'object is locked', { id })
      }
      const before = clone(cur)
      const after = clone(before)

      if (patch.name !== undefined) after.name = patch.name
      if (patch.visible !== undefined) after.visible = patch.visible
      if (patch.locked !== undefined) after.locked = patch.locked
      if (patch.tags !== undefined) after.tags = [...patch.tags]
      if (patch.component !== undefined) after.component = clone(patch.component)
      if (patch.userData !== undefined) after.userData = clone(patch.userData)
      if (patch.materialId !== undefined) {
        if (patch.materialId === null) delete after.materialId
        else {
          requireMaterial(patch.materialId)
          after.materialId = patch.materialId
        }
      }
      if (patch.layerId !== undefined) {
        if (patch.layerId === null) delete after.layerId
        else after.layerId = patch.layerId
      }
      if (patch.transform) {
        after.transform = {
          position: patch.transform.position ? [...patch.transform.position] : [...after.transform.position],
          rotation: patch.transform.rotation ? [...patch.transform.rotation] : [...after.transform.rotation],
          scale: patch.transform.scale ? [...patch.transform.scale] : [...after.transform.scale],
        }
      }

      const changed = Object.keys(patch) as (keyof ObjectPatch)[]
      run(
        command(
          `修改 ${before.name}`,
          (d) => {
            d.objects[id] = clone(after)
          },
          (d) => {
            d.objects[id] = clone(before)
          },
        ),
      )
      bus.emit('object:updated', { id, changed })
    },

    deleteObject(id: ObjectId): void {
      const root = requireObject(id)
      const lockedLayer = lockedLayerOf(root)
      if (lockedLayer) throw new SceneError('E_LOCKED', 'layer is locked', { id, layerId: lockedLayer })
      if (root.locked) throw new SceneError('E_LOCKED', 'object is locked', { id })

      const subtree = collectSubtree(doc, id).map((o) => ({
        obj: clone(o),
        parentId: o.parentId,
        index: o.parentId === null ? doc.rootIds.indexOf(o.id) : doc.objects[o.parentId].children.indexOf(o.id),
      }))
      const removedIds = subtree.map((s) => s.obj.id) as ObjectId[]

      // 删相机/灯光对象时，把对应的记录一并带走，否则会留下没有对象的孤儿记录
      const camIds = subtree
        .filter((s) => s.obj.kind === 'camera' && s.obj.cameraId)
        .map((s) => s.obj.cameraId as CameraId)
      const litIds = subtree
        .filter((s) => s.obj.kind === 'light' && s.obj.lightId)
        .map((s) => s.obj.lightId as LightId)
      const camSnaps = camIds.map((cid) => (doc.cameras[cid] ? clone(doc.cameras[cid]) : null))
      const litSnaps = litIds.map((lid) => (doc.lights[lid] ? clone(doc.lights[lid]) : null))

      run(
        command(
          `删除 ${root.name}`,
          (d) => {
            const slot = slotOf(d, id)
            if (slot) dropId(slot.list, id)
            for (const s of subtree) delete d.objects[s.obj.id]
            for (const cid of camIds) delete d.cameras[cid]
            for (const lid of litIds) delete d.lights[lid]
          },
          (d) => {
            for (let i = subtree.length - 1; i >= 0; i--) {
              const s = subtree[i]
              d.objects[s.obj.id] = clone(s.obj)
            }
            const first = subtree[0]
            if (first.parentId === null) pushId(d.rootIds, first.obj.id, first.index)
            else if (d.objects[first.parentId]) pushId(d.objects[first.parentId].children, first.obj.id, first.index)
            camSnaps.forEach((snap, i) => {
              if (snap) d.cameras[camIds[i]] = clone(snap)
            })
            litSnaps.forEach((snap, i) => {
              if (snap) d.lights[litIds[i]] = clone(snap)
            })
          },
        ),
      )
      for (const oid of removedIds) geoCache.delete(oid)
      bus.emit('object:deleted', { id, removedIds })
    },

    reparent(id: ObjectId, newParentId: ObjectId | null, index?: number): void {
      const obj = requireObject(id)
      const lockedLayer = lockedLayerOf(obj)
      if (lockedLayer) throw new SceneError('E_LOCKED', 'layer is locked', { id, layerId: lockedLayer })
      if (obj.locked) throw new SceneError('E_LOCKED', 'object is locked', { id })
      if (newParentId && !doc.objects[newParentId]) throw notFound('object', newParentId)
      if (newParentId === id) throw new SceneError('E_PARENT_CYCLE', 'cannot parent to self', { id })
      if (newParentId && isDescendant(doc, id, newParentId)) {
        throw new SceneError('E_PARENT_CYCLE', 'cannot parent to own descendant', { id, newParentId })
      }

      const from = obj.parentId
      const oldSlot = slotOf(doc, id)
      if (!oldSlot) throw new SceneError('E_COMMAND_FAILED', 'object has no slot', { id })
      const oldIndex = oldSlot.index

      run(
        command(
          `移动 ${obj.name}`,
          (d) => {
            const s = slotOf(d, id)
            if (s) dropId(s.list, id)
            d.objects[id].parentId = newParentId
            if (newParentId) pushId(d.objects[newParentId].children, id, index)
            else pushId(d.rootIds, id, index)
          },
          (d) => {
            const s = slotOf(d, id)
            if (s) dropId(s.list, id)
            d.objects[id].parentId = from
            if (from) pushId(d.objects[from].children, id, oldIndex)
            else pushId(d.rootIds, id, oldIndex)
          },
        ),
      )
      bus.emit('object:reparented', { id, from, to: newParentId })
    },

    duplicateObject(id: ObjectId, opts?: DuplicateOptions): ObjectId[] {
      const root = requireObject(id)
      const deep = opts?.deep !== false
      const offset = opts?.offset ?? [0, 0, 0]
      const suffix = opts?.suffix ?? '副本'

      const srcs = deep ? collectSubtree(doc, id) : [root]
      const idMap = new Map<string, string>()
      for (const s of srcs) idMap.set(s.id, newObjectId())

      const copies: SceneObject[] = srcs.map((s) => {
        const nid = idMap.get(s.id)!
        const copy: SceneObject = clone(s)
        copy.id = nid as ObjectId
        copy.name = `${s.name} ${suffix}`
        copy.parentId = s.parentId && idMap.has(s.parentId) ? (idMap.get(s.parentId) as ObjectId) : s.parentId
        copy.children = s.children.filter((c) => idMap.has(c)).map((c) => idMap.get(c) as ObjectId)
        copy.transform = {
          position: [s.transform.position[0] + offset[0], s.transform.position[1] + offset[1], s.transform.position[2] + offset[2]],
          rotation: [...s.transform.rotation] as [number, number, number, number],
          scale: [...s.transform.scale] as [number, number, number],
        }
        return copy
      })

      const newRootId = idMap.get(id)!
      const rootParent = root.parentId
      const newIds = [...idMap.values()] as ObjectId[]

      // 相机/灯光对象复制时必须连记录一起复制：
      // 共用一条记录会让改副本等于改原件（拖动一个机位，另一个跟着变）
      const newCameras: { id: CameraId; rec: Camera }[] = []
      const newLights: { id: LightId; rec: Light }[] = []
      for (const c of copies) {
        if (c.kind === 'camera' && c.cameraId) {
          const src = doc.cameras[c.cameraId]
          if (src) {
            const nid = newCameraId()
            newCameras.push({ id: nid, rec: { ...clone(src), id: nid, name: `${src.name} 副本` } })
            c.cameraId = nid
          }
        }
        if (c.kind === 'light' && c.lightId) {
          const src = doc.lights[c.lightId]
          if (src) {
            const nid = newLightId()
            newLights.push({ id: nid, rec: { ...clone(src), id: nid, name: `${src.name} 副本` } })
            c.lightId = nid
          }
        }
      }

      run(
        command(
          `复制 ${root.name}`,
          (d) => {
            for (const c of copies) d.objects[c.id] = clone(c)
            for (const nc of newCameras) d.cameras[nc.id] = clone(nc.rec)
            for (const nl of newLights) d.lights[nl.id] = clone(nl.rec)
            if (rootParent) pushId(d.objects[rootParent].children, newRootId)
            else pushId(d.rootIds, newRootId)
          },
          (d) => {
            const slot = slotOf(d, newRootId)
            if (slot) dropId(slot.list, newRootId)
            for (const c of copies) delete d.objects[c.id]
            for (const nc of newCameras) delete d.cameras[nc.id]
            for (const nl of newLights) delete d.lights[nl.id]
          },
        ),
      )
      return newIds
    },

    setComponent(id: ObjectId, component: ComponentRef): void {
      const obj = requireObject(id)
      const lockedLayer = lockedLayerOf(obj)
      if (lockedLayer) throw new SceneError('E_LOCKED', 'layer is locked', { id, layerId: lockedLayer })
      if (obj.locked) throw new SceneError('E_LOCKED', 'object is locked', { id })
      const before = obj.component ? clone(obj.component) : undefined
      const after = clone(component)
      run(
        command(
          `改参数 ${obj.name}`,
          (d) => {
            d.objects[id].component = clone(after)
          },
          (d) => {
            if (before) d.objects[id].component = clone(before)
            else delete d.objects[id].component
          },
        ),
      )
    },

    registerImportedGeometry(key: string, data: GeometryData): void {
      importedGeos.set(key, data)
      docRevision++
      itemsCache = null
    },

    releaseImportedGeometry(key: string): void {
      if (importedGeos.delete(key)) {
        docRevision++
        itemsCache = null
      }
    },

    /* ---------------- 批量 ---------------- */

    updateObjects(ids: ObjectId[], patch: ObjectPatch): void {
      if (!ids.length) return
      stack.begin(`批量修改 ${ids.length} 个对象`)
      try {
        for (const id of ids) api.updateObject(id, patch)
      } finally {
        stack.end()
      }
    },

    deleteObjects(ids: ObjectId[]): void {
      if (!ids.length) return
      stack.begin(`批量删除 ${ids.length} 个对象`)
      try {
        for (const id of ids) {
          if (doc.objects[id]) api.deleteObject(id)
        }
      } finally {
        stack.end()
      }
    },

    /* ---------------- 材质 ---------------- */

    createMaterial(spec: CreateMaterialSpec): MaterialId {
      const id = newMaterialId()
      const base = MATERIAL_DEFAULTS
      const mat: Material = {
        id,
        name: spec.name,
        preset: spec.preset ?? base.preset,
        baseColor: spec.baseColor ?? [...base.baseColor],
        roughness: spec.roughness ?? base.roughness,
        metalness: spec.metalness ?? base.metalness,
        opacity: spec.opacity ?? base.opacity,
        doubleSided: spec.doubleSided ?? base.doubleSided,
        textureScale: spec.textureScale ?? base.textureScale,
      }
      run(
        command(
          `新建材质 ${spec.name}`,
          (d) => {
            d.materials[id] = clone(mat)
          },
          (d) => {
            delete d.materials[id]
          },
        ),
      )
      bus.emit('material:changed', { id })
      return id
    },

    getMaterial: (id) => doc.materials[id] ?? null,

    listMaterials: () => Object.values(doc.materials),

    updateMaterial(id: MaterialId, patch: MaterialPatch): void {
      const before = clone(requireMaterial(id))
      const after = clone(before)
      Object.assign(after, patch)
      run(
        command(
          `修改材质 ${before.name}`,
          (d) => {
            d.materials[id] = clone(after)
          },
          (d) => {
            d.materials[id] = clone(before)
          },
        ),
      )
      bus.emit('material:changed', { id })
    },

    deleteMaterial(id: MaterialId): void {
      const mat = requireMaterial(id)
      const users = Object.values(doc.objects).filter((o) => o.materialId === id).map((o) => o.id)
      const snapshotMat = clone(mat)
      const wasDefault = doc.settings.defaultMaterialId === id
      // 删掉默认材质时自动顶一个上去：否则 defaultMaterialId 会悬空，
      // 新对象拿不到材质、帧里的 materials 表也缺这一项
      const fallback = wasDefault
        ? (Object.keys(doc.materials).find((k) => k !== id) as MaterialId | undefined) ?? null
        : null

      run(
        command(
          `删除材质 ${mat.name}`,
          (d) => {
            delete d.materials[id]
            for (const oid of users) {
              if (d.objects[oid]) delete d.objects[oid].materialId
            }
            if (wasDefault) d.settings.defaultMaterialId = fallback
          },
          (d) => {
            d.materials[id] = clone(snapshotMat)
            for (const oid of users) {
              if (d.objects[oid]) d.objects[oid].materialId = id
            }
            if (wasDefault) d.settings.defaultMaterialId = id
          },
        ),
      )
      bus.emit('material:changed', { id })
    },

    assignMaterial(ids: ObjectId[], materialId: MaterialId | null): void {
      if (materialId) requireMaterial(materialId)
      stack.begin(`指定材质 ${ids.length} 个对象`)
      try {
        for (const id of ids) api.updateObject(id, { materialId })
      } finally {
        stack.end()
      }
    },

    /* ---------------- 相机与灯光 ---------------- */

    createCamera(spec: CreateCameraSpec): CameraId {
      const id = newCameraId()
      const cam: Camera = {
        id,
        name: spec.name,
        projection: spec.projection ?? CAMERA_DEFAULTS.projection,
        position: spec.position ?? [...CAMERA_DEFAULTS.position],
        target: spec.target ?? [...CAMERA_DEFAULTS.target],
        fov: spec.fov ?? CAMERA_DEFAULTS.fov,
        orthoHeight: spec.orthoHeight ?? CAMERA_DEFAULTS.orthoHeight,
        near: CAMERA_DEFAULTS.near,
        far: CAMERA_DEFAULTS.far,
      }
      // 相机记录和它的场景对象必须成对出现：大纲要列出机位、对象要能选中和打关键帧
      const objId = newObjectId()
      const obj: SceneObject = {
        id: objId,
        name: spec.name,
        kind: 'camera',
        parentId: null,
        children: [],
        transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        visible: true,
        locked: false,
        cameraId: id,
        tags: [],
      }
      run(
        command(
          `新建机位 ${spec.name}`,
          (d) => {
            d.cameras[id] = clone(cam)
            d.objects[objId] = clone(obj)
            pushId(d.rootIds, objId)
          },
          (d) => {
            delete d.cameras[id]
            delete d.objects[objId]
            dropId(d.rootIds, objId)
          },
        ),
      )
      bus.emit('object:created', { id: objId })
      bus.emit('camera:changed', { id })
      return id
    },

    getCamera: (id) => doc.cameras[id] ?? null,

    updateCamera(id: CameraId, patch: Partial<Camera>): void {
      const before = clone(doc.cameras[id] ?? (null as unknown as Camera))
      if (!before) throw notFound('camera', id)
      const after = { ...clone(before), ...clone(patch) } as Camera
      // 记录名是权威：改了就同步到挂它的对象，避免大纲和属性面板显示两个名字
      const owner = Object.values(doc.objects).find((o) => o.kind === 'camera' && o.cameraId === id)
      const ownerNameBefore = owner?.name
      const nameChanged = after.name !== before.name

      run(
        command(
          `修改机位 ${before.name}`,
          (d) => {
            d.cameras[id] = clone(after)
            if (nameChanged && owner && d.objects[owner.id]) d.objects[owner.id].name = after.name
          },
          (d) => {
            d.cameras[id] = clone(before)
            if (nameChanged && owner && ownerNameBefore !== undefined && d.objects[owner.id]) {
              d.objects[owner.id].name = ownerNameBefore
            }
          },
        ),
      )
      bus.emit('camera:changed', { id })
    },

    deleteCamera(id: CameraId): void {
      const cam = doc.cameras[id]
      if (!cam) throw notFound('camera', id)
      const shot = clone(cam)
      run(
        command(
          `删除机位 ${cam.name}`,
          (d) => {
            delete d.cameras[id]
          },
          (d) => {
            d.cameras[id] = clone(shot)
          },
        ),
      )
      bus.emit('camera:changed', { id })
    },

    createLight(spec: CreateLightSpec): LightId {
      const id = newLightId()
      const light: Light = {
        id,
        name: spec.name,
        kind: spec.kind,
        color: spec.color ?? [...LIGHT_DEFAULTS.color],
        intensity: spec.intensity ?? LIGHT_DEFAULTS.intensity,
        position: spec.position ?? [...LIGHT_DEFAULTS.position],
        target: spec.target ?? [...LIGHT_DEFAULTS.target],
        castShadow: spec.castShadow ?? LIGHT_DEFAULTS.castShadow,
      }
      const objId = newObjectId()
      const obj: SceneObject = {
        id: objId,
        name: spec.name,
        kind: 'light',
        parentId: null,
        children: [],
        transform: {
          position: [...light.position],
          rotation: [0, 0, 0, 1],
          scale: [1, 1, 1],
        },
        visible: true,
        locked: false,
        lightId: id,
        tags: [],
      }
      run(
        command(
          `新建灯光 ${spec.name}`,
          (d) => {
            d.lights[id] = clone(light)
            d.objects[objId] = clone(obj)
            pushId(d.rootIds, objId)
          },
          (d) => {
            delete d.lights[id]
            delete d.objects[objId]
            dropId(d.rootIds, objId)
          },
        ),
      )
      bus.emit('object:created', { id: objId })
      bus.emit('light:changed', { id })
      return id
    },

    getLight: (id) => doc.lights[id] ?? null,

    updateLight(id: LightId, patch: Partial<Light>): void {
      const before = doc.lights[id] ? clone(doc.lights[id]) : null
      if (!before) throw notFound('light', id)
      const after = { ...clone(before), ...clone(patch) } as Light
      const owner = Object.values(doc.objects).find((o) => o.kind === 'light' && o.lightId === id)
      const ownerNameBefore = owner?.name
      const nameChanged = after.name !== before.name
      run(
        command(
          `修改灯光 ${before.name}`,
          (d) => {
            d.lights[id] = clone(after)
            if (nameChanged && owner && d.objects[owner.id]) d.objects[owner.id].name = after.name
          },
          (d) => {
            d.lights[id] = clone(before)
            if (nameChanged && owner && ownerNameBefore !== undefined && d.objects[owner.id]) {
              d.objects[owner.id].name = ownerNameBefore
            }
          },
        ),
      )
      bus.emit('light:changed', { id })
    },

    deleteLight(id: LightId): void {
      const light = doc.lights[id]
      if (!light) throw notFound('light', id)
      const shot = clone(light)
      run(
        command(
          `删除灯光 ${light.name}`,
          (d) => {
            delete d.lights[id]
          },
          (d) => {
            d.lights[id] = clone(shot)
          },
        ),
      )
      bus.emit('light:changed', { id })
    },

    getAtmosphere(): AtmosphereState {
      return doc.settings.atmosphere ?? DEFAULT_ATMOSPHERE
    },

    setAtmosphere(next: AtmosphereState): void {
      const before = doc.settings.atmosphere ? clone(doc.settings.atmosphere) : null
      const after = clone(next)
      run(
        command(
          `切换氛围 ${next.id}`,
          (d) => {
            d.settings.atmosphere = clone(after)
          },
          (d) => {
            if (before) d.settings.atmosphere = clone(before)
            else delete d.settings.atmosphere
          },
        ),
      )
    },

    /* ---------------- 图层 ---------------- */

    createLayer(name: string): LayerId {
      const id = newLayerId()
      const layer: SceneLayer = {
        id,
        name,
        visible: true,
        locked: false,
        order: Object.keys(doc.layers).length,
      }
      run(
        command(
          `新建图层 ${name}`,
          (d) => {
            d.layers[id] = { ...layer }
          },
          (d) => {
            delete d.layers[id]
          },
        ),
      )
      return id
    },

    listLayers: () => Object.values(doc.layers).sort((a, b) => a.order - b.order),

    updateLayer(id: LayerId, patch: Partial<SceneLayer>): void {
      const before = doc.layers[id] ? { ...doc.layers[id] } : null
      if (!before) throw notFound('layer', id)
      const after = { ...before, ...patch }
      run(
        command(
          `修改图层 ${before.name}`,
          (d) => {
            d.layers[id] = { ...after }
          },
          (d) => {
            d.layers[id] = { ...before }
          },
        ),
      )
    },

    deleteLayer(id: LayerId): void {
      const layer = doc.layers[id]
      if (!layer) throw notFound('layer', id)
      const affected = Object.values(doc.objects).filter((o) => o.layerId === id).map((o) => o.id)
      const shot = { ...layer }
      run(
        command(
          `删除图层 ${layer.name}`,
          (d) => {
            delete d.layers[id]
            for (const oid of affected) if (d.objects[oid]) delete d.objects[oid].layerId
          },
          (d) => {
            d.layers[id] = { ...shot }
            for (const oid of affected) if (d.objects[oid]) d.objects[oid].layerId = id
          },
        ),
      )
    },

    /* ---------------- 动画 ---------------- */

    createAnimation(name: string, duration = 10): AnimationId {
      const id = newAnimationId()
      const anim: Animation = { id, name, duration, loop: false, keyframes: [] }
      run(
        command(
          `新建动画 ${name}`,
          (d) => {
            d.animations[id] = clone(anim)
          },
          (d) => {
            delete d.animations[id]
          },
        ),
      )
      return id
    },

    getAnimation: (id) => doc.animations[id] ?? null,

    listAnimations: () => Object.values(doc.animations),

    setKeyframe(animationId: AnimationId, kf: Omit<Keyframe, 'id'> & { id?: string }): string {
      const anim = doc.animations[animationId]
      if (!anim) throw notFound('animation', animationId)
      if (!doc.objects[kf.targetId]) throw notFound('object', kf.targetId)
      const kfId = kf.id ?? `kf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
      const next: Keyframe = {
        id: kfId,
        time: kf.time,
        targetId: kf.targetId,
        path: kf.path,
        value: clone(kf.value),
        easing: kf.easing,
        ...(kf.bezier ? { bezier: [...kf.bezier] as [number, number, number, number] } : {}),
      }
      const had = anim.keyframes.some((k) => k.id === kfId)
      const prev = had ? clone(anim.keyframes.find((k) => k.id === kfId)!) : null
      // 关键帧可能把时长顶大；撤销要把时长一起还原，否则越撤销越长
      const durationBefore = anim.duration

      run(
        command(
          `打关键帧 ${anim.name}`,
          (d) => {
            const a = d.animations[animationId]
            const i = a.keyframes.findIndex((k) => k.id === kfId)
            if (i >= 0) a.keyframes[i] = clone(next)
            else a.keyframes.push(clone(next))
            a.duration = Math.max(a.duration, next.time)
          },
          (d) => {
            const a = d.animations[animationId]
            const i = a.keyframes.findIndex((k) => k.id === kfId)
            if (prev) {
              if (i >= 0) a.keyframes[i] = clone(prev)
              else a.keyframes.push(clone(prev))
            } else if (i >= 0) {
              a.keyframes.splice(i, 1)
            }
            a.duration = durationBefore
          },
        ),
      )
      return kfId
    },

    removeKeyframe(animationId: AnimationId, keyframeId: string): void {
      const anim = doc.animations[animationId]
      if (!anim) throw notFound('animation', animationId)
      const idx = anim.keyframes.findIndex((k) => k.id === keyframeId)
      if (idx < 0) throw notFound('keyframe', keyframeId)
      const shot = clone(anim.keyframes[idx])
      run(
        command(
          `删关键帧 ${anim.name}`,
          (d) => {
            const a = d.animations[animationId]
            const i = a.keyframes.findIndex((k) => k.id === keyframeId)
            if (i >= 0) a.keyframes.splice(i, 1)
          },
          (d) => {
            const a = d.animations[animationId]
            a.keyframes.splice(Math.min(idx, a.keyframes.length), 0, clone(shot))
          },
        ),
      )
    },

    updateAnimationDuration(animationId: AnimationId, duration: number): void {
      const anim = doc.animations[animationId]
      if (!anim) throw notFound('animation', animationId)
      if (!(duration > 0)) throw invalidArg('duration must be positive', { duration })
      const before = anim.duration
      run(
        command(
          `改时长 ${anim.name}`,
          (d) => {
            d.animations[animationId].duration = duration
          },
          (d) => {
            d.animations[animationId].duration = before
          },
        ),
      )
    },

    updateAnimation(animationId: AnimationId, patch: { name?: string; duration?: number; loop?: boolean }): void {
      const anim = doc.animations[animationId]
      if (!anim) throw notFound('animation', animationId)
      if (patch.duration !== undefined && !(patch.duration > 0)) {
        throw invalidArg('duration must be positive', { duration: patch.duration })
      }
      const before = { name: anim.name, duration: anim.duration, loop: anim.loop }
      const after = {
        name: patch.name !== undefined ? patch.name.trim() || anim.name : anim.name,
        duration: patch.duration !== undefined ? patch.duration : anim.duration,
        loop: patch.loop !== undefined ? patch.loop : anim.loop,
      }
      run(
        command(
          `更新动画 ${after.name}`,
          (d) => {
            const a = d.animations[animationId]
            if (!a) return
            a.name = after.name
            a.duration = after.duration
            a.loop = after.loop
          },
          (d) => {
            const a = d.animations[animationId]
            if (!a) return
            a.name = before.name
            a.duration = before.duration
            a.loop = before.loop
          },
        ),
      )
    },

    deleteAnimation(animationId: AnimationId): void {
      const anim = doc.animations[animationId]
      if (!anim) throw notFound('animation', animationId)
      const shot = clone(anim)
      run(
        command(
          `删除动画 ${anim.name}`,
          (d) => {
            delete d.animations[animationId]
          },
          (d) => {
            d.animations[animationId] = clone(shot)
          },
        ),
      )
    },

    setMarker(animationId, marker) {
      const anim = doc.animations[animationId]
      if (!anim) throw notFound('animation', animationId)
      const id = marker.id ?? `mk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
      const next = {
        id,
        time: marker.time,
        label: marker.label,
        ...(marker.color ? { color: marker.color } : {}),
      }
      const prev = anim.markers?.find((m) => m.id === id) ?? null
      run(
        command(
          `加标记 ${marker.label}`,
          (d) => {
            const a = d.animations[animationId]
            a.markers = a.markers ?? []
            const i = a.markers.findIndex((m) => m.id === id)
            if (i >= 0) a.markers[i] = { ...next }
            else a.markers.push({ ...next })
          },
          (d) => {
            const a = d.animations[animationId]
            a.markers = a.markers ?? []
            const i = a.markers.findIndex((m) => m.id === id)
            if (prev) {
              if (i >= 0) a.markers[i] = { ...prev }
              else a.markers.push({ ...prev })
            } else if (i >= 0) {
              a.markers.splice(i, 1)
            }
          },
        ),
      )
      return id
    },

    removeMarker(animationId, markerId) {
      const anim = doc.animations[animationId]
      if (!anim) throw notFound('animation', animationId)
      const idx = (anim.markers ?? []).findIndex((m) => m.id === markerId)
      if (idx < 0) throw notFound('marker', markerId)
      const shot = { ...anim.markers![idx] }
      run(
        command(
          `删标记 ${shot.label}`,
          (d) => {
            const a = d.animations[animationId]
            if (!a.markers) return
            const i = a.markers.findIndex((m) => m.id === markerId)
            if (i >= 0) a.markers.splice(i, 1)
          },
          (d) => {
            const a = d.animations[animationId]
            a.markers = a.markers ?? []
            a.markers.splice(Math.min(idx, a.markers.length), 0, { ...shot })
          },
        ),
      )
    },

    /* ---------------- 历史 ---------------- */

    undo: () => {
      const ok = stack.undo(doc)
      if (ok) {
        markDirty()
        emitHistory()
      }
      return ok
    },

    redo: () => {
      const ok = stack.redo(doc)
      if (ok) {
        markDirty()
        emitHistory()
      }
      return ok
    },

    canUndo: () => stack.canUndo(),
    canRedo: () => stack.canRedo(),
    getHistoryState: (): HistoryState => stack.state(),

    transaction(label: string, fn: () => void): void {
      stack.begin(label)
      try {
        fn()
      } catch (e) {
        stack.end()
        throw e
      }
      stack.end()
      markDirty()
      emitHistory()
    },

    clearHistory(): void {
      stack.clear()
      emitHistory()
    },

    /* ---------------- 持久化 ---------------- */

    serialize: () => serializeDoc(),

    deserialize(json: string): void {
      let parsed: unknown
      try {
        parsed = JSON.parse(json)
      } catch (e) {
        throw new SceneError('E_SERIALIZE_INVALID', 'invalid json', { reason: (e as Error).message })
      }
      if (validateOnLoad) assertDocument(parsed)
      const next = clone(parsed as SceneDocument)
      hydrateImportedGeos(next)
      doc = next
      stack.clear()
      geoCache.clear()
      componentGeoPool.clear()
      itemsCache = null
      frameDocIndex = null
      docRevision++
      dirty = false
      bus.emit('document:loaded', { meta: doc.meta })
      bus.emit('document:dirty', { dirty: false })
      emitHistory()
    },

    async saveTo(path: string): Promise<void> {
      const fio = await ensureIo()
      const text = serializeDoc()
      await writeAtomic(fio, path, text, verifyText)
      dirty = false
      bus.emit('document:dirty', { dirty: false })
    },

    async loadFrom(path: string): Promise<void> {
      const fio = await ensureIo()
      const text = await fio.read(path)
      const err = verifyText(text)
      if (err) throw new SceneError('E_SERIALIZE_INVALID', 'file is not a valid scene', { path, reason: err })
      const parsed = JSON.parse(text) as SceneDocument
      const next = clone(parsed)
      hydrateImportedGeos(next)
      doc = next
      stack.clear()
      geoCache.clear()
      componentGeoPool.clear()
      itemsCache = null
      frameDocIndex = null
      docRevision++
      dirty = false
      bus.emit('document:loaded', { meta: doc.meta })
      bus.emit('document:dirty', { dirty: false })
      emitHistory()
    },

    /* ---------------- 自动保存 ---------------- */

    startAutoSave(opts?: AutoSaveOptions): () => void {
      const interval = opts?.intervalMs ?? 120_000
      const path = opts?.path
      if (autoTimer) clearInterval(autoTimer)
      autoTimer = setInterval(() => {
        if (!dirty) return
        // 序列化和落盘都可能失败；一起捕获，保留上一次可用快照，下一次再试。
        void (async () => {
          try {
            const text = serializeDoc()
            snapshot = text
            if (!path) return
            const fio = await ensureIo()
            await writeAtomic(fio, `${path}.autosave`, text, verifyText)
          } catch {
            // 静默重试：磁盘满、权限不足都走过这里
          }
        })()
      }, interval)
      // 允许测试里手动推进，不需要真等两分钟
      return () => {
        if (autoTimer) clearInterval(autoTimer)
        autoTimer = null
      }
    },

    async recoverFromDisk(path?: string): Promise<boolean> {
      if (!path) return false
      const fio = await ensureIo()
      const p = `${path}.autosave`
      if (!(await fio.exists(p))) return false
      const text = await fio.read(p)
      const err = verifyText(text)
      if (err) return false
      const next = JSON.parse(text) as SceneDocument
      hydrateImportedGeos(next)
      doc = next
      stack.clear()
      geoCache.clear()
      componentGeoPool.clear()
      itemsCache = null
      frameDocIndex = null
      docRevision++
      dirty = true
      bus.emit('document:loaded', { meta: doc.meta })
      bus.emit('document:dirty', { dirty: true })
      emitHistory()
      return true
    },

    recoverFromSnapshot(): boolean {
      if (!snapshot) return false
      const parsed = JSON.parse(snapshot) as SceneDocument
      assertDocument(parsed)
      hydrateImportedGeos(parsed)
      doc = parsed
      stack.clear()
      geoCache.clear()
      componentGeoPool.clear()
      itemsCache = null
      frameDocIndex = null
      docRevision++
      dirty = true
      bus.emit('document:loaded', { meta: doc.meta })
      bus.emit('document:dirty', { dirty: true })
      emitHistory()
      return true
    },

    snapshotNow(): void {
      snapshot = serializeDoc()
    },

    /* ---------------- 事件 ---------------- */

    on<K extends SceneEventName>(event: K, cb: (payload: SceneEvents[K]) => void): () => void {
      return bus.on(event, cb)
    },

    off<K extends SceneEventName>(event: K, cb: (payload: SceneEvents[K]) => void): void {
      bus.off(event, cb)
    },
  }

  return api
}

/** 由外部（测试或 B 线）提供的设置补丁，用于替换默认场景设置 */
export function withSettings(doc: SceneDocument, patch: Partial<SceneSettings>): SceneDocument {
  const next = clone(doc)
  next.settings = { ...next.settings, ...patch }
  return next
}
