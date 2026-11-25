/**
 * 布置工具：一次摆一排，而不是一根一根点。
 *
 * 分两层：
 * - planXxx 是纯函数，只算位置和朝向，不碰场景，可以单测
 * - placeInstances 负责批量创建，包在一个事务里，撤销一次全退
 */

import {
  eulerDegFromQuat,
  quatFromEulerDeg,
  SceneError,
  type ComponentRef,
  type LayerId,
  type MaterialId,
  type ObjectId,
  type ObjectKind,
  type SceneApi,
  type Vec3,
} from '@bimvz/core-types'

/** 一个待放置的实例 */
export interface LayoutItem {
  position: Vec3
  /** 绕竖轴的角度（度） */
  rotY: number
  /** 等比缩放，默认 1 */
  scale?: number
}

const need = (name: string, v: number, allowZero = false): number => {
  if (!Number.isFinite(v) || (allowZero ? v < 0 : v <= 0)) {
    throw new SceneError('E_INVALID_ARGUMENT', `${name} must be ${allowZero ? '>=0' : '>0'}`, { name, v })
  }
  return v
}

/* ---------------- 纯计算 ---------------- */

export interface GridOptions {
  /** x 方向数量 */
  countX: number
  /** z 方向数量 */
  countZ: number
  /** x 方向间距（米） */
  spacingX: number
  /** z 方向间距（米） */
  spacingZ: number
  /** 起点（第一根的位置），默认原点 */
  origin?: Vec3
  /** 整体朝向（度） */
  rotY?: number
  /** 是否以原点为中心对称排布，默认 false（从 origin 向正方向排） */
  centered?: boolean
}

/** 矩形阵列：排桩、排墩、场地上的方格 */
export function planGrid(o: GridOptions): LayoutItem[] {
  const nx = Math.max(1, Math.round(need('countX', o.countX)))
  const nz = Math.max(1, Math.round(need('countZ', o.countZ)))
  const dx = need('spacingX', o.spacingX, true)
  const dz = need('spacingZ', o.spacingZ, true)
  const [ox, oy, oz] = o.origin ?? [0, 0, 0]
  const rotY = o.rotY ?? 0
  const c = Math.cos((rotY * Math.PI) / 180)
  const s = Math.sin((rotY * Math.PI) / 180)

  const out: LayoutItem[] = []
  for (let ix = 0; ix < nx; ix++) {
    for (let iz = 0; iz < nz; iz++) {
      const lx = o.centered ? (ix - (nx - 1) / 2) * dx : ix * dx
      const lz = o.centered ? (iz - (nz - 1) / 2) * dz : iz * dz
      // 整体朝向会带着阵列一起转，不是每个点各转各的
      out.push({
        position: [ox + lx * c - lz * s, oy, oz + lx * s + lz * c],
        rotY,
      })
    }
  }
  return out
}

export interface LinearOptions {
  count: number
  /** 相邻间距（米） */
  spacing: number
  /** 沿哪个轴 */
  along?: 'x' | 'z'
  origin?: Vec3
  /** 每个实例的朝向（度），不随线路转 */
  rotY?: number
  /** 朝向是否跟随布置方向（沿 x 时转 90°），默认 false */
  faceAlong?: boolean
}

/** 沿线等距：一排护栏、一排支座 */
export function planLinear(o: LinearOptions): LayoutItem[] {
  const n = Math.max(1, Math.round(need('count', o.count)))
  const d = need('spacing', o.spacing, true)
  const along = o.along ?? 'x'
  const [ox, oy, oz] = o.origin ?? [0, 0, 0]
  const base = o.rotY ?? 0
  const rotY = o.faceAlong ? base + (along === 'x' ? 90 : 0) : base
  const out: LayoutItem[] = []
  for (let i = 0; i < n; i++) {
    const t = i * d
    out.push({
      position: along === 'x' ? [ox + t, oy, oz] : [ox, oy, oz + t],
      rotY,
    })
  }
  return out
}

export interface PathOptions {
  /** 折线点（XZ 平面） */
  points: [number, number][]
  /** 相邻实例的弧长间距（米） */
  spacing: number
  /** 标高（米） */
  y?: number
  /** 相对路径的侧向偏移（米，左正右负） */
  offset?: number
  /** 朝向是否跟随切线方向，默认 true */
  follow?: boolean
  /** 起始点之前先留出的距离 */
  startOffset?: number
  /** 最多放多少个，防止参数写错把场景撑爆 */
  maxCount?: number
}

/** 沿折线等距：沿桥长布墩、沿便道布围挡 */
export function planPath(o: PathOptions): LayoutItem[] {
  if (!o.points || o.points.length < 2) {
    throw new SceneError('E_INVALID_ARGUMENT', 'points needs at least 2 vertices', { count: o.points?.length ?? 0 })
  }
  const step = need('spacing', o.spacing)
  const y = o.y ?? 0
  const offset = o.offset ?? 0
  const follow = o.follow !== false
  const maxCount = Math.max(1, Math.min(o.maxCount ?? 2000, 2000))

  // 预计算每段长度与累计弧长
  const segs: { len: number; dirX: number; dirZ: number; nx: number; nz: number; acc: number }[] = []
  let total = 0
  for (let i = 0; i < o.points.length - 1; i++) {
    const [x0, z0] = o.points[i]
    const [x1, z1] = o.points[i + 1]
    const dx = x1 - x0
    const dz = z1 - z0
    const len = Math.hypot(dx, dz)
    if (len < 1e-9) continue
    segs.push({
      len,
      dirX: dx / len,
      dirZ: dz / len,
      // 左法线：沿 +x 前进时指向 -z（俯视时左手边）
      nx: dz / len,
      nz: -dx / len,
      acc: total,
    })
    total += len
  }
  if (!segs.length) return []

  const out: LayoutItem[] = []
  const start = Math.max(0, o.startOffset ?? 0)
  for (let d = start; d <= total + 1e-6 && out.length < maxCount; d += step) {
    // 定位到所在段
    let seg = segs[0]
    for (const s of segs) {
      if (d >= s.acc) seg = s
      else break
    }
    const t = d - seg.acc
    // 用段起点 + 方向 * 段内距离
    const segIndex = segs.indexOf(seg)
    const p0 = o.points[segIndex]
    const x = p0[0] + seg.dirX * t + seg.nx * offset
    const z = p0[1] + seg.dirZ * t + seg.nz * offset
    const rotY = follow ? (Math.atan2(seg.dirZ, seg.dirX) * 180) / Math.PI : 0
    out.push({ position: [x, y, z], rotY })
  }
  return out
}

