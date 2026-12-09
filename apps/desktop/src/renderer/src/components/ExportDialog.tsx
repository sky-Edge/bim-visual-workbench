/**
 * C7 导出面板：图片 / 视频 / 批量机位。
 *
 * 所有设置都在这一处，执行器在 export-runner.ts；这里只管参数、进度与断点续渲。
 */

import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type {
  BackgroundMode,
  ImageFormat,
  ResolutionId,
  SheetSizeId,
  VideoJobSummary,
  VideoResolutionId,
} from '@bimvz/render-export'
import {
  formatDuration,
  IMAGE_RESOLUTIONS,
  resolutionOf,
  SHEET_SPECS,
  VIDEO_RESOLUTIONS,
} from '@bimvz/render-export'
import { useWorkbench } from '../store'
import {
  addCamera,
  createCameraTourAnimation,
  createConstruction4DAnimation,
  createOrbitShowcaseAnimation,
  listCameraOptions,
  patchCameraOf,
  primaryCameraObjectOfAnimation,
  sceneMeta,
  sceneApi,
} from '../scene'
import { capturePreviewDataUrl, getViewportSurface, VIEWPORT_CAMERA_ID } from '../viewport-bridge'
import {
  exportPpt,
  exportSingleImage,
  resumeLabel,
  runBatchImages,
  runVideoJob,
  totalFramesFor,
  videoDefaultName,
  type RenderProgress,
} from '../export-runner'

type Busy = 'image' | 'batch' | 'video' | 'ppt' | null

const FPS_OPTIONS = [25, 30, 24] as const

