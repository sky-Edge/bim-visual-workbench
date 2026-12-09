/**
 * 剪映（CapCut）风格时间轴纯逻辑引擎：
 *
 * 将底层标准 Keyframe[] + Marker[] 实时投影为直观的可视化「片段积木块（Clip）」：
 * - 🎥 镜头主轨（CameraClip）：相邻机位关键帧自动合并为一个镜头片段，内置起止视角、定格识别与速度曲线；
 * - 📦 构件动作轨（ObjectMotionClip）：同一对象的位移/旋转/缩放合并为一条动作轨，告别满屏碎轨；
 * - 🏗️ 4D 施工阶段轨（Stage4DClip）：将数百个显隐关键帧按阶段聚合为彩色工序积木块；
 * - 🧲 磁吸吸附（snapTime）与一键运镜算法（computeCameraMovePose）。
 *
 * 100% 兼容 @bimvz/core-types v1.0 文档格式，不引入私有字段。
 */

export type Vec3Tuple = [number, number, number]

export type ClipEasing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'step' | 'bezier'

export interface MinimalKeyframe {
  id: string
  time: number
  targetId: string
  targetName?: string
  targetKind?: 'mesh' | 'group' | 'camera' | 'light'
  path: string
  value: unknown
  easing: ClipEasing
  bezier?: [number, number, number, number]
}

export interface MinimalMarker {
  id: string
  time: number
  label: string
  color: string
}

export interface CameraPoseSnapshot {
  position: Vec3Tuple
  target: Vec3Tuple
  fov: number
}

export interface CameraClip {
  id: string
  index: number
  cameraId: string
  cameraName: string
  label: string
  startTime: number
  endTime: number
  duration: number
  easing: ClipEasing
  bezier?: [number, number, number, number]
  isFreeze: boolean
  /** 仅有一个关键帧时展示为待衔接的起始定格卡 */
  isSingleKeyPlaceholder?: boolean
  startPose: CameraPoseSnapshot
  endPose: CameraPoseSnapshot
  startKeyIds: string[]
  endKeyIds: string[]
}

export interface ObjectClipSegment {
  id: string
  startTime: number
  endTime: number
  duration: number
  easing: ClipEasing
  keyTimes: number[]
}

export interface ObjectVisibilitySpan {
  id: string
  startTime: number
  endTime: number
  /** 起点是否为显式“出现”关键帧 (t > 0 出现) */
  startPinned: boolean
  /** 终点是否为显式“消失”关键帧 (t < duration 消失) */
  endPinned: boolean
}

export interface ObjectMotionTrack {
  targetId: string
  targetName: string
  targetKind: 'mesh' | 'group' | 'light'
  paths: string[]
  keyTimes: number[]
  segments: ObjectClipSegment[]
  visibleSpans: ObjectVisibilitySpan[]
  hasVisibleKeys: boolean
  hasMotionKeys: boolean
  visibleKeysCount: number
}

export type ObjectActionPresetId =
  | 'hoistDrop'
  | 'slideIn'
  | 'riseUp'
  | 'spinWork'
  | 'appearAt'
  | 'disappearOut'
  | 'blinkFocus'
  | 'explodeOut'

export interface ObjectActionPresetMeta {
  id: ObjectActionPresetId
  label: string
  shortLabel: string
  category: 'motion' | 'visibility' | 'creative'
  defaultDuration: number
  description: string
}

