import { useState, type ReactElement } from 'react'
import { useWorkbench, type ToolId } from '../store'
import { exportCurrentImage } from '../viewport-bridge'

interface ToolDef {
  id: ToolId
  label: string
  key: string
  /** W0 只有选择工具真能用 */
  ready: boolean
}

const TOOLS: ToolDef[] = [
  { id: 'select', label: '选择', key: 'Q', ready: true },
  { id: 'move', label: '移动', key: 'W', ready: false },
  { id: 'rotate', label: '旋转', key: 'E', ready: false },
  { id: 'scale', label: '缩放', key: 'R', ready: false },
]

function ToolIcon({ id }: { id: ToolId }): ReactElement {
  if (id === 'select') {
    return (
      <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden>
        <path d="M4 2.2l8.4 6.1-3.6.7 2.2 4.2-1.6.8-2.2-4.2-2.4 2.7z" fill="currentColor" opacity="0.9" />
      </svg>
    )
  }
  if (id === 'move') {
    return (
      <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden>
        <path d="M8 1.5v13M1.5 8h13" stroke="currentColor" strokeWidth="1.2" />
        <path d="M8 1.5l-2 2.3h4zM8 14.5l2-2.3h-4zM1.5 8l2.3-2v4zM14.5 8l-2.3 2v-4z" fill="currentColor" />
      </svg>
    )
  }
  if (id === 'rotate') {
    return (
      <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden>
        <path d="M13 8a5 5 0 1 1-1.7-3.8" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <path d="M13.4 1.8v3.4h-3.4z" fill="currentColor" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden>
      <path d="M3 13V3h10" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <rect x="9.6" y="9.6" width="4.4" height="4.4" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}

export default function Toolbar(): ReactElement {
  const tool = useWorkbench((s) => s.tool)
  const snap = useWorkbench((s) => s.snap)
  const sceneName = useWorkbench((s) => s.sceneName)
  const dirty = useWorkbench((s) => s.dirty)
  const setTool = useWorkbench((s) => s.setTool)
  const cycleSnap = useWorkbench((s) => s.cycleSnap)
  const notify = useWorkbench((s) => s.notify)
  const [exporting, setExporting] = useState(false)

  const handleExport = async (): Promise<void> => {
    if (exporting) return
    setExporting(true)
    notify('出图：正在渲染 1920×1080 PNG…')
    try {
      const path = await exportCurrentImage('hd')
      notify(`出图完成：${path}`)
    } catch (e) {
      notify(`出图失败：${(e as Error).message}`)
    } finally {
      setExporting(false)
    }
  }

  const pickTool = (def: ToolDef): void => {
    if (!def.ready) {
      notify(`${def.label}工具：变换手柄属于 C1 视口交互，W2 才接。现在先用「选择」点对象改参数。`)
      return
    }
    setTool(def.id)
  }

  return (
    <header className="toolbar">
      <div className="tb-brand">
        <span className="brand-mark" aria-hidden>
          <svg viewBox="0 0 18 18" width="18" height="18">
            <path d="M9 1.6l6.2 3.1v7.4L9 15.9 2.8 12.1V4.7z" fill="none" stroke="currentColor" strokeWidth="1.4" />
            <path d="M2.9 4.8L9 8l6.1-3.2M9 8v7.8" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.55" />
          </svg>
        </span>
        <span className="brand-name">BIM 可视化工作台</span>
      </div>

      <div className="tb-scene" title="场景名（来自 sceneApi 的文档元信息）">
        <i className={`tb-dirty${dirty ? ' is-on' : ''}`} />
        <span>{sceneName}</span>
      </div>

      <div className="tb-tools" role="group" aria-label="工具">
        {TOOLS.map((def) => (
          <button
            key={def.id}
            className={`tb-tool${tool === def.id ? ' is-active' : ''}${def.ready ? '' : ' is-todo'}`}
            title={`${def.label}（${def.key}）`}
            onClick={() => pickTool(def)}
          >
            <ToolIcon id={def.id} />
            <span>{def.label}</span>
          </button>
        ))}
      </div>

      <div className="tb-right">
        <button className="tb-chip" title="点一下切换捕捉步长" onClick={cycleSnap}>
          捕捉 <b>{snap} m</b>
        </button>
        <span className="tb-sep" />
        <button className="tb-btn" disabled={exporting} onClick={() => void handleExport()} title="按当前机位出 1920×1080 PNG">
          {exporting ? '出图中…' : '出图'}
        </button>
        <button
          className="tb-btn primary"
          onClick={() => notify('出片：mp4 导出在 C7，W4 实现。需要先有动画，时间轴 W3 才接。')}
        >
          出片
        </button>
      </div>
    </header>
  )
}
