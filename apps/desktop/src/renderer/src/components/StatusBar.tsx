import type { ReactElement } from 'react'
import { useSelectedNode, useWorkbench } from '../store'

export default function StatusBar(): ReactElement {
  const counts = useWorkbench((s) => s.counts)
  const dirty = useWorkbench((s) => s.dirty)
  const fps = useWorkbench((s) => s.fps)
  const selected = useSelectedNode()

  return (
    <footer className="status">
      <div className="st-left">
        <span>
          对象 <b>{counts.objects}</b>
        </span>
        <i className="st-sep" />
        <span>
          网格 <b>{counts.meshes}</b>
        </span>
        <i className="st-sep" />
        <span>
          机位 <b>{counts.cameras}</b>
        </span>
        <i className="st-sep" />
        <span>
          灯光 <b>{counts.lights}</b>
        </span>
        {selected && (
          <>
            <i className="st-sep" />
            <span className="st-sel">选中：{selected.name}</span>
          </>
        )}
      </div>

      <div className="st-mid">
        所有改动经 sceneApi 落命令栈 · 撤销上限 200 步 · {dirty ? '有未保存改动' : '已保存'}
      </div>

      <div className="st-right">
        <span>帧率 {fps > 0 ? `${fps}` : '—'}</span>
      </div>
    </footer>
  )
}
