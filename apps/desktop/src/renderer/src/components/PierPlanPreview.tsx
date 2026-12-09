/**
 * CAD 桥梁可视化平面画布（纯 HTML5 Canvas 2D，零依赖）。
 *
 * 交互完全对齐 AutoCAD / BIM 工程习惯：
 * - 选区工具：
 *   1. 矩形（左→右蓝实线窗选=全包才选；右→左绿虚线交叉选=碰边即选；单击即点选）
 *   2. 自由套索（左键一笔圈出斜桥/不规则桩群，精准避开相邻构件）
 *   3. 多边形（左键逐点贴边框选，双击/右键/Enter 闭合，Backspace 撤回上一点）
 *   4. 抓手平移（单手左键拖图）
 * - 加减选：
 *   - 按住 Ctrl = +加选；按住 Shift = -减选（也可在工具栏直接锁定 +加选 / -减选）
 * - 万能视角控制：
 *   - 滚轮以光标为中心缩放；中键拖拽 / 右键拖拽 / 按住空格+左键拖拽 随时平移；F 键聚焦选中；Esc 取消/清空。
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import {
  applySelectionOp,
  pointInPolygon,
  selectShapesByPolygon,
  selectShapesByRect,
  type DrawShape,
  type Drawing,
  type PierCluster,
  type PierElevationSpec,
  type Pt,
  type SelectionBoolOp,
  type ShapeParamOverride,
} from '@bimvz/plugin-dwg'

interface ViewTransform {
  /** 像素 / 米 */
  scale: number
  /** 画布中心对应的图纸世界 X/Y */
  cx: number
  cy: number
}

interface ScreenPt {
  x: number
  y: number
}

export type CadSelectTool = 'rect' | 'lasso' | 'poly' | 'pan'

function fitBoundsView(
  bbox: [number, number, number, number],
  width: number,
  height: number,
  padRatio = 0.12
): ViewTransform {
  const bw = Math.max(1, bbox[2] - bbox[0])
  const bh = Math.max(1, bbox[3] - bbox[1])
  const sx = (width * (1 - padRatio * 2)) / bw
  const sy = (height * (1 - padRatio * 2)) / bh
  return {
    scale: Math.max(0.01, Math.min(sx, sy)),
    cx: (bbox[0] + bbox[2]) / 2,
    cy: (bbox[1] + bbox[3]) / 2,
  }
}