export const OBJECT_ACTION_PRESETS: readonly ObjectActionPresetMeta[] = [
  {
    id: 'hoistDrop',
    label: '天车吊装落位',
    shortLabel: '吊装',
    category: 'motion',
    defaultDuration: 3.0,
    description: '高空悬停现身 → 平稳缓降精准落位（主梁/墩帽首选）',
  },
  {
    id: 'slideIn',
    label: '平推顶推滑移',
    shortLabel: '顶推',
    category: 'motion',
    defaultDuration: 2.8,
    description: '沿横向滑移轨道平稳推进就位（钢梁顶推/车辆进场）',
  },
  {
    id: 'riseUp',
    label: '破土生长成型',
    shortLabel: '生长',
    category: 'motion',
    defaultDuration: 2.4,
    description: '自底面向上平滑生长伸展至完整高度（桩基/墩柱/围护）',
  },
  {
    id: 'spinWork',
    label: '旋转作业 360°',
    shortLabel: '旋转',
    category: 'motion',
    defaultDuration: 3.5,
    description: '围绕竖轴匀速旋转一周（塔吊/挖掘机/设备演示）',
  },
  {
    id: 'appearAt',
    label: '播放头处出现',
    shortLabel: '出现',
    category: 'visibility',
    defaultDuration: 0.5,
    description: '播放头之前隐藏，到达播放头瞬间现身并保持显示',
  },
  {
    id: 'disappearOut',
    label: '播放头处消失',
    shortLabel: '消失',
    category: 'visibility',
    defaultDuration: 0.5,
    description: '播放头之前显示，到达播放头瞬间退场隐藏',
  },
  {
    id: 'blinkFocus',
    label: '三连闪烁强调',
    shortLabel: '闪烁',
    category: 'creative',
    defaultDuration: 1.8,
    description: '连续闪烁 3 次后保持显示，汇报瞬间锁定重点部位',
  },
  {
    id: 'explodeOut',
    label: '爆炸拆解视图',
    shortLabel: '爆炸',
    category: 'creative',
    defaultDuration: 2.5,
    description: '从共同中心向外辐射散开，清晰展示多层内部构造',
  },
] as const

export interface Stage4DClip {
  id: string
  index: number
  label: string
  color: string
  startTime: number
  endTime: number
  duration: number
  meshCount: number
}

export type CameraMovePresetId =
  | 'pushIn'
  | 'pullOut'
  | 'orbitLeft'
  | 'orbitRight'
  | 'craneUp'
  | 'freeze'

export interface CameraMovePresetMeta {
  id: CameraMovePresetId
  label: string
  shortLabel: string
  icon: string
  defaultDuration: number
  description: string
}

export const CAMERA_MOVE_PRESETS: readonly CameraMovePresetMeta[] = [
  {
    id: 'pushIn',
    label: '推近特写',
    shortLabel: '推近',
    icon: '🔍',
    defaultDuration: 3.0,
    description: '向画面中心平滑推进 38%，突出桥墩/轨道细节',
  },
  {
    id: 'pullOut',
    label: '拉远全览',
    shortLabel: '拉远',
    icon: '🌄',
    defaultDuration: 3.5,
    description: '向后拉升展现桥梁全貌与周边环境',
  },
  {
    id: 'orbitLeft',
    label: '左环绕 45°',
    shortLabel: '左绕',
    icon: '↺',
    defaultDuration: 4.0,
    description: '围绕当前视线焦点向左平稳环绕 45°',
  },
  {
    id: 'orbitRight',
    label: '右环绕 45°',
    shortLabel: '右绕',
    icon: '↻',
    defaultDuration: 4.0,
    description: '围绕当前视线焦点向右平稳环绕 45°',
  },
  {
    id: 'craneUp',
    label: '升空俯瞰',
    shortLabel: '升空',
    icon: '🚁',
    defaultDuration: 3.5,
    description: '航拍拉高视角转为鸟瞰沙盘构图',
  },
  {
    id: 'freeze',
    label: '定格停顿',
    shortLabel: '定格',
    icon: '⏸',
    defaultDuration: 2.0,
    description: '画面静止停留 2 秒，方便口播讲解与标注展示',
  },
] as const

export interface SpeedCurvePreset {
  id: ClipEasing
  label: string
  shortLabel: string
  description: string
  /** 用于 UI 迷你曲线图标的 SVG path (viewBox 0 0 28 16) */
  svgPath: string
}

