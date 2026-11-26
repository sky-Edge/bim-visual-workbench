import { create } from 'zustand'
import { clampTime, keyframeTimes, stepTime } from '@bimvz/timeline'
import type { AnimationId } from '@bimvz/core-types'
import type { SceneNodeView } from '@bimvz/panels'
import type { AnimationOptionView } from './timeline-model'
import {
  buildNodes,
  buildRootIds,
  cameraViewOf,
  listAnimationOptions,
  sceneApi,
  sceneCounts,
  sceneMeta,
  setActiveCamera,
  setSceneAnimation,
  setSceneTime,
} from './scene'

export type ToolId = 'select' | 'move' | 'rotate' | 'scale'

export interface ToastMessage {
  id: number
  text: string
}

interface SceneCounts {
  objects: number
  meshes: number
  cameras: number
  lights: number
  materials: number
  keyframes: number
}

interface WorkbenchState {
  nodes: SceneNodeView[]
  rootIds: string[]
  selectedId: string | null
  tool: ToolId
  /** 捕捉步长，单位米 */
  snap: number
  fps: number
  toast: ToastMessage | null

  sceneName: string
  counts: SceneCounts
  dirty: boolean
  /** 场景数据版本：每次 reload +1，视口据此重绘 */
  revision: number
  /** 当前机位（null = 自由视角） */
  activeCamera: { objectId: string; name: string } | null

  /** 时间轴：只存 time，采样在引擎 */
  time: number
  duration: number
  animationId: string | null
  animationName: string
  animationOptions: AnimationOptionView[]
  loop: boolean
  keyframeTimes: number[]
  playing: boolean
  speed: number

  select: (id: string | null) => void
  setTool: (tool: ToolId) => void
  cycleSnap: () => void
  setFps: (fps: number) => void
  toggleVisible: (id: string) => void
  enterCamera: (id: string) => void
  exitCamera: () => void
  undo: () => void
  redo: () => void
  notify: (text: string) => void
  dismissToast: () => void
  reload: () => void

  setTime: (time: number) => void
  seek: (time: number) => void
  togglePlay: () => void
  setPlaying: (playing: boolean) => void
  setSpeed: (speed: number) => void
  stepFrames: (direction: 1 | -1, fps?: number) => void
  selectAnimation: (id: string) => void
}

let toastSeq = 1

function readTimeline(preferredId?: string | null): {
  id: string | null
  name: string
  duration: number
  loop: boolean
  marks: number[]
  options: AnimationOptionView[]
} {
  const options = listAnimationOptions()
  const anim = (preferredId ? sceneApi.getAnimation(preferredId as AnimationId) : null) ?? sceneApi.listAnimations()[0]
  if (!anim) {
    return { id: null, name: '未创建动画', duration: 10, loop: false, marks: [], options }
  }
  return {
    id: anim.id as string,
    name: anim.name,
    duration: anim.duration,
    loop: anim.loop,
    marks: keyframeTimes(anim.keyframes),
    options,
  }
}

const initialTimeline = readTimeline()
setSceneAnimation(initialTimeline.id)
setSceneTime(0)

const initialNodes = buildNodes()

/**
 * 状态源：UI 状态 + 场景视图快照。
 * 场景本身归 sceneApi，这里只存给 React 看的只读快照。
 */