export default function ExportDialog(): ReactElement | null {
  const tab = useWorkbench((s) => s.exportTab)
  const openExport = useWorkbench((s) => s.openExport)
  const closeExport = useWorkbench((s) => s.closeExport)
  const setModelExportOpen = useWorkbench((s) => s.setModelExportOpen)
  const notify = useWorkbench((s) => s.notify)
  const revision = useWorkbench((s) => s.revision)
  const time = useWorkbench((s) => s.time)
  const duration = useWorkbench((s) => s.duration)
  const activeCamera = useWorkbench((s) => s.activeCamera)
  const animationId = useWorkbench((s) => s.animationId)
  const animationName = useWorkbench((s) => s.animationName)
  const animationOptions = useWorkbench((s) => s.animationOptions)
  const reload = useWorkbench((s) => s.reload)
  const selectAnimation = useWorkbench((s) => s.selectAnimation)

  const cameras = useMemo(() => listCameraOptions(), [revision])
  const defaultImageCameraId = activeCamera?.objectId ?? VIEWPORT_CAMERA_ID
  const initialVideoAnimId = animationId ?? animationOptions[0]?.id ?? ''
  const initialAnimCamId = useMemo(
    () => primaryCameraObjectOfAnimation(initialVideoAnimId),
    [initialVideoAnimId, revision]
  )
  const defaultVideoCameraId = initialAnimCamId ?? activeCamera?.objectId ?? VIEWPORT_CAMERA_ID

  const [busy, setBusy] = useState<Busy>(null)
  const [progress, setProgress] = useState<RenderProgress | null>(null)
  const [phase, setPhase] = useState('')
  const [lastResult, setLastResult] = useState<{ path: string; kind: 'image' | 'video' | 'folder' | 'ppt' } | null>(null)
  const [resumeJobs, setResumeJobs] = useState<VideoJobSummary[]>([])
  const [activeJobId, setActiveJobId] = useState<string | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewTick, setPreviewTick] = useState(0)
  const cancelRef = useRef(false)
  const batchInitRef = useRef(cameras.length > 0)

  const [imageCameraId, setImageCameraId] = useState(defaultImageCameraId)
  const [imageTime, setImageTime] = useState(time)
  const [imageResolution, setImageResolution] = useState<ResolutionId>('hd')
  const [imageFormat, setImageFormat] = useState<ImageFormat>('png')
  const [imageBackground, setImageBackground] = useState<BackgroundMode>('scene')
  const [imageQuality, setImageQuality] = useState(0.95)
  const [imageSheet, setImageSheet] = useState<SheetSizeId | 'none'>('none')
  const [sheetDrawingNo, setSheetDrawingNo] = useState('BIM-01')
  const [sheetScale, setSheetScale] = useState('1:200')
  const [sheetAsPdf, setSheetAsPdf] = useState(true)

  const [videoCameraId, setVideoCameraId] = useState(defaultVideoCameraId)
  const [videoAnimationId, setVideoAnimationId] = useState(initialVideoAnimId)
  const [videoStart, setVideoStart] = useState(0)
  const [videoEnd, setVideoEnd] = useState(duration)
  const [videoResolution, setVideoResolution] = useState<VideoResolutionId>('1080p')
  const [videoFps, setVideoFps] = useState<(typeof FPS_OPTIONS)[number]>(25)

  const [batchCameraIds, setBatchCameraIds] = useState<string[]>(() => cameras.map((c) => c.id))
  const [batchPart, setBatchPart] = useState('全场')
  const [batchTime, setBatchTime] = useState(time)
  const [batchResolution, setBatchResolution] = useState<ResolutionId>('hd')
  const [batchFormat, setBatchFormat] = useState<ImageFormat>('png')
  const [batchBackground, setBatchBackground] = useState<BackgroundMode>('scene')
  const [batchFolder, setBatchFolder] = useState('')

  const [pptPart, setPptPart] = useState('全场')
  const [pptTitle, setPptTitle] = useState('{{项目名}} · 施工方案汇报')
  const [pptPresenter, setPptPresenter] = useState('')
  const [pptSummary, setPptSummary] = useState('')
  const [pptIncludeOverview, setPptIncludeOverview] = useState(true)
  const [pptIncludeSingle, setPptIncludeSingle] = useState(true)
  const [pptIncludeTwoUp, setPptIncludeTwoUp] = useState(false)
  const [pptIncludeQuad, setPptIncludeQuad] = useState(true)

  // 每次打开弹窗或切换标签时：出图默认同步「当前视口 / 当前激活机位」，出片自动绑定所选动画的主镜头
  useEffect(() => {
    if (tab === 'image') {
      setImageCameraId(activeCamera?.objectId ?? VIEWPORT_CAMERA_ID)
    } else if (tab === 'video') {
      const boundCam = primaryCameraObjectOfAnimation(videoAnimationId)
      setVideoCameraId(boundCam ?? activeCamera?.objectId ?? VIEWPORT_CAMERA_ID)
    }
  }, [tab, activeCamera, videoAnimationId])

  useEffect(() => {
    if (batchInitRef.current || cameras.length === 0) return
    batchInitRef.current = true
    setBatchCameraIds(cameras.map((c) => c.id))
  }, [cameras])

  useEffect(() => {
    if (animationOptions.some((a) => a.id === videoAnimationId)) return
    setVideoAnimationId(animationId ?? animationOptions[0]?.id ?? '')
  }, [animationId, animationOptions, videoAnimationId])

  useEffect(() => {
    if (animationId && videoAnimationId === animationId) {
      setVideoStart(0)
      setVideoEnd(duration)
    }
  }, [animationId, duration, videoAnimationId])

  useEffect(() => {
    setImageTime(time)
    setBatchTime(time)
  }, [time, tab])

  useEffect(() => {
    setProgress(null)
    setPhase('')
    setLastResult(null)
  }, [tab])

  // 实时渲染 16:9 离屏缩略图，让用户在出图/出片前一眼确认画面构图，彻底告别盲选机位
  useEffect(() => {
    if (tab !== 'image' && tab !== 'video') {
      setPreviewUrl(null)
      return
    }
    let alive = true
    setPreviewLoading(true)
    const timer = window.setTimeout(() => {
      const camId = tab === 'image' ? imageCameraId : videoCameraId
      const t = tab === 'image' ? imageTime : videoStart
      const anim = tab === 'image' ? animationId : videoAnimationId || null
      const bg = tab === 'image' ? imageBackground : 'scene'
      void capturePreviewDataUrl({
        cameraObjectId: camId,
        time: t,
        animationId: anim,
        background: bg,
        width: 480,
        height: 270,
      })
        .then((url) => {
          if (alive) setPreviewUrl(url)
        })
        .catch(() => {
          if (alive) setPreviewUrl(null)
        })
        .finally(() => {
          if (alive) setPreviewLoading(false)
        })
    }, 60)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [tab, imageCameraId, imageTime, imageBackground, videoCameraId, videoStart, videoAnimationId, animationId, revision, previewTick])

  useEffect(() => {
    if (tab !== 'video') return
    let alive = true
    void window.bimvz.listVideoJobs().then((res) => {
      if (alive && res.ok) {
        setResumeJobs(res.jobs.filter((j) => j.status === 'paused' || j.status === 'failed'))
      }
    })
    return () => {
      alive = false
    }
  }, [tab, busy])

  useEffect(() => {
    return window.bimvz.onExportProgress((p) => {
      if (activeJobId && p.jobId !== activeJobId) return
      if (p.percent !== undefined) {
        setProgress({
          done: p.frame ?? 0,
          total: p.totalFrames ?? 0,
          percent: p.percent,
          message: p.message ?? phase,
        })
      }
      if (p.message) setPhase(p.message)
      if (p.phase === 'done') {
        setProgress({ done: 1, total: 1, percent: 100, message: '出片完成' })
      }
    })
  }, [activeJobId, phase])

  if (tab === null) return null

  const images = IMAGE_RESOLUTIONS
  const videos = VIDEO_RESOLUTIONS
  const videoAnimBoundCameraId = primaryCameraObjectOfAnimation(videoAnimationId)
  const selectedImageCamera =
    imageCameraId === VIEWPORT_CAMERA_ID
      ? { id: VIEWPORT_CAMERA_ID, name: '当前视口画面' }
      : cameras.find((c) => c.id === imageCameraId) ?? { id: VIEWPORT_CAMERA_ID, name: '当前视口画面' }
  const selectedVideoCamera =
    videoCameraId === VIEWPORT_CAMERA_ID
      ? { id: VIEWPORT_CAMERA_ID, name: '当前视口视角' }
      : cameras.find((c) => c.id === videoCameraId) ?? { id: VIEWPORT_CAMERA_ID, name: '当前视口视角' }
  const videoFrames = totalFramesFor(videoStart, videoEnd, videoFps)
  const videoSize = resolutionOf(videoResolution)
  const batchCameras = cameras.filter((c) => batchCameraIds.includes(c.id))
  const boundedTime = (value: number, max: number): number =>
    Number.isFinite(value) ? Math.min(Math.max(value, 0), Math.max(0, max)) : 0

  const handleSaveOrSyncImageCamera = (): void => {
    const surface = getViewportSurface()
    if (!surface) return
    const view = surface.getCameraView()
    if (imageCameraId === VIEWPORT_CAMERA_ID) {
      const id = addCamera(view)
      if (!id) return
      reload()
      setImageCameraId(id)
      notify('已将当前视口画面保存为新机位，后续可随时一键复拍或批量出图。')
    } else {
      patchCameraOf(imageCameraId, {
        position: [...view.position],
        target: [...view.target],
        fov: Math.round(view.fov * 10) / 10,
        projection: view.projection,
        orthoHeight: view.orthoHeight,
      })
      reload()
      setPreviewTick((n) => n + 1)
      notify(`已用当前视口画面更新机位「${selectedImageCamera.name}」。`)
    }
  }

  const handleQuickCreateVideoAnim = (kind: 'orbit' | 'tour' | '4d'): void => {
    if (kind === 'orbit') {
      const res = createOrbitShowcaseAnimation(16)
      reload()
      selectAnimation(res.animationId)
      setVideoAnimationId(res.animationId)
      setVideoCameraId(res.cameraObjectId)
      setVideoStart(0)
      setVideoEnd(16)
      notify('已一键生成 16 秒「360° 全场环绕航拍」并自动绑定航拍主镜头！')
    } else if (kind === 'tour') {
      const res = createCameraTourAnimation()
      if (!res) {
        handleQuickCreateVideoAnim('orbit')
        return
      }
      const a = sceneApi.getAnimation(res.animationId as never)
      reload()
      selectAnimation(res.animationId)
      setVideoAnimationId(res.animationId)
      setVideoCameraId(res.cameraObjectId)
      setVideoStart(0)
      setVideoEnd(a?.duration ?? 12)
      notify(`已串联 ${res.stopCount} 个机位生成漫游动画并自动绑定镜头！`)
    } else {
      const res = createConstruction4DAnimation(18)
      if (!res) {
        notify('当前场景构件过少，无法生成 4D 施工建造动画。')
        return
      }
      reload()
      selectAnimation(res.animationId)
      setVideoAnimationId(res.animationId)
      setVideoCameraId(VIEWPORT_CAMERA_ID)
      setVideoStart(0)
      setVideoEnd(18)
      notify('已生成 18 秒「4D 施工建造动画」，将按当前视口视角录制建造全过程！')
    }
  }

  const toggleBatchCamera = (id: string): void => {
    setBatchCameraIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const setFormatSafe = (format: ImageFormat, background: BackgroundMode): void => {
    setBatchFormat(format)
    setBatchBackground(format === 'jpeg' && background === 'transparent' ? 'white' : background)
  }

  const chooseFolder = async (): Promise<string> => {
    const result = await window.bimvz.chooseExportFolder()
    if (!result.ok) {
      if (!result.canceled) notify(`选择文件夹失败：${result.error ?? '未知错误'}`)
      return ''
    }
    setBatchFolder(result.folderPath)
    return result.folderPath
  }

  const handleImage = async (): Promise<void> => {
    if (!selectedImageCamera || busy) return
    setBusy('image')
    setProgress({ done: 0, total: 1, percent: 0, message: '离屏渲染中…' })
    setPhase('离屏渲染')
    try {
      const path = await exportSingleImage({
        cameraObjectId: selectedImageCamera.id,
        cameraName: selectedImageCamera.name,
        time: imageTime,
        animationId: animationId,
        resolutionId: imageResolution,
        format: imageFormat,
        background: imageBackground,
        quality: imageQuality,
        ...(imageSheet !== 'none'
          ? {
              sheet: {
                size: imageSheet,
                drawingNo: sheetDrawingNo,
                scaleText: sheetScale,
                asPdf: sheetAsPdf,
              },
            }
          : {}),
      })
      setLastResult({ path, kind: 'image' })
      setProgress({ done: 1, total: 1, percent: 100, message: '出图完成' })
      notify(`出图完成：${path}`)
    } catch (e) {
      notify(`出图失败：${(e as Error).message}`)
    } finally {
      setBusy(null)
    }
  }

  const handleBatch = async (): Promise<void> => {
    if (busy || !batchCameras.length) {
      if (!batchCameras.length) notify('至少选一个机位')
      return
    }
    const folder = batchFolder || (await chooseFolder())
    if (!folder) return
    setBusy('batch')
    cancelRef.current = false
    setProgress({ done: 0, total: batchCameras.length, percent: 0, message: '准备批量出图' })
    setPhase('批量出图')
    try {
      const result = await runBatchImages({
        projectName: sceneMeta.projectName || sceneMeta.name,
        partName: batchPart,
        cameraObjectIds: batchCameraIds,
        cameras: batchCameras,
        time: batchTime,
        resolutionId: batchResolution,
        format: batchFormat,
        background: batchBackground,
        quality: 0.95,
        folderPath: folder,
        animationId,
        onProgress: setProgress,
        shouldCancel: () => cancelRef.current,
      })
      setLastResult({ path: folder, kind: 'folder' })
      setProgress({ done: result.rows.length, total: batchCameras.length, percent: 100, message: '批量出图完成' })
      notify(
        result.canceled
          ? `批量出图已取消：已保存 ${result.rows.length} 张`
          : `批量出图完成：${result.rows.length} 张${result.csvPath ? '，清单已生成' : ''}。`
      )
    } catch (e) {
      notify(`批量出图失败：${(e as Error).message}`)
    } finally {
      setBusy(null)
    }
  }

  const handlePpt = async (): Promise<void> => {
    if (busy) return
    if (!cameras.length) {
      notify('场景里没有机位，先插入一个机位再导出 PPT。')
      return
    }
    setBusy('ppt')
    setProgress({ done: 0, total: cameras.length, percent: 0, message: '准备导出 PPT' })
    setPhase('逐机位出图')
    try {
      const summaryLines = pptSummary
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
      const path = await exportPpt({
        cameras,
        partName: pptPart,
        time,
        animationId,
        title: pptTitle,
        presenter: pptPresenter,
        summaryLines,
        includeOverview: pptIncludeOverview,
        includeSinglePages: pptIncludeSingle,
        includeTwoUp: pptIncludeTwoUp,
        includeQuad: pptIncludeQuad,
        onProgress: setProgress,
      })
      setLastResult({ path, kind: 'ppt' })
      setProgress({ done: 1, total: 1, percent: 100, message: 'PPT 导出完成' })
      notify(`PPT 已生成：${path}`)
    } catch (e) {
      notify(`PPT 导出失败：${(e as Error).message}`)
    } finally {
      setBusy(null)
    }
  }

  const startVideo = async (): Promise<void> => {
    if (busy || !selectedVideoCamera) return
    if (videoFrames <= 0) {
      notify('出片时间段为 0，先检查起止时间')
      return
    }
    const out = await window.bimvz.pickVideoPath(
      videoDefaultName(sceneMeta.projectName || sceneMeta.name, animationName, selectedVideoCamera.name)
    )
    if (!out.ok) {
      if (!out.canceled) notify(`无法选择输出路径：${out.error ?? '未知错误'}`)
      return
    }
    const size = resolutionOf(videoResolution)
    const settings = {
      projectName: sceneMeta.projectName || sceneMeta.name,
      cameraObjectId: selectedVideoCamera.id,
      cameraName: selectedVideoCamera.name,
      animationId: videoAnimationId,
      animationName: animationOptions.find((a) => a.id === videoAnimationId)?.name ?? animationName ?? '未命名动画',
      startTime: videoStart,
      endTime: videoEnd,
      resolutionId: videoResolution,
      fps: videoFps,
      quality: 19,
      width: size.width,
      height: size.height,
      totalFrames: videoFrames,
      outputPath: out.path,
    }
    setBusy('video')
    setProgress({ done: 0, total: videoFrames, percent: 0, message: '准备出片' })
    setPhase('逐帧渲染')
    cancelRef.current = false
    try {
      const created = await window.bimvz.createVideoJob(settings, videoFrames)
      if (!created.ok) throw new Error(created.error ?? '创建任务失败')
      setActiveJobId(created.id)
      const result = await runVideoJob({
        jobId: created.id,
        settings,
        startFrame: 0,
        totalFrames: videoFrames,
        shouldPause: () => cancelRef.current,
        onProgress: setProgress,
        onPhase: setPhase,
      })
      if (result.ok && result.path) {
        setLastResult({ path: result.path, kind: 'video' })
        notify(`出片完成：${result.path}`)
      } else if (result.paused) {
        notify(`出片已暂停：${result.nextFrame}/${result.totalFrames} 帧已保留，可稍后继续。`)
      } else {
        notify(`出片失败：${result.error ?? '未知错误'}`)
      }
    } catch (e) {
      notify(`出片失败：${(e as Error).message}`)
    } finally {
      setBusy(null)
      setActiveJobId(null)
    }
  }

  const resumeVideo = async (job: VideoJobSummary): Promise<void> => {
    if (busy) return
    setBusy('video')
    cancelRef.current = false
    setProgress({
      done: job.writtenFrames,
      total: job.totalFrames,
      percent: (job.writtenFrames / job.totalFrames) * 100,
      message: `从第 ${job.nextFrame + 1} 帧继续`,
    })
    setPhase('继续出片')
    setActiveJobId(job.id)
    try {
      const result = await runVideoJob({
        jobId: job.id,
        settings: job.settings,
        startFrame: job.nextFrame,
        totalFrames: job.totalFrames,
        shouldPause: () => cancelRef.current,
        onProgress: setProgress,
        onPhase: setPhase,
      })
      if (result.ok && result.path) {
        setLastResult({ path: result.path, kind: 'video' })
        notify(`续渲完成：${result.path}`)
      } else if (result.paused) {
        notify(`已再次暂停：${result.nextFrame}/${result.totalFrames} 帧已保留。`)
      } else {
        notify(`续渲失败：${result.error ?? '未知错误'}`)
      }
    } catch (e) {
      notify(`续渲失败：${(e as Error).message}`)
    } finally {
      setBusy(null)
      setActiveJobId(null)
    }
  }

  const discardResume = async (jobId: string): Promise<void> => {
    if (busy) return
    const res = await window.bimvz.discardVideoJob(jobId)
    if (!res.ok) {
      notify(`丢弃失败：${res.error ?? '未知错误'}`)
      return
    }
    setResumeJobs((prev) => prev.filter((j) => j.id !== jobId))
    notify('已丢弃未完成的出片任务')
  }

  const cancelCurrent = (): void => {
    cancelRef.current = true
    if (activeJobId) void window.bimvz.pauseVideoJob(activeJobId)
  }

  const close = (): void => {
    if (busy) return
    closeExport()
  }

  const tabButton = (id: 'image' | 'video' | 'batch' | 'ppt', label: string): ReactElement => (
    <button className={`export-tab${tab === id ? ' is-active' : ''}`} onClick={() => openExport(id)} disabled={busy !== null}>
      {label}
    </button>
  )

  return (
    <div className="export-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <section className="export-dialog" role="dialog" aria-modal="true" aria-label="导出">
        <header className="export-head">
          <div>
            <div className="export-title">导出</div>
            <div className="export-sub">离屏渲染 · 与视口同一套材质与光照</div>
          </div>
          <div className="export-tabs">
            {tabButton('image', '图片')}
            {tabButton('video', '视频')}
            {tabButton('batch', '批量机位')}
            {tabButton('ppt', 'PPT')}
            <button
              className="export-tab"
              disabled={busy !== null}
              onClick={() => {
                closeExport()
                setModelExportOpen(true)
              }}
              title="切换至三维模型格式导出窗口（GLB / glTF / OBJ / DXF / STL / PLY / USDZ）"
            >
              三维模型 ↗
            </button>
          </div>
          <button className="export-close" onClick={close} disabled={busy !== null} title="关闭">×</button>
        </header>

        <div className="export-body">
          {tab === 'image' && (
            <>
              <div className="export-live-preview">
                <div className="export-live-stage">
                  {previewUrl ? (
                    <img src={previewUrl} alt="出图画面预览" />
                  ) : (
                    <div className="export-live-placeholder">{previewLoading ? '正在生成实时预览…' : '预览准备中'}</div>
                  )}
                  <span className="export-live-badge">
                    {selectedImageCamera.name} · {resolutionOf(imageResolution).width}×{resolutionOf(imageResolution).height}
                  </span>
                </div>
                <div className="export-live-bar">
                  <span>所见即所得实时预览（与最终渲染图同源）</span>
                  <div className="export-live-btns">
                    <button type="button" className="export-mini" onClick={handleSaveOrSyncImageCamera}>
                      {imageCameraId === VIEWPORT_CAMERA_ID ? '存为机位' : '同步当前视口到此机位'}
                    </button>
                    <button type="button" className="export-mini" onClick={() => setPreviewTick((n) => n + 1)}>
                      刷新预览
                    </button>
                  </div>
                </div>
              </div>
              <div className="export-grid">
                <label className="export-field">
                  <span>画面来源 / 机位</span>
                  <select value={imageCameraId} onChange={(e) => setImageCameraId(e.target.value)}>
                    <option value={VIEWPORT_CAMERA_ID}>当前视口画面（所见即所得）</option>
                    {cameras.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
                <label className="export-field">
                  <span>时间</span>
                  <div className="export-inline">
                    <input type="number" step="0.1" min="0" max={duration} value={imageTime} onChange={(e) => setImageTime(boundedTime(Number(e.target.value), duration))} />
                    <em>s</em>
                  </div>
                </label>
                <label className="export-field">
                  <span>尺寸</span>
                  <select value={imageResolution} onChange={(e) => setImageResolution(e.target.value as ResolutionId)}>
                    {images.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                  </select>
                </label>
                <label className="export-field">
                  <span>格式</span>
                  <select
                    value={imageFormat}
                    onChange={(e) => {
                      const f = e.target.value as ImageFormat
                      setImageFormat(f)
                      if (f === 'jpeg' && imageBackground === 'transparent') setImageBackground('white')
                    }}
                  >
                    <option value="png">PNG</option>
                    <option value="jpeg">JPG</option>
                  </select>
                </label>
                <label className="export-field">
                  <span>背景</span>
                  <select
                    value={imageBackground}
                    onChange={(e) => {
                      const b = e.target.value as BackgroundMode
                      setImageBackground(b)
                      if (b === 'transparent') setImageFormat('png')
                    }}
                  >
                    <option value="scene">场景</option>
                    <option value="white">纯白</option>
                    <option value="transparent" disabled={imageFormat === 'jpeg'}>透明</option>
                  </select>
                </label>
                {imageFormat === 'jpeg' && (
                  <label className="export-field">
                    <span>JPG 质量</span>
                    <input type="range" min="0.6" max="1" step="0.01" value={imageQuality} onChange={(e) => setImageQuality(Number(e.target.value))} />
                    <em>{Math.round(imageQuality * 100)}%</em>
                  </label>
                )}
                <label className="export-field">
                  <span>工程图框</span>
                  <select value={imageSheet} onChange={(e) => setImageSheet(e.target.value as SheetSizeId | 'none')}>
                    <option value="none">无图框（纯渲染图）</option>
                    {SHEET_SPECS.map((s) => (
                      <option key={s.id} value={s.id}>{s.label}</option>
                    ))}
                  </select>
                </label>
                {imageSheet !== 'none' && (
                  <>
                    <label className="export-field">
                      <span>图号</span>
                      <input value={sheetDrawingNo} onChange={(e) => setSheetDrawingNo(e.target.value)} placeholder="如 BIM-01" />
                    </label>
                    <label className="export-field">
                      <span>比例</span>
                      <input value={sheetScale} onChange={(e) => setSheetScale(e.target.value)} placeholder="如 1:200" />
                    </label>
                    <label className="export-field">
                      <span>图纸格式</span>
                      <select value={sheetAsPdf ? 'pdf' : 'img'} onChange={(e) => setSheetAsPdf(e.target.value === 'pdf')}>
                        <option value="pdf">PDF 工程图（按图幅毫米打印）</option>
                        <option value="img">带图框 {imageFormat === 'png' ? 'PNG' : 'JPG'}</option>
                      </select>
                    </label>
                  </>
                )}
              </div>
              <div className="export-preview-line">
                <span>
                  {selectedImageCamera?.name ?? '无机位'} ·{' '}
                  {imageSheet !== 'none'
                    ? `${imageSheet} 图框 · ${sheetAsPdf ? 'PDF' : imageFormat.toUpperCase()}`
                    : `${resolutionOf(imageResolution).width}×${resolutionOf(imageResolution).height} · ${imageFormat === 'png' ? 'PNG' : 'JPG'}`}
                </span>
                <span className="export-muted">当前动画时间 {imageTime.toFixed(2)}s · 使用动画采样</span>
              </div>
              <div className="export-actions">
                <button className="export-primary" disabled={!selectedImageCamera || busy !== null} onClick={() => void handleImage()}>
                  {busy === 'image' ? '出图中…' : imageSheet !== 'none' && sheetAsPdf ? '导出 PDF 图纸' : '出图'}
                </button>
              </div>
            </>
          )}

          {tab === 'video' && (
            <>
              {animationOptions.length === 0 && (
                <div className="export-quick-anim">
                  <div>
                    <b>还没有动画方案？1 秒直接生成再出片：</b>
                    <span>无需手动摆放相机，自动按模型尺度生成平滑运镜或 4D 施工动画</span>
                  </div>
                  <div className="export-quick-anim-btns">
                    <button type="button" className="export-mini primary" onClick={() => handleQuickCreateVideoAnim('orbit')}>
                      360° 环绕航拍
                    </button>
                    <button type="button" className="export-mini" onClick={() => handleQuickCreateVideoAnim('tour')}>
                      机位串烧漫游
                    </button>
                    <button type="button" className="export-mini" onClick={() => handleQuickCreateVideoAnim('4d')}>
                      4D 施工建造
                    </button>
                  </div>
                </div>
              )}
              <div className="export-live-preview">
                <div className="export-live-stage">
                  {previewUrl ? (
                    <img src={previewUrl} alt="视频首帧预览" />
                  ) : (
                    <div className="export-live-placeholder">{previewLoading ? '正在渲染首帧预览…' : '预览准备中'}</div>
                  )}
                  <span className="export-live-badge">
                    首帧 {videoStart.toFixed(1)}s · {selectedVideoCamera.name}
                    {videoAnimBoundCameraId && videoCameraId === videoAnimBoundCameraId ? '（★ 动画主镜头）' : ''}
                  </span>
                </div>
                <div className="export-live-bar">
                  <span>
                    {videoAnimBoundCameraId && videoCameraId !== videoAnimBoundCameraId
                      ? '提示：当前未选用本动画自带的运镜机位，录制时镜头将保持静止'
                      : '已就绪：视频逐帧同步动画镜头、构件位移与 4D 显隐'}
                  </span>
                  <div className="export-live-btns">
                    {videoAnimBoundCameraId && videoCameraId !== videoAnimBoundCameraId && (
                      <button
                        type="button"
                        className="export-mini primary"
                        onClick={() => setVideoCameraId(videoAnimBoundCameraId)}
                      >
                        切回动画主镜头
                      </button>
                    )}
                    <button type="button" className="export-mini" onClick={() => setPreviewTick((n) => n + 1)}>
                      刷新首帧
                    </button>
                  </div>
                </div>
              </div>
              <div className="export-grid">
                <label className="export-field">
                  <span>动画</span>
                  <select value={videoAnimationId} onChange={(e) => {
                    const nextAnimId = e.target.value
                    setVideoAnimationId(nextAnimId)
                    const a = sceneApi.getAnimation(nextAnimId as never)
                    setVideoStart(0)
                    setVideoEnd(a?.duration ?? duration)
                    const bound = primaryCameraObjectOfAnimation(nextAnimId)
                    setVideoCameraId(bound ?? VIEWPORT_CAMERA_ID)
                  }}>
                    {animationOptions.length === 0 && <option value="">（无动画 — 请先点上方一键生成）</option>}
                    {animationOptions.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </label>
                <label className="export-field">
                  <span>拍摄机位</span>
                  <select value={videoCameraId} onChange={(e) => setVideoCameraId(e.target.value)}>
                    <option value={VIEWPORT_CAMERA_ID}>当前视口视角（固定镜头 / 适合 4D 建造）</option>
                    {cameras.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.id === videoAnimBoundCameraId ? `★ ${c.name}（动画运镜主镜头）` : c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="export-field">
                  <span>起始</span>
                  <div className="export-inline"><input type="number" step="0.1" min="0" max={duration} value={videoStart} onChange={(e) => setVideoStart(boundedTime(Number(e.target.value), videoEnd))} /><em>s</em></div>
                </label>
                <label className="export-field">
                  <span>结束</span>
                  <div className="export-inline"><input type="number" step="0.1" min="0" max={duration} value={videoEnd} onChange={(e) => setVideoEnd(boundedTime(Number(e.target.value), duration))} /><em>s</em></div>
                </label>
                <label className="export-field">
                  <span>尺寸</span>
                  <select value={videoResolution} onChange={(e) => setVideoResolution(e.target.value as VideoResolutionId)}>
                    {videos.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                  </select>
                </label>
                <label className="export-field">
                  <span>帧率</span>
                  <select value={videoFps} onChange={(e) => setVideoFps(Number(e.target.value) as 24 | 25 | 30)}>
                    {FPS_OPTIONS.map((f) => <option key={f} value={f}>{f} fps</option>)}
                  </select>
                </label>
              </div>
              <div className="export-preview-line">
                <span>{selectedVideoCamera?.name ?? '无机位'} · {videoSize.width}×{videoSize.height} · {videoFrames} 帧 · {formatDuration(videoEnd - videoStart)}</span>
                <span className="export-muted">MP4 · H.264 · 优先 NVENC，失败自动回落软编</span>
              </div>
              <div className="export-actions">
                <button className="export-primary" disabled={!selectedVideoCamera || videoFrames <= 0 || busy !== null} onClick={() => void startVideo()}>
                  {busy === 'video' ? '出片中…' : '出片'}
                </button>
                {busy === 'video' && <button className="export-danger" onClick={cancelCurrent}>暂停</button>}
              </div>
              <div className="export-resume">
                <div className="export-section-title">未完成的出片</div>
                {resumeJobs.length === 0 ? (
                  <div className="export-muted">没有断点任务。出片暂停或应用退出后，这里会出现可继续的任务。</div>
                ) : (
                  resumeJobs.map((job) => (
                    <div className="export-resume-row" key={job.id}>
                      <div>
                        <b>{resumeLabel(job)}</b>
                        <span>{job.status === 'failed' ? `上次失败：${job.error ?? '未知'}` : '已暂停，可继续'}</span>
                      </div>
                      <div className="export-resume-actions">
                        <button className="export-mini primary" disabled={busy !== null} onClick={() => void resumeVideo(job)}>继续</button>
                        <button className="export-mini danger" disabled={busy !== null} onClick={() => void discardResume(job.id)}>丢弃</button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}

          {tab === 'batch' && (
            <>
              <div className="export-grid">
                <label className="export-field">
                  <span>部位</span>
                  <input value={batchPart} onChange={(e) => setBatchPart(e.target.value)} placeholder="例如 跨线桥" />
                </label>
                <label className="export-field">
                  <span>时间</span>
                  <div className="export-inline"><input type="number" step="0.1" min="0" max={duration} value={batchTime} onChange={(e) => setBatchTime(boundedTime(Number(e.target.value), duration))} /><em>s</em></div>
                </label>
                <label className="export-field">
                  <span>尺寸</span>
                  <select value={batchResolution} onChange={(e) => setBatchResolution(e.target.value as ResolutionId)}>
                    {images.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                  </select>
                </label>
                <label className="export-field">
                  <span>格式</span>
                  <select value={batchFormat} onChange={(e) => setFormatSafe(e.target.value as ImageFormat, batchBackground)}>
                    <option value="png">PNG</option>
                    <option value="jpeg">JPG</option>
                  </select>
                </label>
                <label className="export-field">
                  <span>背景</span>
                  <select value={batchBackground} onChange={(e) => setBatchBackground(e.target.value as BackgroundMode)}>
                    <option value="scene">场景</option>
                    <option value="white">纯白</option>
                    <option value="transparent" disabled={batchFormat === 'jpeg'}>透明</option>
                  </select>
                </label>
              </div>
              <div className="export-section-title">机位（{batchCameras.length}/{cameras.length}）</div>
              <div className="export-camera-list">
                {cameras.map((c) => (
                  <label className="export-camera" key={c.id}>
                    <input type="checkbox" checked={batchCameraIds.includes(c.id)} onChange={() => toggleBatchCamera(c.id)} />
                    <span>{c.name}</span>
                  </label>
                ))}
              </div>
              <div className="export-folder-line">
                <button className="export-mini" onClick={() => void chooseFolder()}>选择文件夹</button>
                <span className="export-folder" title={batchFolder}>{batchFolder || '未选择，开始时会弹选择框'}</span>
              </div>
              <div className="export-preview-line">
                <span>命名：项目_部位_机位_序号 · 同时生成 CSV 清单</span>
                <span className="export-muted">项目：{sceneMeta.projectName || sceneMeta.name}</span>
              </div>
              <div className="export-actions">
                <button className="export-primary" disabled={batchCameras.length === 0 || busy !== null} onClick={() => void handleBatch()}>
                  {busy === 'batch' ? '批量出图中…' : '批量出图'}
                </button>
                {busy === 'batch' && <button className="export-danger" onClick={() => { cancelRef.current = true }}>取消</button>}
              </div>
            </>
          )}

          {tab === 'ppt' && (
            <>
              <div className="export-grid">
                <label className="export-field">
                  <span>封面标题</span>
                  <input value={pptTitle} onChange={(e) => setPptTitle(e.target.value)} placeholder="支持 {{项目名}} {{部位}} {{日期}}" />
                </label>
                <label className="export-field">
                  <span>部位</span>
                  <input value={pptPart} onChange={(e) => setPptPart(e.target.value)} placeholder="例如 跨线桥" />
                </label>
                <label className="export-field">
                  <span>汇报单位 / 人</span>
                  <input value={pptPresenter} onChange={(e) => setPptPresenter(e.target.value)} placeholder="选填，显示于封面/封底" />
                </label>
                <label className="export-field">
                  <span>机位与画幅</span>
                  <div className="export-inline"><b>{cameras.length}</b><em>机位 · 16:9</em></div>
                </label>
              </div>
              <label className="export-field" style={{ marginTop: 8 }}>
                <span>概览要点（每行一条，支持占位符）</span>
                <input
                  value={pptSummary}
                  onChange={(e) => setPptSummary(e.target.value)}
                  placeholder="例如：主跨 80 m 上跨营业线；采用步履式顶推施工"
                />
              </label>
              <div className="export-section-title">页面版式</div>
              <div className="export-camera-list">
                <label className="export-camera">
                  <input type="checkbox" checked={pptIncludeOverview} onChange={(e) => setPptIncludeOverview(e.target.checked)} />
                  <span>项目概览页</span>
                </label>
                <label className="export-camera">
                  <input type="checkbox" checked={pptIncludeSingle} onChange={(e) => setPptIncludeSingle(e.target.checked)} />
                  <span>每机位单页</span>
                </label>
                <label className="export-camera">
                  <input type="checkbox" checked={pptIncludeTwoUp} onChange={(e) => setPptIncludeTwoUp(e.target.checked)} />
                  <span>双机位对比页</span>
                </label>
                <label className="export-camera">
                  <input type="checkbox" checked={pptIncludeQuad} onChange={(e) => setPptIncludeQuad(e.target.checked)} />
                  <span>四宫格速览页</span>
                </label>
              </div>
              <div className="export-preview-line">
                <span>占位符支持：{'{{项目名}}'} · {'{{部位}}'} · {'{{日期}}'} · {'{{汇报人}}'} · {'{{机位数}}'}</span>
                <span className="export-muted">每个机位先出 1080p JPEG，再由主进程排版</span>
              </div>
              <div className="export-actions">
                <button className="export-primary" disabled={cameras.length === 0 || busy !== null} onClick={() => void handlePpt()}>
                  {busy === 'ppt' ? '导出 PPT 中…' : '导出 PPT'}
                </button>
              </div>
            </>
          )}
        </div>

        {(busy !== null || progress) && (
          <footer className="export-foot">
            <div className="export-progress-head">
              <span>{busy ? phase || '处理中' : progress?.message}</span>
              <b>{progress ? `${Math.round(progress.percent)}%` : '—'}</b>
            </div>
            <div className="export-progress"><i style={{ width: `${progress?.percent ?? 0}%` }} /></div>
            {lastResult && (
              <div className="export-result">
                <span title={lastResult.path}>{lastResult.kind === 'folder' ? '输出文件夹：' : '已保存：'}{lastResult.path}</span>
                <button className="export-mini" onClick={() => void window.bimvz.showInFolder(lastResult.path)}>定位</button>
              </div>
            )}
          </footer>
        )}
      </section>
    </div>
  )
}