export const SPEED_CURVE_PRESETS: readonly SpeedCurvePreset[] = [
  {
    id: 'easeInOut',
    label: '柔和顺滑',
    shortLabel: '柔和',
    description: '慢起慢停，最适合工程漫游与汇报镜头（推荐）',
    svgPath: 'M2 14 C10 14, 18 2, 26 2',
  },
  {
    id: 'linear',
    label: '匀速航拍',
    shortLabel: '匀速',
    description: '全程恒定速度，适合 360° 环绕与连续巡检',
    svgPath: 'M2 14 L26 2',
  },
  {
    id: 'easeIn',
    label: '加速推进',
    shortLabel: '急推',
    description: '先慢后快，制造镜头冲刺与视觉聚焦感',
    svgPath: 'M2 14 C14 14, 22 9, 26 2',
  },
  {
    id: 'easeOut',
    label: '缓停落幅',
    shortLabel: '缓停',
    description: '先快后慢平稳停住，适合飞抵重点部位定格',
    svgPath: 'M2 14 C6 7, 14 2, 26 2',
  },
  {
    id: 'step',
    label: '瞬间硬切',
    shortLabel: '硬切',
    description: '无过渡直接切到下一镜，适合对比展示',
    svgPath: 'M2 14 L14 14 L14 2 L26 2',
  },
] as const

const TIME_EPS = 0.015

function isVec3(v: unknown): v is Vec3Tuple {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n))
}

function vec3Dist(a: Vec3Tuple, b: Vec3Tuple): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

function samePose(a: CameraPoseSnapshot, b: CameraPoseSnapshot): boolean {
  return vec3Dist(a.position, b.position) < 0.05 && vec3Dist(a.target, b.target) < 0.05 && Math.abs(a.fov - b.fov) < 0.15
}

function markerNear(markers: ReadonlyArray<MinimalMarker>, time: number, tolerance = 0.15): MinimalMarker | null {
  let best: MinimalMarker | null = null
  let bestD = tolerance
  for (const m of markers) {
    const d = Math.abs(m.time - time)
    if (d <= bestD) {
      bestD = d
      best = m
    }
  }
  return best
}

/**
 * 将主相机关键帧集合投影为剪映风格「镜头主轨片段」列表。
 */
export function buildCameraClips(
  keyframes: ReadonlyArray<MinimalKeyframe>,
  markers: ReadonlyArray<MinimalMarker>,
  duration: number,
  preferredCameraId?: string | null,
): CameraClip[] {
  const camKeys = keyframes.filter((k) => k.path.startsWith('camera.'))
  if (camKeys.length === 0) return []

  const cameraId = preferredCameraId ?? camKeys[0]!.targetId
  const keys = camKeys.filter((k) => k.targetId === cameraId).sort((a, b) => a.time - b.time)
  if (keys.length === 0) return []

  const cameraName = keys[0]!.targetName ?? '主镜头'

  // 按时间点聚合同刻的 position / target / fov 关键帧
  interface TimeBucket {
    time: number
    pos?: Vec3Tuple
    target?: Vec3Tuple
    fov?: number
    easing: ClipEasing
    bezier?: [number, number, number, number]
    ids: string[]
  }
  const buckets: TimeBucket[] = []
  for (const k of keys) {
    let b = buckets.find((x) => Math.abs(x.time - k.time) < TIME_EPS)
    if (!b) {
      b = { time: k.time, easing: k.easing, bezier: k.bezier, ids: [] }
      buckets.push(b)
    }
    b.ids.push(k.id)
    if (k.path === 'camera.position' && isVec3(k.value)) {
      b.pos = [...k.value] as Vec3Tuple
      b.easing = k.easing
      if (k.bezier) b.bezier = [...k.bezier] as [number, number, number, number]
    } else if (k.path === 'camera.target' && isVec3(k.value)) {
      b.target = [...k.value] as Vec3Tuple
    } else if (k.path === 'camera.fov' && typeof k.value === 'number') {
      b.fov = k.value
    }
  }
  buckets.sort((a, b) => a.time - b.time)

  // 向前后补齐缺失通道（如某帧只打了 position 没打 fov）
  let lastPos: Vec3Tuple = buckets.find((b) => b.pos)?.pos ?? [60, 40, 60]
  let lastTgt: Vec3Tuple = buckets.find((b) => b.target)?.target ?? [0, 6, 0]
  let lastFov = buckets.find((b) => b.fov !== undefined)?.fov ?? 38

  const resolved = buckets.map((b) => {
    if (b.pos) lastPos = b.pos
    if (b.target) lastTgt = b.target
    if (b.fov !== undefined) lastFov = b.fov
    return {
      ...b,
      pose: {
        position: [...lastPos] as Vec3Tuple,
        target: [...lastTgt] as Vec3Tuple,
        fov: lastFov,
      },
    }
  })

  if (resolved.length === 1) {
    const only = resolved[0]!
    const endT = Math.min(Math.max(only.time + 2.5, 2.5), Math.max(duration, only.time + 2.5))
    const m = markerNear(markers, only.time)
    return [
      {
        id: `cam-single-${only.time.toFixed(2)}`,
        index: 0,
        cameraId,
        cameraName,
        label: m?.label ?? '起始镜头（再拍一镜即成运镜）',
        startTime: only.time,
        endTime: endT,
        duration: Math.max(0.1, endT - only.time),
        easing: only.easing,
        bezier: only.bezier,
        isFreeze: true,
        isSingleKeyPlaceholder: true,
        startPose: only.pose,
        endPose: only.pose,
        startKeyIds: only.ids,
        endKeyIds: only.ids,
      },
    ]
  }

  const clips: CameraClip[] = []
  for (let i = 0; i < resolved.length - 1; i++) {
    const a = resolved[i]!
    const b = resolved[i + 1]!
    const segDur = Math.max(0.05, b.time - a.time)
    const freeze = samePose(a.pose, b.pose)
    const startMarker = markerNear(markers, a.time)
    const label = startMarker?.label ?? (freeze ? `定格停顿 ${i + 1}` : `镜头 ${i + 1}`)
    clips.push({
      id: `cam-clip-${i}-${a.time.toFixed(2)}-${b.time.toFixed(2)}`,
      index: i,
      cameraId,
      cameraName,
      label,
      startTime: a.time,
      endTime: b.time,
      duration: Math.round(segDur * 100) / 100,
      easing: b.easing,
      ...(b.bezier ? { bezier: b.bezier } : {}),
      isFreeze: freeze,
      startPose: a.pose,
      endPose: b.pose,
      startKeyIds: a.ids,
      endKeyIds: b.ids,
    })
  }
  return clips
}

