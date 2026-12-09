import type { ReactElement } from 'react'
import { useSelectedNode, useWorkbench } from '../store'

export default function StatusBar(): ReactElement {
  const counts = useWorkbench((s) => s.counts)
  const dirty = useWorkbench((s) => s.dirty)
  const fps = useWorkbench((s) => s.fps)
  const visualMode = useWorkbench((s) => s.visualMode)
  const particleQualityTier = useWorkbench((s) => s.particleQualityTier)
  const tourHologramActive = useWorkbench((s) => s.tourHologramActive)
  const selectedIds = useWorkbench((s) => s.selectedIds)
  const selected = useSelectedNode()
  const tierLabel =
    particleQualityTier === 'high' ? '高画质' : particleQualityTier === 'medium' ? '中画质降级' : '节能降级'

  return (
    <footer className="status">
      <div className="st-left">
        <span>
          构件 <b>{counts.meshes}</b>
        </span>
        <i className="st-sep" />
        <span>
          机位 <b>{counts.cameras}</b>
        </span>
        <i className="st-sep" />
        <span>
          灯光 <b>{counts.lights}</b>
        </span>
        {selectedIds.length > 1 ? (
          <>
            <i className="st-sep" />
            <span className="st-sel">
              CAD 多选 · {selectedIds.length} 个对象{selected ? `（含 ${selected.name}）` : ''}
            </span>
          </>
        ) : (
          selected && (
            <>
              <i className="st-sep" />
              <span className="st-sel">当前选中 · {selected.name}</span>
            </>
          )
        )}
      </div>

      <div className="st-mid">
        Ctrl+点击加选 · Shift+点击减选 · F 聚焦 · Tab 沉浸 · Ctrl+Z 撤销
      </div>

      <div className="st-right">
        {tourHologramActive && (
          <>
            <span className="st-holo">节点全息</span>
            <i className="st-sep" />
          </>
        )}
        {visualMode === 'particle' && (
          <>
            <span className="st-tier" title="粒子模式帧率守护（目标 >= 45 FPS）自动画质档位">
              粒子 · {tierLabel}
            </span>
            <i className="st-sep" />
          </>
        )}
        <span className={`st-save${dirty ? ' is-dirty' : ''}`}>{dirty ? '未保存' : '已保存'}</span>
        <i className="st-sep" />
        <span>{fps > 0 ? `${fps} FPS` : '待机'}</span>
      </div>
    </footer>
  )
}