function hitTestShape(wx: number, wy: number, shapes: readonly DrawShape[], pickTolM: number): DrawShape | null {
  let best: DrawShape | null = null
  let bestArea = Infinity
  for (const s of shapes) {
    if (
      wx < s.bbox[0] - pickTolM ||
      wx > s.bbox[2] + pickTolM ||
      wy < s.bbox[1] - pickTolM ||
      wy > s.bbox[3] + pickTolM
    ) {
      continue
    }
    let hit = false
    if (s.kind === 'circle' && s.center && s.r !== undefined) {
      hit = Math.hypot(wx - s.center.x, wy - s.center.y) <= s.r + pickTolM
    } else if (s.pts.length >= 3) {
      hit = pointInPolygon({ x: wx, y: wy }, s.pts)
      if (!hit && pickTolM > 0) {
        hit =
          wx >= s.bbox[0] - pickTolM * 0.5 &&
          wx <= s.bbox[2] + pickTolM * 0.5 &&
          wy >= s.bbox[1] - pickTolM * 0.5 &&
          wy <= s.bbox[3] + pickTolM * 0.5 &&
          s.area < 40
      }
    }
    if (hit && s.area < bestArea) {
      bestArea = s.area
      best = s
    }
  }
  return best
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

export default function PierPlanPreview({
  drawing,
  clusters,
  specs,
  activeIdx,
  onSelectIdx,
  selectedShapeIds,
  onSelectedShapeIdsChange,
  shapeOverrides,
  onReverseOrder,
  focusNonce,
}: {
  drawing: Drawing
  clusters: readonly PierCluster[]
  specs: readonly PierElevationSpec[]
  activeIdx: number | null
  onSelectIdx: (idx: number) => void
  selectedShapeIds: readonly number[]
  onSelectedShapeIdsChange: (ids: number[], reason?: string) => void
  shapeOverrides: Record<number, ShapeParamOverride>
  onReverseOrder: () => void
  /** 外部递增此数字时自动放大聚焦到 activeIdx 墩位 */
  focusNonce?: number
}): ReactElement {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 720, h: 500 })
  const [tool, setTool] = useState<CadSelectTool>('rect')
  const [lockedOp, setLockedOp] = useState<SelectionBoolOp>('replace')
  const [polyCrossing, setPolyCrossing] = useState(false)
  const [showTexts, setShowTexts] = useState(true)
  const [view, setView] = useState<ViewTransform | null>(null)
  const [hoveredShapeId, setHoveredShapeId] = useState<number | null>(null)

  // 键盘实时修饰键状态（用于在工具栏实时点亮 +加选 / -减选 / 抓手）
  const [modKeys, setModKeys] = useState({ ctrl: false, shift: false, space: false })

  // 实时选区绘制状态
  const [rectDraft, setRectDraft] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const [lassoDraft, setLassoDraft] = useState<ScreenPt[]>([])
  const [polyDraft, setPolyDraft] = useState<ScreenPt[]>([])
  const [cursorLocal, setCursorLocal] = useState<ScreenPt | null>(null)

  const dragRef = useRef<{
    active: boolean
    kind: 'pan' | 'rect' | 'lasso'
    moved: boolean
    op: SelectionBoolOp
    startX: number
    startY: number
    startLocalX: number
    startLocalY: number
    startCx: number
    startCy: number
  }>({
    active: false,
    kind: 'pan',
    moved: false,
    op: 'replace',
    startX: 0,
    startY: 0,
    startLocalX: 0,
    startLocalY: 0,
    startCx: 0,
    startCy: 0,
  })

  const selectedIdSet = useMemo(() => new Set(selectedShapeIds), [selectedShapeIds])
  const shapeById = useMemo(() => new Map(drawing.shapes.map((s) => [s.id, s])), [drawing.shapes])
  const shapeToPierIdx = useMemo(() => {
    const m = new Map<number, number>()
    clusters.forEach((c, idx) => {
      for (const sid of c.shapeIds) m.set(sid, idx)
    })
    return m
  }, [clusters])

  const effectiveOp: SelectionBoolOp = modKeys.shift ? 'subtract' : modKeys.ctrl ? 'add' : lockedOp

  const resolveOpFromEvent = useCallback(
    (ctrlKey: boolean, metaKey: boolean, shiftKey: boolean): SelectionBoolOp => {
      if (shiftKey) return 'subtract'
      if (ctrlKey || metaKey) return 'add'
      return lockedOp
    },
    [lockedOp]
  )

  const contentBbox = useMemo<[number, number, number, number]>(() => {
    if (clusters.length > 0) {
      let x0 = Infinity
      let y0 = Infinity
      let x1 = -Infinity
      let y1 = -Infinity
      for (const c of clusters) {
        if (c.bbox[0] < x0) x0 = c.bbox[0]
        if (c.bbox[1] < y0) y0 = c.bbox[1]
        if (c.bbox[2] > x1) x1 = c.bbox[2]
        if (c.bbox[3] > y1) y1 = c.bbox[3]
      }
      if (Number.isFinite(x0)) return [x0, y0, x1, y1]
    }
    return drawing.core
  }, [clusters, drawing.core])

  // 监听画布容器尺寸变化，始终清晰铺满
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const sync = (): void => {
      const w = Math.max(240, Math.round(canvas.clientWidth))
      const h = Math.max(200, Math.round(canvas.clientHeight))
      setCanvasSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }))
    }
    sync()
    const ro = new ResizeObserver(sync)
    ro.observe(canvas)
    return () => ro.disconnect()
  }, [])

  // 初始视图自适应
  useEffect(() => {
    setView((prev) => prev ?? fitBoundsView(contentBbox, canvasSize.w, canvasSize.h))
  }, [contentBbox, canvasSize.w, canvasSize.h])

  const resetView = useCallback((): void => {
    setView(fitBoundsView(contentBbox, canvasSize.w, canvasSize.h))
  }, [contentBbox, canvasSize.w, canvasSize.h])

  const focusTarget = useCallback(
    (preferPierOnly = false): void => {
      let box: [number, number, number, number] | null = null
      if (!preferPierOnly && selectedShapeIds.length > 0) {
        let x0 = Infinity
        let y0 = Infinity
        let x1 = -Infinity
        let y1 = -Infinity
        for (const id of selectedShapeIds) {
          const s = shapeById.get(id)
          if (!s) continue
          if (s.bbox[0] < x0) x0 = s.bbox[0]
          if (s.bbox[1] < y0) y0 = s.bbox[1]
          if (s.bbox[2] > x1) x1 = s.bbox[2]
          if (s.bbox[3] > y1) y1 = s.bbox[3]
        }
        if (Number.isFinite(x0)) box = [x0, y0, x1, y1]
      }
      if (!box && activeIdx !== null && clusters[activeIdx]) {
        box = clusters[activeIdx]!.bbox
      }
      if (!box) return
      const pad = Math.max(8, Math.max(box[2] - box[0], box[3] - box[1]) * 1.35)
      setView(
        fitBoundsView([box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad], canvasSize.w, canvasSize.h, 0.12)
      )
    },
    [selectedShapeIds, shapeById, activeIdx, clusters, canvasSize.w, canvasSize.h]
  )

  // 当右侧墩表主动点击定位某座墩时自动飞过去
  useEffect(() => {
    if (!focusNonce) return
    focusTarget(true)
  }, [focusNonce]) // eslint-disable-line react-hooks/exhaustive-deps

  const screenToWorld = useCallback(
    (sx: number, sy: number, v: ViewTransform): Pt => ({
      x: v.cx + (sx - canvasSize.w / 2) / v.scale,
      y: v.cy - (sy - canvasSize.h / 2) / v.scale,
    }),
    [canvasSize.w, canvasSize.h]
  )

  const commitPolygonSelection = useCallback(
    (pts: readonly ScreenPt[], op: SelectionBoolOp): void => {
      if (!view || pts.length < 3) {
        setPolyDraft([])
        return
      }
      const worldPoly = pts.map((p) => screenToWorld(p.x, p.y, view))
      const hits = selectShapesByPolygon(drawing.shapes, worldPoly, polyCrossing)
      const nextIds = applySelectionOp(
        selectedShapeIds,
        hits.map((s) => s.id),
        op
      )
      onSelectedShapeIdsChange(
        nextIds,
        op === 'add'
          ? `多边形加选了 ${hits.length} 个构件`
          : op === 'subtract'
            ? `多边形减去了 ${hits.length} 个构件`
            : `多边形选中 ${nextIds.length} 个构件`
      )
      setPolyDraft([])
    },
    [view, screenToWorld, drawing.shapes, polyCrossing, selectedShapeIds, onSelectedShapeIdsChange]
  )

  // 全局键盘快捷键：Ctrl 加选 / Shift 减选 / Space 抓手 / Esc 取消或清空 / Enter 闭合多边形 / F 定位
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Control' || e.key === 'Meta') setModKeys((m) => (m.ctrl ? m : { ...m, ctrl: true }))
      if (e.key === 'Shift') setModKeys((m) => (m.shift ? m : { ...m, shift: true }))
      if (isTypingTarget(e.target)) return

      if (e.code === 'Space') {
        e.preventDefault()
        setModKeys((m) => (m.space ? m : { ...m, space: true }))
      } else if (e.key === 'Escape') {
        if (polyDraft.length > 0) {
          setPolyDraft([])
        } else if (selectedShapeIds.length > 0) {
          onSelectedShapeIdsChange([], '已清空选择')
        }
      } else if (e.key === 'Enter' && polyDraft.length >= 3) {
        e.preventDefault()
        commitPolygonSelection(polyDraft, resolveOpFromEvent(e.ctrlKey, e.metaKey, e.shiftKey))
      } else if (e.key === 'Backspace' && polyDraft.length > 0) {
        e.preventDefault()
        setPolyDraft((prev) => prev.slice(0, -1))
      } else if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey) {
        e.preventDefault()
        focusTarget(false)
      }
    }
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.key === 'Control' || e.key === 'Meta') setModKeys((m) => (m.ctrl ? { ...m, ctrl: false } : m))
      if (e.key === 'Shift') setModKeys((m) => (m.shift ? { ...m, shift: false } : m))
      if (e.code === 'Space') setModKeys((m) => (m.space ? { ...m, space: false } : m))
    }
    const onBlur = (): void => setModKeys({ ctrl: false, shift: false, space: false })

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [polyDraft, selectedShapeIds.length, onSelectedShapeIdsChange, commitPolygonSelection, resolveOpFromEvent, focusTarget])

  // 主绘图循环
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !view) return
    const w = canvasSize.w
    const h = canvasSize.h
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    }

    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.save()
    ctx.scale(dpr, dpr)

    // 深色 CAD 绘图区背景与极淡辅助十字网格
    ctx.fillStyle = '#09111b'
    ctx.fillRect(0, 0, w, h)

    const toX = (wx: number): number => w / 2 + (wx - view.cx) * view.scale
    const toY = (wy: number): number => h / 2 - (wy - view.cy) * view.scale

    // 1. 绘制 CAD 底图轮廓（选中=亮黄，悬停=青亮，已单设参数=翠绿）
    const maxDraw = Math.min(drawing.shapes.length, 5000)
    for (let i = 0; i < maxDraw; i++) {
      const s = drawing.shapes[i]!
      const isSelected = selectedIdSet.has(s.id)
      const isHover = s.id === hoveredShapeId && !isSelected
      const hasOverride = Boolean(shapeOverrides[s.id])
      ctx.strokeStyle = isSelected
        ? '#ffd166'
        : isHover
          ? '#38bdf8'
          : hasOverride
            ? '#4ade80'
            : 'rgba(130, 174, 218, 0.5)'
      ctx.fillStyle = isSelected
        ? 'rgba(255, 209, 102, 0.36)'
        : isHover
          ? 'rgba(56, 189, 248, 0.24)'
          : hasOverride
            ? 'rgba(74, 222, 128, 0.24)'
            : 'rgba(78, 161, 255, 0.11)'
      ctx.lineWidth = isSelected ? 2.3 : isHover ? 1.9 : hasOverride ? 1.6 : 1

      if (s.kind === 'circle' && s.center && s.r) {
        const sx = toX(s.center.x)
        const sy = toY(s.center.y)
        const sr = Math.max(1.5, s.r * view.scale)
        if (sx + sr < -10 || sx - sr > w + 10 || sy + sr < -10 || sy - sr > h + 10) continue
        ctx.beginPath()
        ctx.arc(sx, sy, sr, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      } else if (s.pts.length >= 3) {
        const bx0 = toX(s.bbox[0])
        const bx1 = toX(s.bbox[2])
        const by0 = toY(s.bbox[3])
        const by1 = toY(s.bbox[1])
        if (bx1 < -10 || bx0 > w + 10 || by1 < -10 || by0 > h + 10) continue
        ctx.beginPath()
        ctx.moveTo(toX(s.pts[0]!.x), toY(s.pts[0]!.y))
        for (let k = 1; k < s.pts.length; k++) {
          ctx.lineTo(toX(s.pts[k]!.x), toY(s.pts[k]!.y))
        }
        ctx.closePath()
        ctx.fill()
        ctx.stroke()
      }
    }

    // 2. 绘制原图文字
    if (showTexts && drawing.texts.length > 0) {
      const activeBox = activeIdx !== null ? clusters[activeIdx]?.bbox ?? null : null
      ctx.font = '10px "Microsoft YaHei", Consolas, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      const spanM = w / view.scale
      const step = spanM > 450 ? Math.max(1, Math.floor(drawing.texts.length / 140)) : 1
      for (let i = 0; i < drawing.texts.length; i += step) {
        const t = drawing.texts[i]!
        const txt = t.text.trim()
        if (!txt || txt.length > 22) continue
        const sx = toX(t.at.x)
        const sy = toY(t.at.y)
        if (sx < -40 || sx > w + 40 || sy < -20 || sy > h + 20) continue
        const nearActive =
          activeBox !== null &&
          t.at.x >= activeBox[0] - 12 &&
          t.at.x <= activeBox[2] + 12 &&
          t.at.y >= activeBox[1] - 12 &&
          t.at.y <= activeBox[3] + 12
        ctx.fillStyle = nearActive ? 'rgba(255, 224, 130, 0.95)' : 'rgba(155, 184, 212, 0.48)'
        ctx.fillText(txt, sx, sy)
      }
    }

    // 3. 绘制桥轴线顺序连线
    if (clusters.length >= 2) {
      ctx.save()
      ctx.strokeStyle = 'rgba(78, 161, 255, 0.38)'
      ctx.lineWidth = 1.1
      ctx.setLineDash([5, 4])
      ctx.beginPath()
      clusters.forEach((c, idx) => {
        const sx = toX(c.center.x)
        const sy = toY(c.center.y)
        if (idx === 0) ctx.moveTo(sx, sy)
        else ctx.lineTo(sx, sy)
      })
      ctx.stroke()
      ctx.restore()
    }

    // 4. 绘制墩位框与标签
    const zoomedIn = view.scale > 3.2
    clusters.forEach((c, idx) => {
      const isActive = idx === activeIdx
      const isFirst = idx === 0
      const isLast = idx === clusters.length - 1
      const isManual = c.labelSource === 'manual'
      const x0 = toX(c.bbox[0])
      const y0 = toY(c.bbox[3])
      const x1 = toX(c.bbox[2])
      const y1 = toY(c.bbox[1])
      const bw = Math.max(8, x1 - x0)
      const bh = Math.max(8, y1 - y0)
      const cx = toX(c.center.x)
      const cy = toY(c.center.y)

      ctx.save()
      if (zoomedIn) ctx.setLineDash([4, 4])
      ctx.strokeStyle = isActive
        ? 'rgba(255, 209, 102, 0.85)'
        : isManual
          ? 'rgba(192, 132, 252, 0.85)'
          : isFirst
            ? 'rgba(74, 222, 128, 0.7)'
            : isLast
              ? 'rgba(251, 146, 60, 0.7)'
              : 'rgba(56, 189, 248, 0.4)'
      ctx.lineWidth = isActive || isManual ? 1.6 : 1
      ctx.strokeRect(cx - bw / 2 - 2, cy - bh / 2 - 2, bw + 4, bh + 4)
      ctx.restore()

      const label = specs[idx]?.label || c.label
      const tag = isFirst ? `起·${label}` : isLast ? `终·${label}` : `${idx + 1}·${label}`
      const showTag = isActive || isManual || isFirst || isLast || clusters.length <= 30 || view.scale >= 1.4
      if (showTag) {
        ctx.font = `${isActive ? '700 11px' : '600 10px'} "Microsoft YaHei", Consolas, sans-serif`
        const tw = ctx.measureText(tag).width + 8
        const th = 16
        const ty = cy - bh / 2 - th - 4
        const clampedY = ty < 4 ? cy + bh / 2 + 4 : ty
        ctx.fillStyle = isActive
          ? '#ffd166'
          : isManual
            ? 'rgba(107, 33, 168, 0.92)'
            : isFirst
              ? 'rgba(22, 101, 52, 0.9)'
              : isLast
                ? 'rgba(154, 52, 18, 0.9)'
                : 'rgba(15, 31, 49, 0.84)'
        ctx.fillRect(cx - tw / 2, clampedY, tw, th)
        ctx.fillStyle = isActive ? '#0f172a' : '#e6f2ff'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(tag, cx, clampedY + th / 2)
      }
    })

    // 5. 绘制 CAD 实时选区（矩形窗选/交叉选、套索、多边形）
    const isSub = effectiveOp === 'subtract'
    const drawHudBadge = (text: string, x: number, y: number, color: string): void => {
      ctx.save()
      ctx.font = '600 10.5px "Microsoft YaHei", sans-serif'
      const tw = ctx.measureText(text).width + 12
      const bx = Math.min(w - tw - 6, Math.max(6, x + 12))
      const by = Math.min(h - 24, Math.max(6, y - 24))
      ctx.fillStyle = 'rgba(10, 18, 28, 0.92)'
      ctx.strokeStyle = color
      ctx.lineWidth = 1
      ctx.fillRect(bx, by, tw, 19)
      ctx.strokeRect(bx, by, tw, 19)
      ctx.fillStyle = color
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText(text, bx + 6, by + 9.5)
      ctx.restore()
    }

    if (rectDraft) {
      const crossing = rectDraft.x1 < rectDraft.x0
      const rx = Math.min(rectDraft.x0, rectDraft.x1)
      const ry = Math.min(rectDraft.y0, rectDraft.y1)
      const rw = Math.abs(rectDraft.x1 - rectDraft.x0)
      const rh = Math.abs(rectDraft.y1 - rectDraft.y0)
      const stroke = isSub ? '#f87171' : crossing ? '#4ade80' : '#60a5fa'
      const fill = isSub
        ? 'rgba(248, 113, 113, 0.16)'
        : crossing
          ? 'rgba(74, 222, 128, 0.16)'
          : 'rgba(96, 165, 250, 0.18)'
      ctx.save()
      ctx.fillStyle = fill
      ctx.strokeStyle = stroke
      ctx.lineWidth = 1.5
      if (crossing) ctx.setLineDash([6, 4])
      ctx.fillRect(rx, ry, rw, rh)
      ctx.strokeRect(rx, ry, rw, rh)
      ctx.restore()
      const opTag = isSub ? '-减选 · ' : effectiveOp === 'add' ? '+加选 · ' : ''
      drawHudBadge(`${opTag}${crossing ? '绿框交叉（碰边即选）' : '蓝框窗选（全包才选）'}`, rectDraft.x1, rectDraft.y1, stroke)
    }

    if (lassoDraft.length >= 2) {
      const stroke = isSub ? '#f87171' : polyCrossing ? '#4ade80' : '#60a5fa'
      const fill = isSub
        ? 'rgba(248, 113, 113, 0.16)'
        : polyCrossing
          ? 'rgba(74, 222, 128, 0.16)'
          : 'rgba(96, 165, 250, 0.18)'
      ctx.save()
      ctx.beginPath()
      ctx.moveTo(lassoDraft[0]!.x, lassoDraft[0]!.y)
      for (let i = 1; i < lassoDraft.length; i++) {
        ctx.lineTo(lassoDraft[i]!.x, lassoDraft[i]!.y)
      }
      ctx.closePath()
      ctx.fillStyle = fill
      ctx.strokeStyle = stroke
      ctx.lineWidth = 1.6
      if (polyCrossing) ctx.setLineDash([6, 4])
      ctx.fill()
      ctx.stroke()
      ctx.restore()
      const last = lassoDraft[lassoDraft.length - 1]!
      const opTag = isSub ? '-减选 · ' : effectiveOp === 'add' ? '+加选 · ' : ''
      drawHudBadge(`${opTag}自由套索（${polyCrossing ? '碰边' : '全包'}）`, last.x, last.y, stroke)
    }

    if (polyDraft.length >= 1) {
      const stroke = isSub ? '#f87171' : polyCrossing ? '#4ade80' : '#60a5fa'
      const fill = isSub
        ? 'rgba(248, 113, 113, 0.15)'
        : polyCrossing
          ? 'rgba(74, 222, 128, 0.15)'
          : 'rgba(96, 165, 250, 0.16)'
      ctx.save()
      ctx.beginPath()
      ctx.moveTo(polyDraft[0]!.x, polyDraft[0]!.y)
      for (let i = 1; i < polyDraft.length; i++) {
        ctx.lineTo(polyDraft[i]!.x, polyDraft[i]!.y)
      }
      if (cursorLocal) ctx.lineTo(cursorLocal.x, cursorLocal.y)
      if (polyDraft.length >= 2) {
        ctx.closePath()
        ctx.fillStyle = fill
        ctx.fill()
      }
      ctx.strokeStyle = stroke
      ctx.lineWidth = 1.6
      if (polyCrossing) ctx.setLineDash([6, 4])
      ctx.stroke()

      // 绘制顶点小圆点
      ctx.setLineDash([])
      for (let i = 0; i < polyDraft.length; i++) {
        const pt = polyDraft[i]!
        ctx.beginPath()
        ctx.arc(pt.x, pt.y, i === 0 ? 4.5 : 3.2, 0, Math.PI * 2)
        ctx.fillStyle = i === 0 ? '#ffd166' : stroke
        ctx.fill()
      }
      ctx.restore()
      const anchor = cursorLocal ?? polyDraft[polyDraft.length - 1]!
      drawHudBadge(
        polyDraft.length < 3
          ? `多边形 ${polyDraft.length} 点（继续点选顶点）`
          : `多边形 ${polyDraft.length} 点 · 双击 / 右键 / Enter 闭合`,
        anchor.x,
        anchor.y,
        stroke
      )
    }

    ctx.restore()
  }, [
    drawing,
    clusters,
    specs,
    activeIdx,
    view,
    canvasSize,
    showTexts,
    selectedIdSet,
    hoveredShapeId,
    shapeOverrides,
    rectDraft,
    lassoDraft,
    polyDraft,
    cursorLocal,
    effectiveOp,
    polyCrossing,
  ])

  function onWheel(e: React.WheelEvent<HTMLCanvasElement>): void {
    e.preventDefault()
    if (!view || !canvasRef.current) return
    const rect = canvasRef.current.getBoundingClientRect()
    const mx = e.clientX - rect.left
    const my = e.clientY - rect.top
    const factor = e.deltaY < 0 ? 1.24 : 1 / 1.24
    const nextScale = Math.min(5000, Math.max(0.0005, view.scale * factor))
    if (Math.abs(nextScale - view.scale) < 1e-9) return
    const wx = view.cx + (mx - rect.width / 2) / view.scale
    const wy = view.cy - (my - rect.height / 2) / view.scale
    setView({
      scale: nextScale,
      cx: wx - (mx - rect.width / 2) / nextScale,
      cy: wy + (my - rect.height / 2) / nextScale,
    })
  }

  function onPointerDown(e: React.PointerEvent<HTMLCanvasElement>): void {
    if (!view || !canvasRef.current) return
    const rect = canvasRef.current.getBoundingClientRect()
    const lx = e.clientX - rect.left
    const ly = e.clientY - rect.top
    const op = resolveOpFromEvent(e.ctrlKey, e.metaKey, e.shiftKey)

    // 多边形正在绘制时，右键直接闭合确认（若点数不足 3 则取消）
    if (tool === 'poly' && polyDraft.length > 0 && e.button === 2) {
      e.preventDefault()
      if (polyDraft.length >= 3) commitPolygonSelection(polyDraft, op)
      else setPolyDraft([])
      return
    }

    // 中键 / 右键 / 按住空格 / 抓手模式 → 随时平移画布
    const wantsPan = e.button === 1 || e.button === 2 || modKeys.space || tool === 'pan'
    if (wantsPan) {
      dragRef.current = {
        active: true,
        kind: 'pan',
        moved: false,
        op,
        startX: e.clientX,
        startY: e.clientY,
        startLocalX: lx,
        startLocalY: ly,
        startCx: view.cx,
        startCy: view.cy,
      }
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }

    if (e.button !== 0) return

    // 多边形工具：左键逐点落点（点回起点自动闭合）
    if (tool === 'poly') {
      if (polyDraft.length >= 3) {
        const first = polyDraft[0]!
        if (Math.hypot(lx - first.x, ly - first.y) <= 10) {
          commitPolygonSelection(polyDraft, op)
          return
        }
      }
      setPolyDraft((prev) => [...prev, { x: lx, y: ly }])
      return
    }

    // 矩形 / 自由套索工具
    const kind = tool === 'lasso' ? 'lasso' : 'rect'
    dragRef.current = {
      active: true,
      kind,
      moved: false,
      op,
      startX: e.clientX,
      startY: e.clientY,
      startLocalX: lx,
      startLocalY: ly,
      startCx: view.cx,
      startCy: view.cy,
    }
    if (kind === 'lasso') {
      setLassoDraft([{ x: lx, y: ly }])
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function onPointerMove(e: React.PointerEvent<HTMLCanvasElement>): void {
    if (!view || !canvasRef.current) return
    const rect = canvasRef.current.getBoundingClientRect()
    const lx = e.clientX - rect.left
    const ly = e.clientY - rect.top
    setCursorLocal({ x: lx, y: ly })

    const d = dragRef.current
    if (!d.active) {
      // 悬停预览高亮
      const wpt = screenToWorld(lx, ly, view)
      const tolM = Math.min(2.5, 7 / Math.max(0.1, view.scale))
      const hit = hitTestShape(wpt.x, wpt.y, drawing.shapes, tolM)
      setHoveredShapeId(hit ? hit.id : null)
      return
    }

    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (Math.hypot(dx, dy) > 4) d.moved = true

    if (d.kind === 'pan') {
      setView({
        ...view,
        cx: d.startCx - dx / view.scale,
        cy: d.startCy + dy / view.scale,
      })
      return
    }

    if (d.kind === 'rect' && d.moved) {
      setRectDraft({ x0: d.startLocalX, y0: d.startLocalY, x1: lx, y1: ly })
      return
    }

    if (d.kind === 'lasso' && d.moved) {
      setLassoDraft((prev) => {
        const last = prev[prev.length - 1]
        if (last && Math.hypot(lx - last.x, ly - last.y) < 5) return prev
        return [...prev, { x: lx, y: ly }]
      })
    }
  }

  function onPointerUp(e: React.PointerEvent<HTMLCanvasElement>): void {
    const d = dragRef.current
    if (!d.active) return
    d.active = false
    const finalRect = rectDraft
    const finalLasso = lassoDraft
    setRectDraft(null)
    setLassoDraft([])
    if (!view || !canvasRef.current) return

    const op = resolveOpFromEvent(e.ctrlKey, e.metaKey, e.shiftKey)

    // 1. 矩形框选完成（左→右蓝框全包 / 右→左绿框碰边）
    if (d.kind === 'rect' && d.moved && finalRect) {
      const crossing = finalRect.x1 < finalRect.x0
      const p0 = screenToWorld(finalRect.x0, finalRect.y0, view)
      const p1 = screenToWorld(finalRect.x1, finalRect.y1, view)
      const hits = selectShapesByRect(drawing.shapes, p0.x, p0.y, p1.x, p1.y, crossing)
      const nextIds = applySelectionOp(
        selectedShapeIds,
        hits.map((s) => s.id),
        op
      )
      onSelectedShapeIdsChange(
        nextIds,
        op === 'add'
          ? `加选 ${hits.length} 个构件，共 ${nextIds.length} 个`
          : op === 'subtract'
            ? `减去 ${hits.length} 个构件，剩 ${nextIds.length} 个`
            : `${crossing ? '交叉窗选' : '全包窗选'}命中 ${nextIds.length} 个构件`
      )
      return
    }

    // 2. 自由套索完成
    if (d.kind === 'lasso' && d.moved && finalLasso.length >= 3) {
      const worldPoly = finalLasso.map((p) => screenToWorld(p.x, p.y, view))
      const hits = selectShapesByPolygon(drawing.shapes, worldPoly, polyCrossing)
      const nextIds = applySelectionOp(
        selectedShapeIds,
        hits.map((s) => s.id),
        op
      )
      onSelectedShapeIdsChange(
        nextIds,
        op === 'add'
          ? `套索加选 ${hits.length} 个构件，共 ${nextIds.length} 个`
          : op === 'subtract'
            ? `套索减去 ${hits.length} 个构件，剩 ${nextIds.length} 个`
            : `套索选中 ${nextIds.length} 个构件`
      )
      return
    }

    // 3. 平移拖拽结束或非左键单击，不触发点选
    if (d.moved || e.button !== 0) return

    // 4. 左键单击点选构件（支持 Ctrl 加选 / Shift 减选）
    const rect = canvasRef.current.getBoundingClientRect()
    const mx = e.clientX - rect.left
    const my = e.clientY - rect.top
    const wpt = screenToWorld(mx, my, view)
    const pickTolM = Math.min(3, 8 / Math.max(0.1, view.scale))
    const hitShape = hitTestShape(wpt.x, wpt.y, drawing.shapes, pickTolM)
    if (hitShape) {
      const nextIds = applySelectionOp(selectedShapeIds, [hitShape.id], op)
      onSelectedShapeIdsChange(nextIds)
      const pIdx = shapeToPierIdx.get(hitShape.id)
      if (pIdx !== undefined) onSelectIdx(pIdx)
      return
    }

    // 点在空白处：在「新选」模式下若点到某座墩范围内则高亮该墩，否则清空选择；加减选模式保留已选
    if (op === 'replace') {
      let bestIdx = -1
      let bestPx = 24
      clusters.forEach((c, idx) => {
        const sx = rect.width / 2 + (c.center.x - view.cx) * view.scale
        const sy = rect.height / 2 - (c.center.y - view.cy) * view.scale
        const inside = wpt.x >= c.bbox[0] && wpt.x <= c.bbox[2] && wpt.y >= c.bbox[1] && wpt.y <= c.bbox[3]
        const distPx = inside ? 0 : Math.hypot(sx - mx, sy - my)
        if (distPx < bestPx) {
          bestPx = distPx
          bestIdx = idx
        }
      })
      if (bestIdx >= 0) onSelectIdx(bestIdx)
      if (selectedShapeIds.length > 0) onSelectedShapeIdsChange([])
    }
  }

  function onDoubleClick(e: React.MouseEvent<HTMLCanvasElement>): void {
    if (tool === 'poly' && polyDraft.length >= 3) {
      e.preventDefault()
      // 双击时第 2 次 pointerdown 已添加重复顶点，去重后闭合
      const clean = polyDraft.length > 3 ? polyDraft.slice(0, -1) : polyDraft
      commitPolygonSelection(clean, resolveOpFromEvent(e.ctrlKey, e.metaKey, e.shiftKey))
    }
  }

  const overrideCount = Object.keys(shapeOverrides).length
  const activeCluster = activeIdx !== null ? clusters[activeIdx] : null
  const activeSpec = activeIdx !== null ? specs[activeIdx] : null
  const cursorClass = modKeys.space || tool === 'pan' ? ' is-grab' : ' is-crosshair'

  return (
    <div className="dwg-cad-pane">
      {/* 精简清晰的单行 CAD 工具条 */}
      <div className="dwg-cad-bar">
        <div className="dwg-cad-group" role="group" aria-label="选区工具">
          <button
            className={`dwg-cad-btn${tool === 'rect' ? ' is-active' : ''}`}
            onClick={() => {
              setTool('rect')
              setPolyDraft([])
            }}
            title="矩形窗选：左→右蓝实线全包才选，右→左绿虚线碰边即选；单击点选单个构件"
          >
            矩形
          </button>
          <button
            className={`dwg-cad-btn${tool === 'lasso' ? ' is-active' : ''}`}
            onClick={() => {
              setTool('lasso')
              setPolyDraft([])
            }}
            title="自由套索：左键一笔圈出斜桥/不规则范围，精准避开隔壁构件"
          >
            套索
          </button>
          <button
            className={`dwg-cad-btn${tool === 'poly' ? ' is-active' : ''}`}
            onClick={() => {
              setTool('poly')
              setPolyDraft([])
            }}
            title="多边形选区：左键逐点画多边形贴边，双击 / 右键 / Enter 闭合"
          >
            多边形
          </button>
          <button
            className={`dwg-cad-btn${tool === 'pan' ? ' is-active' : ''}`}
            onClick={() => {
              setTool('pan')
              setPolyDraft([])
            }}
            title="抓手平移：左键拖拽移动画布（任意模式下按住右键/中键/空格也可平移）"
          >
            平移
          </button>
        </div>

        {(tool === 'lasso' || tool === 'poly') && (
          <div className="dwg-cad-group" role="group" aria-label="套索判定方式">
            <button
              className={`dwg-cad-btn${!polyCrossing ? ' is-active' : ''}`}
              onClick={() => setPolyCrossing(false)}
              title="轮廓完全落在圈内才选中（圈承台下桩基时不会误选外圈承台）"
            >
              全包
            </button>
            <button
              className={`dwg-cad-btn${polyCrossing ? ' is-active-green' : ''}`}
              onClick={() => setPolyCrossing(true)}
              title="轮廓任意边线碰到选区即选中"
            >
              碰边
            </button>
          </div>
        )}

        <div className="dwg-cad-group" role="group" aria-label="加减选模式">
          <button
            className={`dwg-cad-btn${effectiveOp === 'replace' ? ' is-active' : ''}`}
            onClick={() => setLockedOp('replace')}
            title="每次选择替换当前选中"
          >
            新选
          </button>
          <button
            className={`dwg-cad-btn${effectiveOp === 'add' ? ' is-active-add' : ''}`}
            onClick={() => setLockedOp((v) => (v === 'add' ? 'replace' : 'add'))}
            title="追加到当前选区（快捷键：按住 Ctrl）"
          >
            +加选 (Ctrl)
          </button>
          <button
            className={`dwg-cad-btn${effectiveOp === 'subtract' ? ' is-active-sub' : ''}`}
            onClick={() => setLockedOp((v) => (v === 'subtract' ? 'replace' : 'subtract'))}
            title="从当前选区移除误选构件（快捷键：按住 Shift）"
          >
            -减选 (Shift)
          </button>
        </div>

        <div className="dwg-cad-right">
          {overrideCount > 0 && <span className="dwg-ov-badge">已设 {overrideCount} 件</span>}
          <label className="dwg-mini" title="显示或隐藏原 CAD 文字标注">
            <input type="checkbox" checked={showTexts} onChange={(e) => setShowTexts(e.target.checked)} /> 文字
          </label>
          <button
            className="dwg-mini"
            onClick={() => focusTarget(false)}
            disabled={activeIdx === null && selectedShapeIds.length === 0}
            title="放大定位到选中构件或当前墩位（快捷键 F）"
          >
            定位
          </button>
          <button className="dwg-mini" onClick={resetView} title="缩放到全桥全景">
            全景
          </button>
          <button
            className="dwg-mini"
            onClick={onReverseOrder}
            disabled={clusters.length <= 1}
            title="一键反转起终点墩号顺序（绿标=起点，橙标=终点）"
          >
            ⇄反转
          </button>
        </div>
      </div>

      {/* 满高 CAD 画布区域 */}
      <div className="dwg-cad-stage">
        <canvas
          ref={canvasRef}
          className={`dwg-cad-canvas${cursorClass}`}
          onContextMenu={(e) => e.preventDefault()}
          onWheel={onWheel}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onDoubleClick={onDoubleClick}
          onPointerLeave={() => {
            setHoveredShapeId(null)
            setCursorLocal(null)
          }}
        />
      </div>

      {/* 清晰简短的底部 CAD 提示条 */}
      <div className="dwg-plan-foot">
        <span>
          {tool === 'rect' && '矩形：左→右蓝框全包 · 右→左绿框碰边'}
          {tool === 'lasso' && `套索：左键一笔圈选（${polyCrossing ? '碰边即选' : '全包才选'}）`}
          {tool === 'poly' && '多边形：左键加点 · 双击/右键闭合 · Backspace 撤点'}
          {tool === 'pan' && '抓手：左键拖拽平移画布'}
          {' · '}
          <b>Ctrl</b> 加选 · <b>Shift</b> 减选 · <b>右键/中键/空格</b> 平移 · <b>Esc</b> 清空
        </span>
        {activeCluster && (
          <span className="dwg-plan-texts">
            当前墩：{activeSpec?.label || activeCluster.label}（第 {activeCluster.index + 1} 墩
            {activeCluster.spanFromPrevM !== null ? ` · 跨径 ${activeCluster.spanFromPrevM.toFixed(1)} m` : ' · 起点'}
            {activeCluster.nearbyTexts.length ? ` · 图字 ${activeCluster.nearbyTexts.slice(0, 3).join(' ')}` : ''}）
          </span>
        )}
      </div>
    </div>
  )
}