/**
 * 将单个对象的 `visible` 关键帧严格按引擎 step 采样语义投影为「在场显示区间」。
 */
export function buildObjectVisibilitySpans(
  visibleKeyframes: ReadonlyArray<{ time: number; value: unknown }>,
  duration: number,
  targetId = 'obj',
): ObjectVisibilitySpan[] {
  const safeDur = Math.max(0.5, Number.isFinite(duration) ? duration : 10)
  const sorted = [...visibleKeyframes]
    .filter((k) => Number.isFinite(k.time))
    .sort((a, b) => a.time - b.time)

  if (sorted.length === 0) {
    return [
      {
        id: `vis-${targetId}-all`,
        startTime: 0,
        endTime: safeDur,
        startPinned: false,
        endPinned: false,
      },
    ]
  }

  // 与 sample.ts 完全一致：step 采样时在首个键之前等于 k0.value，到第 i 键时刻切换为 ki.value
  const stateAtBoundary = (t: number): boolean => {
    if (t < sorted[0]!.time - 1e-6) return Boolean(sorted[0]!.value)
    let cur = Boolean(sorted[0]!.value)
    for (const k of sorted) {
      if (k.time <= t + 1e-6) cur = Boolean(k.value)
      else break
    }
    return cur
  }

  const cuts = new Set<number>([0, safeDur])
  for (const k of sorted) {
    const c = Math.max(0, Math.min(safeDur, Math.round(k.time * 100) / 100))
    cuts.add(c)
  }
  const points = [...cuts].sort((a, b) => a - b)

  const rawIntervals: Array<{ s: number; e: number }> = []
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!
    const b = points[i + 1]!
    if (b - a < 1e-4) continue
    if (stateAtBoundary(a)) {
      const prev = rawIntervals[rawIntervals.length - 1]
      if (prev && Math.abs(prev.e - a) < 1e-3) {
        prev.e = b
      } else {
        rawIntervals.push({ s: a, e: b })
      }
    }
  }

  return rawIntervals.map((seg, idx) => ({
    id: `vis-${targetId}-${idx}-${seg.s.toFixed(2)}`,
    startTime: Math.round(seg.s * 100) / 100,
    endTime: Math.round(seg.e * 100) / 100,
    startPinned: seg.s > 0.02 || sorted.some((k) => k.time <= 0.02 && k.value === true),
    endPinned: seg.e < safeDur - 0.02 || sorted.some((k) => k.time >= safeDur - 0.02 && k.value === false),
  }))
}