export interface ScatterOptions {
  /** 撒布范围（XZ 矩形） */
  min: [number, number]
  max: [number, number]
  count: number
  /** 随机种子，同一种子结果可复现 */
  seed?: number
  /** 最小间距（米），0 表示不检查 */
  minDistance?: number
  /** 标高 */
  y?: number
  /** 是否随机朝向，默认 true */
  randomRotY?: boolean
}

/** 随机撒布：树、料堆、临时设备 */
export function planScatter(o: ScatterOptions): LayoutItem[] {
  const n = Math.max(0, Math.round(need('count', o.count, true)))
  const [x0, z0] = o.min
  const [x1, z1] = o.max
  if (x1 <= x0 || z1 <= z0) {
    throw new SceneError('E_INVALID_ARGUMENT', 'max must be greater than min', { min: o.min, max: o.max })
  }
  const y = o.y ?? 0
  const minD = o.minDistance ?? 0
  const rot = o.randomRotY !== false

  // mulberry32：同种子同结果，场景重建不会换位置
  let a = (o.seed ?? 20261125) >>> 0
  const rnd = (): number => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  const out: LayoutItem[] = []
  const maxTry = n * 30
  for (let i = 0; i < n && i < maxTry; i++) {
    let placed = false
    for (let k = 0; k < 30 && !placed; k++) {
      const x = x0 + rnd() * (x1 - x0)
      const z = z0 + rnd() * (z1 - z0)
      if (minD > 0 && out.some((p) => Math.hypot(p.position[0] - x, p.position[2] - z) < minD)) continue
      out.push({ position: [x, y, z], rotY: rot ? rnd() * 360 : 0 })
      placed = true
    }
  }
  return out
}

/* ---------------- 执行层 ---------------- */

export interface PlaceTemplate {
  /** 基础名，实例会拼成「桩-1」「桩-2」 */
  name: string
  kind: ObjectKind
  component?: ComponentRef
  materialId?: MaterialId
  layerId?: LayerId
  tags?: string[]
  parentId?: ObjectId | null
}

/**
 * 把位置计划落成对象。整批包在一个事务里 —— 撤销一次全退，不留半排。
 * 返回新建的对象 ID，顺序与 plan 一致。
 */
export function placeInstances(api: SceneApi, plan: LayoutItem[], tpl: PlaceTemplate): ObjectId[] {
  if (!plan.length) return []
  const ids: ObjectId[] = []
  api.transaction(`布置 ${tpl.name} × ${plan.length}`, () => {
    plan.forEach((item, i) => {
      const id = api.createObject({
        name: `${tpl.name}-${i + 1}`,
        kind: tpl.kind,
        parentId: tpl.parentId ?? null,
        transform: {
          position: item.position,
          rotation: quatFromEulerDeg(item.rotY, 0, 0),
          ...(item.scale !== undefined ? { scale: [item.scale, item.scale, item.scale] as Vec3 } : {}),
        },
        ...(tpl.component ? { component: tpl.component } : {}),
        ...(tpl.materialId ? { materialId: tpl.materialId } : {}),
        ...(tpl.layerId ? { layerId: tpl.layerId } : {}),
        tags: tpl.tags ?? [],
      })
      ids.push(id)
    })
  })
  return ids
}

/**
 * 镜像：把选中的对象沿某个竖直平面复制一份。
 * axis='x' 表示「以 x = plane 为对称面」。
 *
 * 只处理每个选中对象本身（不递归子对象）：工程里镜像的是独立的墩、桩、灯，
 * 带子树的情况交给调用方自己展开 —— 盲目深拷贝会把子对象的相对位置算错。
 */
export function mirrorObjects(api: SceneApi, ids: ObjectId[], axis: 'x' | 'z', plane: number): ObjectId[] {
  if (!ids.length) return []
  const out: ObjectId[] = []
  api.transaction(`镜像 ${ids.length} 个对象`, () => {
    for (const id of ids) {
      const src = api.getObject(id)
      if (!src) continue
      const [yaw, pitch, roll] = eulerDegFromQuat(src.transform.rotation)
      const p = src.transform.position
      const nextPos: Vec3 =
        axis === 'x' ? [2 * plane - p[0], p[1], p[2]] : [p[0], p[1], 2 * plane - p[2]]
      const nextYaw = axis === 'x' ? 180 - yaw : -yaw
      const copies = api.duplicateObject(id, { deep: false, suffix: '镜像', offset: [0, 0, 0] })
      for (const cid of copies) {
        api.updateObject(cid, {
          transform: { position: nextPos, rotation: quatFromEulerDeg(nextYaw, pitch, -roll) },
        })
      }
      out.push(...copies)
    }
  })
  return out
}
