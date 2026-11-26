import { useEffect, useRef, useState, type ReactElement } from 'react'
import { ViewportSurface, type CameraView } from '@bimvz/viewport'
import { useWorkbench } from '../store'
import { cameraViewOf, getFrame, getGeometry, initialView } from '../scene'
import { bindSurface } from '../viewport-bridge'

export default function Viewport(): ReactElement {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const surfaceRef = useRef<ViewportSurface | null>(null)
  const prevViewRef = useRef<CameraView | null>(null)
  const select = useWorkbench((s) => s.select)
  const setFps = useWorkbench((s) => s.setFps)
  const selectedId = useWorkbench((s) => s.selectedId)
  const snap = useWorkbench((s) => s.snap)
  const revision = useWorkbench((s) => s.revision)
  const time = useWorkbench((s) => s.time)
  const activeCamera = useWorkbench((s) => s.activeCamera)
  const exitCamera = useWorkbench((s) => s.exitCamera)
  const [error, setError] = useState<string | null>(null)
  const activeView = activeCamera ? cameraViewOf(activeCamera.objectId) : null
  const viewInfo = activeView
    ? activeView.projection === 'orthographic'
      ? `正交 · 高度 ${Math.round(activeView.orthoHeight * 10) / 10} m`
      : `透视 · 视场 ${Math.round(activeView.fov * 10) / 10}°`
    : '透视 · 视场 38°'

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    let surface: ViewportSurface | null = null
    try {
      surface = new ViewportSurface(canvas, {
        getFrame,
        getGeometry,
        initialView: initialView(),
        onPick: (id) => select(id),
        onFps: (fps) => setFps(fps),
        // 用户自己转视角就退出机位锁定
        onViewChange: () => {
          if (useWorkbench.getState().activeCamera) exitCamera()
        },
      })
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err)
      setError(`视口启动失败（第 1 步：创建渲染器）。可能原因：显卡驱动不支持 WebGL2。请更新显卡驱动后重开软件。原始信息：${detail}`)
      return
    }

    surfaceRef.current = surface
    bindSurface(surface)
    surface.start()

    return () => {
      bindSurface(null)
      surface?.dispose()
      surfaceRef.current = null
    }
  }, [select, setFps, exitCamera])

  useEffect(() => {
    surfaceRef.current?.setSelection(selectedId ? [selectedId] : [])
  }, [selectedId])

  // 场景变了或时间轴走了就重绘（getFrame 每次都读当前 time）
  useEffect(() => {
    surfaceRef.current?.requestRender()
  }, [revision, time])

  // 切机位 / 回自由视角
  useEffect(() => {
    const surface = surfaceRef.current
    if (!surface) return
    if (activeCamera) {
      const view = cameraViewOf(activeCamera.objectId)
      if (view) {
        prevViewRef.current = surface.getCameraView()
        surface.setCameraView(view)
      }
      surface.setFrameCameraLock(true)
    } else {
      surface.setFrameCameraLock(false)
      if (prevViewRef.current) {
        surface.setCameraView(prevViewRef.current)
        prevViewRef.current = null
      }
    }
  }, [activeCamera])

  return (
    <div className="viewport-frame">
      <canvas ref={canvasRef} className="viewport-canvas" />

      <div className="vp-badge">
        <i className="vp-live" />
        预览
      </div>
      <div className="vp-info">{viewInfo} · 捕捉 {snap} m</div>
      <div className="vp-hint">左键旋转 · 右键平移 · 滚轮缩放 · 双击聚焦</div>

      {activeCamera && (
        <div className="vp-camera">
          <span>机位：{activeCamera.name}</span>
          <button onClick={exitCamera} title="退出机位，回到自由视角">
            退出
          </button>
        </div>
      )}

      {error && (
        <div className="vp-error">
          <div className="vp-error-title">视口没起来</div>
          <div className="vp-error-body">{error}</div>
        </div>
      )}
    </div>
  )
}