export interface BuildObjectTrackOptions {
  duration?: number
  pinnedTargetIds?: ReadonlyArray<string>
}

/**
 * 将非相机对象的位移/旋转/缩放/灯光/显隐关键帧按「对象」聚合为直观的剪映动作副轨。
 * 为防止 4D 全桥建造时数百个纯粹 `visible: 0->true` 的网格刷屏，默认仅当：
 * 1) 该对象含位移/旋转/缩放/灯光关键帧；或
 * 2) 被调用方指定在 pinnedTargetIds（例如当前选中构件）；或
 * 3) 含「消失 / 闪烁」(t > 0.05 设为 false) 关键帧；或
 * 4) 仅带显隐关键帧的对象总数 <= 16
 * 时将其作为独立构件轨展示。
 */
export function buildObjectMotionTracks(
  keyframes: ReadonlyArray<MinimalKeyframe>,
  opts?: BuildObjectTrackOptions,
): ObjectMotionTrack[] {
  const maxKeyTime = keyframes.reduce((m, k) => (Number.isFinite(k.time) ? Math.max(m, k.time) : m), 0)
  const duration = Math.max(1, opts?.duration ?? Math.max(10, maxKeyTime))
  const pinnedSet = new Set(opts?.pinnedTargetIds ?? [])

  const motionByTarget = new Map<string, MinimalKeyframe[]>()
  const visibleByTarget = new Map<string, MinimalKeyframe[]>()
  const metaByTarget = new Map<string, MinimalKeyframe>()

  for (const k of keyframes) {
    if (k.path.startsWith('camera.')) continue
    if (!metaByTarget.has(k.targetId)) metaByTarget.set(k.targetId, k)
    if (k.path === 'visible') {
      const list = visibleByTarget.get(k.targetId) ?? []
      list.push(k)
      visibleByTarget.set(k.targetId, list)
    } else {
      const list = motionByTarget.get(k.targetId) ?? []
      list.push(k)
      motionByTarget.set(k.targetId, list)
    }
  }

  let visOnlyCount = 0
  for (const tid of visibleByTarget.keys()) {
    if (!motionByTarget.has(tid)) visOnlyCount++
  }

  const candidateIds = new Set<string>(motionByTarget.keys())
  for (const [tid, vlist] of visibleByTarget) {
    if (candidateIds.has(tid)) continue
    const hasHideAfterStart = vlist.some((k) => k.time > 0.05 && k.value === false)
    if (pinnedSet.has(tid) || hasHideAfterStart || visOnlyCount <= 16) {
      candidateIds.add(tid)
    }
  }

  const out: ObjectMotionTrack[] = []
  for (const targetId of candidateIds) {
    const list = [...(motionByTarget.get(targetId) ?? [])].sort((a, b) => a.time - b.time)
    const vlist = [...(visibleByTarget.get(targetId) ?? [])].sort((a, b) => a.time - b.time)
    const times: number[] = []
    const pathSet = new Set<string>()
    for (const k of list) {
      pathSet.add(k.path)
      if (!times.some((t) => Math.abs(t - k.time) < TIME_EPS)) {
        times.push(k.time)
      }
    }
    for (const k of vlist) pathSet.add(k.path)
    times.sort((a, b) => a - b)

    const segments: ObjectClipSegment[] = []
    if (times.length >= 2) {
      for (let i = 0; i < times.length - 1; i++) {
        const s = times[i]!
        const e = times[i + 1]!
        const endKey = list.find((k) => Math.abs(k.time - e) < TIME_EPS)
        segments.push({
          id: `obj-seg-${targetId}-${i}`,
          startTime: s,
          endTime: e,
          duration: Math.round((e - s) * 100) / 100,
          easing: endKey?.easing ?? 'easeInOut',
          keyTimes: [s, e],
        })
      }
    } else if (times.length === 1) {
      const t0 = times[0]!
      segments.push({
        id: `obj-seg-${targetId}-single`,
        startTime: t0,
        endTime: t0 + 0.6,
        duration: 0.6,
        easing: list[0]!.easing,
        keyTimes: [t0],
      })
    }

    const first = metaByTarget.get(targetId)!
    const kind: 'mesh' | 'group' | 'light' =
      first.targetKind === 'light' ? 'light' : first.targetKind === 'group' ? 'group' : 'mesh'
    const visibleSpans = buildObjectVisibilitySpans(vlist, duration, targetId)

    out.push({
      targetId,
      targetName: first.targetName ?? targetId,
      targetKind: kind,
      paths: [...pathSet],
      keyTimes: times,
      segments,
      visibleSpans,
      hasVisibleKeys: vlist.length > 0,
      hasMotionKeys: list.length > 0,
      visibleKeysCount: vlist.length,
    })
  }
  return out.sort((a, b) => a.targetName.localeCompare(b.targetName, 'zh-Hans-CN'))
}