export const useWorkbench = create<WorkbenchState>((set, get) => ({
  nodes: initialNodes,
  rootIds: buildRootIds(),
  selectedId: initialNodes.find((n) => n.componentType === 'boxGirder')?.id ?? null,
  tool: 'select',
  snap: 1,
  fps: 0,
  toast: null,

  sceneName: sceneMeta.name,
  counts: sceneCounts(),
  dirty: sceneApi.isDirty(),
  revision: 0,
  activeCamera: null,

  time: 0,
  duration: initialTimeline.duration,
  animationId: initialTimeline.id,
  animationName: initialTimeline.name,
  animationOptions: initialTimeline.options,
  loop: initialTimeline.loop,
  keyframeTimes: initialTimeline.marks,
  playing: false,
  speed: 1,

  select: (id) => set({ selectedId: id }),
  setTool: (tool) => set({ tool }),
  cycleSnap: () => set((s) => ({ snap: s.snap === 0.1 ? 0.5 : s.snap === 0.5 ? 1 : 0.1 })),
  setFps: (fps) => set({ fps }),

  toggleVisible: (id) => {
    const obj = sceneApi.getObject(id as never)
    if (!obj) return
    sceneApi.updateObject(id as never, { visible: !obj.visible })
    set((s) => ({ revision: s.revision + 1 }))
  },

  enterCamera: (id) => {
    if (!cameraViewOf(id)) return
    const obj = sceneApi.getObject(id as never)
    setActiveCamera(id)
    set((s) => ({ activeCamera: { objectId: id, name: obj?.name ?? '机位' }, revision: s.revision + 1 }))
  },

  exitCamera: () => {
    setActiveCamera(null)
    set((s) => ({ activeCamera: null, revision: s.revision + 1 }))
  },

  undo: () => {
    if (!sceneApi.canUndo()) return
    sceneApi.undo()
    set((s) => ({ revision: s.revision + 1 }))
  },

  redo: () => {
    if (!sceneApi.canRedo()) return
    sceneApi.redo()
    set((s) => ({ revision: s.revision + 1 }))
  },

  setTime: (time) => {
    const t = clampTime(time, get().duration)
    setSceneTime(t)
    set({ time: t })
  },

  seek: (time) => {
    const t = clampTime(time, get().duration)
    setSceneTime(t)
    set({ time: t, playing: false })
  },

  togglePlay: () => {
    const s = get()
    if (s.playing) {
      set({ playing: false })
      return
    }
    const start = !s.loop && s.time >= s.duration ? 0 : s.time
    setSceneTime(start)
    set({ playing: true, time: start })
  },

  setPlaying: (playing) => set({ playing }),

  setSpeed: (speed) => set({ speed }),

  stepFrames: (direction, fps = 30) => {
    const t = stepTime(get().time, direction, fps, get().duration)
    setSceneTime(t)
    set({ time: t, playing: false })
  },

  selectAnimation: (id) => {
    const anim = sceneApi.getAnimation(id as AnimationId)
    if (!anim) return
    const t = clampTime(get().time, anim.duration)
    setSceneAnimation(id)
    setSceneTime(t)
    set({
      animationId: id,
      animationName: anim.name,
      duration: anim.duration,
      loop: anim.loop,
      keyframeTimes: keyframeTimes(anim.keyframes),
      time: t,
      playing: false,
    })
  },

  notify: (text) => set({ toast: { id: toastSeq++, text } }),
  dismissToast: () => set({ toast: null }),

  reload: () => {
    const meta = readTimeline(get().animationId)
    setSceneAnimation(meta.id)
    const t = clampTime(get().time, meta.duration)
    setSceneTime(t)
    set((s) => {
      const nodes = buildNodes()
      const selectedId = s.selectedId && nodes.some((n) => n.id === s.selectedId) ? s.selectedId : null
      const activeCamera =
        s.activeCamera && nodes.some((n) => n.id === s.activeCamera?.objectId) ? s.activeCamera : null
      return {
        nodes,
        rootIds: buildRootIds(),
        selectedId,
        activeCamera,
        counts: sceneCounts(),
        dirty: sceneApi.isDirty(),
        sceneName: sceneApi.getDocument().meta.name,
        revision: s.revision + 1,
        duration: meta.duration,
        animationId: meta.id,
        animationName: meta.name,
        animationOptions: meta.options,
        loop: meta.loop,
        keyframeTimes: meta.marks,
        time: t,
      }
    })
  },
}))

/** 当前选中的节点，不存在则为 null */
export function useSelectedNode(): SceneNodeView | null {
  return useWorkbench((s) => (s.selectedId ? s.nodes.find((n) => n.id === s.selectedId) ?? null : null))
}