const STAGE_4D_COLORS = ['#10b981', '#06b6d4', '#3b82f6', '#8b5cf6', '#f59e0b', '#ec4899']

/**
 * 将 4D 建造动画中的大量 `visible` 显隐关键帧聚合为彩色「施工阶段积木块」。
 */
export function buildStage4DClips(
  keyframes: ReadonlyArray<MinimalKeyframe>,
  markers: ReadonlyArray<MinimalMarker>,
  duration: number,
): Stage4DClip[] {
  const showKeys = keyframes.filter((k) => k.path === 'visible' && k.value === true)
  if (showKeys.length === 0) return []

  const sortedMarkers = [...markers].sort((a, b) => a.time - b.time)
  const safeDur = Math.max(duration, showKeys.reduce((m, k) => Math.max(m, k.time), 0), 1)

  if (sortedMarkers.length >= 2) {
    const stages: Stage4DClip[] = []
    for (let i = 0; i < sortedMarkers.length; i++) {
      const m = sortedMarkers[i]!
      const startTime = m.time
      const endTime = i < sortedMarkers.length - 1 ? sortedMarkers[i + 1]!.time : safeDur
      if (endTime <= startTime + 0.02) continue
      const isLast = i === sortedMarkers.length - 1
      const count = showKeys.filter((k) =>
        isLast ? k.time >= startTime - TIME_EPS && k.time <= endTime + TIME_EPS : k.time >= startTime - TIME_EPS && k.time < endTime - TIME_EPS
      ).length
      stages.push({
        id: `stage4d-${m.id}`,
        index: i,
        label: m.label,
        color: m.color || STAGE_4D_COLORS[i % STAGE_4D_COLORS.length]!,
        startTime,
        endTime,
        duration: Math.round((endTime - startTime) * 100) / 100,
        meshCount: count,
      })
    }
    if (stages.length > 0) return stages
  }

  // 无标记时按时间自然分桶（最多 5 段）
  const minT = Math.min(...showKeys.map((k) => k.time))
  const maxT = Math.max(...showKeys.map((k) => k.time), minT + 0.5)
  const span = Math.max(0.5, maxT - minT)
  const bucketCount = Math.min(5, Math.max(1, Math.round(span / 3)))
  const stages: Stage4DClip[] = []
  for (let i = 0; i < bucketCount; i++) {
    const startTime = Math.round((minT + (span * i) / bucketCount) * 100) / 100
    const endTime = Math.round((minT + (span * (i + 1)) / bucketCount) * 100) / 100
    const isLast = i === bucketCount - 1
    const count = showKeys.filter((k) =>
      isLast ? k.time >= startTime - TIME_EPS && k.time <= endTime + TIME_EPS : k.time >= startTime - TIME_EPS && k.time < endTime - TIME_EPS
    ).length
    if (count === 0 && bucketCount > 1) continue
    stages.push({
      id: `stage4d-auto-${i}`,
      index: stages.length,
      label: `施工阶段 ${stages.length + 1}`,
      color: STAGE_4D_COLORS[stages.length % STAGE_4D_COLORS.length]!,
      startTime,
      endTime,
      duration: Math.round((endTime - startTime) * 100) / 100,
      meshCount: count,
    })
  }
  return stages
}

export interface SnapResult {
  time: number
  snapped: boolean
  snapTarget: number | null
}

/**
 * 剪映式磁吸吸附：拖拽播放头/片段边沿时，靠近关键时间点自动吸合。
 */
export function snapTime(
  rawTime: number,
  candidates: ReadonlyArray<number>,
  thresholdSec: number,
  enabled = true,
): SnapResult {
  const clamped = Math.max(0, Number.isFinite(rawTime) ? rawTime : 0)
  if (!enabled || thresholdSec <= 0) {
    return { time: Math.round(clamped * 100) / 100, snapped: false, snapTarget: null }
  }
  let bestTarget: number | null = null
  let bestDist = thresholdSec
  for (const c of candidates) {
    if (!Number.isFinite(c)) continue
    const d = Math.abs(clamped - c)
    if (d <= bestDist) {
      bestDist = d
      bestTarget = c
    }
  }
  if (bestTarget !== null) {
    return { time: Math.round(bestTarget * 100) / 100, snapped: true, snapTarget: bestTarget }
  }
  return { time: Math.round(clamped * 100) / 100, snapped: false, snapTarget: null }
}

/**
 * 一键运镜数学：基于当前 3D 视角推算下一镜的平滑目标机位。
 */
export function computeCameraMovePose(from: CameraPoseSnapshot, move: CameraMovePresetId): CameraPoseSnapshot {
  const pos: Vec3Tuple = [...from.position]
  const tgt: Vec3Tuple = [...from.target]
  const dx = pos[0] - tgt[0]
  const dy = pos[1] - tgt[1]
  const dz = pos[2] - tgt[2]
  const dist = Math.max(2, Math.hypot(dx, dy, dz))
  const horiz = Math.max(1, Math.hypot(dx, dz))

  const round3 = (n: number): number => Math.round(n * 1000) / 1000

  if (move === 'freeze') {
    return { position: [round3(pos[0]), round3(pos[1]), round3(pos[2])], target: [round3(tgt[0]), round3(tgt[1]), round3(tgt[2])], fov: from.fov }
  }

  if (move === 'pushIn') {
    const scale = 0.62
    return {
      position: [round3(tgt[0] + dx * scale), round3(tgt[1] + dy * scale), round3(tgt[2] + dz * scale)],
      target: [round3(tgt[0]), round3(tgt[1]), round3(tgt[2])],
      fov: Math.max(28, Math.round((from.fov - 2) * 10) / 10),
    }
  }

  if (move === 'pullOut') {
    const scale = 1.52
    return {
      position: [
        round3(tgt[0] + dx * scale),
        round3(tgt[1] + dy * scale + dist * 0.14),
        round3(tgt[2] + dz * scale),
      ],
      target: [round3(tgt[0]), round3(tgt[1]), round3(tgt[2])],
      fov: Math.min(52, Math.round((from.fov + 2) * 10) / 10),
    }
  }

  if (move === 'orbitLeft' || move === 'orbitRight') {
    const angle = (move === 'orbitLeft' ? -1 : 1) * (Math.PI / 4)
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const rx = dx * cos - dz * sin
    const rz = dx * sin + dz * cos
    return {
      position: [round3(tgt[0] + rx), round3(pos[1]), round3(tgt[2] + rz)],
      target: [round3(tgt[0]), round3(tgt[1]), round3(tgt[2])],
      fov: from.fov,
    }
  }

  // craneUp：升空俯瞰
  return {
    position: [
      round3(tgt[0] + dx * 0.92),
      round3(tgt[1] + Math.max(dy * 1.65, horiz * 0.62)),
      round3(tgt[2] + dz * 0.92),
    ],
    target: [round3(tgt[0]), round3(tgt[1]), round3(tgt[2])],
    fov: from.fov,
  }
}

/** 根据总时长与缩放倍率自适应标尺大刻度/小刻度步长 */
export function computeRulerStep(duration: number, zoom = 1): { major: number; minor: number } {
  const effective = duration / Math.max(0.5, zoom)
  if (effective <= 6) return { major: 1, minor: 0.25 }
  if (effective <= 14) return { major: 2, minor: 0.5 }
  if (effective <= 32) return { major: 5, minor: 1 }
  if (effective <= 70) return { major: 10, minor: 2 }
  return { major: 15, minor: 5 }
}
