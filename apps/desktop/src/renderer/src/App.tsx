import { useEffect, useMemo, useState, type ReactElement } from 'react'
import { AtmospherePanel, InspectorPanel, MaterialPanel, OutlinePanel } from '@bimvz/panels'
import Toolbar from './components/Toolbar'
import Viewport from './components/Viewport'
import TimelineBar from './components/TimelineBar'
import StatusBar from './components/StatusBar'
import Toast from './components/Toast'
import PanelHead from './components/PanelHead'
import { useSelectedNode, useWorkbench } from './store'
import {
  addCamera,
  addComponent,
  addLight,
  applyAtmospherePreset,
  applyCameraPreset,
  assignMaterialToObject,
  atmospherePresetViews,
  atmosphereView,
  cameraDataOf,
  cameraPresetViews,
  createMaterial,
  defaultMaterialId,
  deleteMaterial,
  deleteObject,
  duplicateObject,
  LIBRARY_COMPONENTS,
  lightDataOf,
  listMaterialViews,
  materialIdOfObject,
  patchAtmosphere,
  patchCameraOf,
  patchLightOf,
  patchMaterial,
  patchTransform,
  renameObject,
  reparentObject,
  sceneApi,
  toggleField,
} from './scene'
import { exportCurrentImage } from './viewport-bridge'
import { COMMAND_HINTS } from './menuCommands'

const LIBRARY_EXTRAS = [
  { id: 'camera', label: '机位' },
  { id: 'light', label: '灯光' },
] as const

export default function App(): ReactElement {
  const nodes = useWorkbench((s) => s.nodes)
  const rootIds = useWorkbench((s) => s.rootIds)
  const selectedId = useWorkbench((s) => s.selectedId)
  const select = useWorkbench((s) => s.select)
  const toggleVisible = useWorkbench((s) => s.toggleVisible)
  const notify = useWorkbench((s) => s.notify)
  const setTool = useWorkbench((s) => s.setTool)
  const reload = useWorkbench((s) => s.reload)
  const enterCamera = useWorkbench((s) => s.enterCamera)
  const exitCamera = useWorkbench((s) => s.exitCamera)
  const undo = useWorkbench((s) => s.undo)
  const redo = useWorkbench((s) => s.redo)
  const activeCamera = useWorkbench((s) => s.activeCamera)
  const togglePlay = useWorkbench((s) => s.togglePlay)
  const stepFrames = useWorkbench((s) => s.stepFrames)
  const selected = useSelectedNode()
  const revision = useWorkbench((s) => s.revision)

  const [rightTab, setRightTab] = useState<'inspector' | 'material' | 'atmosphere'>('inspector')
  const [selectedMaterialId, setSelectedMaterialId] = useState<string | null>(() => defaultMaterialId())
  const materials = useMemo(() => listMaterialViews(), [revision])
  const effectiveMaterialId = materials.some((m) => m.id === selectedMaterialId) ? selectedMaterialId : materials[0]?.id ?? null
  const selectedMaterial = materials.find((m) => m.id === effectiveMaterialId) ?? null
  const selectedCamera = useMemo(() => (selectedId ? cameraDataOf(selectedId) : null), [selectedId, revision])
  const selectedLight = useMemo(() => (selectedId ? lightDataOf(selectedId) : null), [selectedId, revision])
  const cameraPresets = useMemo(() => cameraPresetViews(), [])
  const atmosphere = useMemo(() => atmosphereView(), [revision])
  const atmospherePresets = useMemo(() => atmospherePresetViews(), [])

  /** 出图：离屏渲染 → PNG → 主进程保存框 */
  const runExport = async (): Promise<void> => {
    notify('出图：正在渲染 1920×1080 PNG…')
    try {
      const path = await exportCurrentImage('hd')
      notify(`出图完成：${path}`)
    } catch (e) {
      notify(`出图失败：${(e as Error).message}`)
    }
  }

  // 选对象时，材质页自动跟随该对象当前材质
  useEffect(() => {
    if (!selectedId) return
    const mid = materialIdOfObject(selectedId)
    if (mid) setSelectedMaterialId(mid)
  }, [selectedId])

  const insertLibrary = (kind: (typeof LIBRARY_COMPONENTS)[number]['kind'], params: Record<string, number>, label: string): void => {
    try {
      const id = addComponent(kind, params, label)
      select(id)
      notify(`已新建「${label}」，位置在场景中心东侧，Ctrl+Z 撤销。`)
    } catch (e) {
      notify(`新建失败：${(e as Error).message}`)
    }
  }

  const insertCamera = (): void => {
    try {
      const id = addCamera()
      if (!id) return
      select(id)
      setRightTab('inspector')
      notify('已新建机位，按场景包围盒取景；双击大纲可进入，右侧可改相机参数。')
    } catch (e) {
      notify(`新建机位失败：${(e as Error).message}`)
    }
  }

  const insertLight = (): void => {
    try {
      const id = addLight()
      if (!id) return
      select(id)
      setRightTab('inspector')
      notify('已新建平行光，类型/颜色/强度在右侧灯光参数里改。')
    } catch (e) {
      notify(`新建灯光失败：${(e as Error).message}`)
    }
  }

  const duplicateSelected = (): void => {
    if (!selected) return
    try {
      const id = duplicateObject(selected.id)
      if (!id) return
      select(id)
      notify(`已复制「${selected.name}」→ 新对象，整体偏移 3 m。`)
    } catch (e) {
      notify(`复制失败：${(e as Error).message}`)
    }
  }

  const deleteSelected = (): void => {
    if (!selected) return
    try {
      deleteObject(selected.id)
      select(null)
      notify(`已删除「${selected.name}」，Ctrl+Z 可撤销。`)
    } catch (e) {
      notify(`删除失败：${(e as Error).message}`)
    }
  }

  const handleReparent = (id: string, parentId: string | null): void => {
    try {
      reparentObject(id, parentId)
      const objName = nodes.find((n) => n.id === id)?.name ?? '对象'
      const parentName = parentId ? nodes.find((n) => n.id === parentId)?.name : null
      notify(parentName ? `已把「${objName}」挂到「${parentName}」下。` : `已把「${objName}」移到根级。`)
    } catch (e) {
      notify(`改父子失败：${(e as Error).message}`)
    }
  }

  const createNewMaterial = (): void => {
    const name = `材质${materials.length + 1}`
    const id = createMaterial(name)
    setSelectedMaterialId(id)
    setRightTab('material')
    notify(`已新建「${name}」，可改颜色后指定给对象。`)
  }

  const removeMaterial = (id: string): void => {
    const mat = materials.find((m) => m.id === id)
    if (!mat) return
    deleteMaterial(id)
    setSelectedMaterialId(defaultMaterialId())
    notify(`已删除材质「${mat.name}」，原来用它的网格回到新的默认材质。`)
  }

  const handlePatchCamera = (patch: Parameters<typeof patchCameraOf>[1]): void => {
    if (!selectedId) return
    patchCameraOf(selectedId, patch)
  }

  const handleCameraPreset = (presetId: string): void => {
    if (!selectedId) return
    const preset = cameraPresets.find((p) => p.id === presetId)
    applyCameraPreset(selectedId, presetId)
    if (preset) notify(`机位预设「${preset.label}」已应用，按当前场景包围盒重新取景。`)
  }

  const handlePatchLight = (patch: Parameters<typeof patchLightOf>[1]): void => {
    if (!selectedId) return
    patchLightOf(selectedId, patch)
  }

  const handleAtmospherePreset = (id: string): void => {
    const preset = atmospherePresets.find((p) => p.id === id)
    applyAtmospherePreset(id)
    if (preset) notify(`氛围已切换到「${preset.label}」。`)
  }

  // 场景事件 → 界面快照刷新（写操作一律走 sceneApi，界面只读）
  useEffect(() => {
    const handler = (): void => reload()
    const offs = [
      sceneApi.on('object:created', handler),
      sceneApi.on('object:updated', handler),
      sceneApi.on('object:deleted', handler),
      sceneApi.on('object:reparented', handler),
      sceneApi.on('material:changed', handler),
      sceneApi.on('camera:changed', handler),
      sceneApi.on('light:changed', handler),
      sceneApi.on('document:loaded', handler),
      sceneApi.on('document:dirty', handler),
    ]
    return () => offs.forEach((off) => off())
  }, [reload])

  // 挂载时强制拉一次最新快照（防止开发期 HMR 留下旧节点）
  useEffect(() => {
    reload()
  }, [reload])

  // 主进程菜单 → 渲染进程
  useEffect(() => {
    const bridge = window.bimvz
    if (!bridge) return
    const off = bridge.onMenuCommand((id: string) => {
      if (id === 'edit.deselect') {
        select(null)
        return
      }
      if (id === 'edit.undo') {
        undo()
        return
      }
      if (id === 'edit.redo') {
        redo()
        return
      }
      if (id === 'edit.delete') {
        deleteSelected()
        return
      }
      if (id === 'insert.camera') {
        insertCamera()
        return
      }
      if (id === 'insert.sun') {
        insertLight()
        return
      }
      if (id === 'render.image') {
        void runExport()
        return
      }
      if (id === 'help.keys') {
        notify('快捷键：Q 选择 · Esc 退出机位/取消选择 · Ctrl+Z 撤销 · Ctrl+Y 重做 · Ctrl+D 复制对象 · Delete 删除对象 · 空格播放 · ←/→ 逐帧')
        return
      }
      if (id === 'help.about') {
        bridge
          .getAppInfo()
          .then((info) => notify(`${info.name} v${info.version} · Electron ${info.electron} · 场景内核与相机灯光氛围已接线`))
          .catch(() => notify('读取版本失败：检查 src/preload/index.ts 是否被主进程加载。'))
        return
      }
      notify(COMMAND_HINTS[id] ?? `命令 ${id} 还没接线，先在界面上手动操作。`)
    })
    return off
  }, [select, notify, undo, redo, runExport, deleteSelected, insertCamera, insertLight])

  // 键盘：只接当前真能生效的两个键，其余给提示
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const target = e.target
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return
      if (e.key === 'Escape') {
        if (activeCamera) exitCamera()
        else select(null)
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        redo()
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        duplicateSelected()
        return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        deleteSelected()
        return
      }
      if (e.key === ' ') {
        if (target instanceof HTMLButtonElement) return
        e.preventDefault()
        togglePlay()
        return
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        stepFrames(e.key === 'ArrowRight' ? 1 : -1, e.shiftKey ? 3 : 30)
        return
      }
      const k = e.key.toLowerCase()
      if (k === 'q') {
        setTool('select')
        return
      }
      if (k === 'w' || k === 'e' || k === 'r') {
        const label = k === 'w' ? '移动' : k === 'e' ? '旋转' : '缩放'
        notify(`${label}工具：变换手柄属 C1 视口交互，W2 接。`)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [select, setTool, notify, undo, redo, activeCamera, togglePlay, stepFrames, duplicateSelected, deleteSelected])

  return (
    <div className="app">
      <Toolbar />

      <div className="col-left">
        <section className="panel panel-outline">
          <PanelHead title="大纲" extra={`${nodes.length} 个对象`} />
          <div className="panel-scroll">
            <OutlinePanel
              nodes={nodes}
              rootIds={rootIds}
              selectedId={selectedId}
              onSelect={select}
              onToggleVisible={toggleVisible}
              onReparent={handleReparent}
              onActivate={(id) => {
                const node = nodes.find((n) => n.id === id)
                if (node?.kind === 'camera') {
                  enterCamera(id)
                  notify(`进入机位：${node.name}。转动视角或按 Esc 退出。`)
                }
              }}
            />
          </div>
        </section>

        <section className="panel panel-library">
          <PanelHead title="构件库" extra="点击插入" />
          <div className="lib-grid">
            {LIBRARY_COMPONENTS.map((item) => (
              <button
                key={item.kind}
                className="lib-chip"
                onClick={() => insertLibrary(item.kind, item.params, item.label)}
                title={`${item.label}：${Object.entries(item.params)
                  .map(([k, v]) => `${k}=${v}`)
                  .join(' · ')}`}
              >
                {item.label}
              </button>
            ))}
            {LIBRARY_EXTRAS.map((item) => (
              <button
                key={item.id}
                className="lib-chip is-extra"
                onClick={() => (item.id === 'camera' ? insertCamera() : insertLight())}
                title={item.id === 'camera' ? '新建机位，参数在右侧相机面板里改' : '新建平行光，可再切换灯光类型'}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="lib-note">构件插到场景中心东侧；机位/灯光是可编辑记录。全部走命令栈，Ctrl+Z 撤销。</div>
        </section>
      </div>

      <div className="col-center">
        <Viewport />
      </div>

      <section className="panel col-right">
        <PanelHead
          title={rightTab === 'inspector' ? '属性' : rightTab === 'material' ? '材质' : '环境'}
          extra={rightTab === 'atmosphere' ? '预览与出图同源' : selected ? selected.name : undefined}
        />
        <div className="right-tabs">
          <button className={`right-tab${rightTab === 'inspector' ? ' is-active' : ''}`} onClick={() => setRightTab('inspector')}>
            属性
          </button>
          <button className={`right-tab${rightTab === 'material' ? ' is-active' : ''}`} onClick={() => setRightTab('material')}>
            材质{materials.length ? ` · ${materials.length}` : ''}
          </button>
          <button className={`right-tab${rightTab === 'atmosphere' ? ' is-active' : ''}`} onClick={() => setRightTab('atmosphere')}>
            环境
          </button>
        </div>
        <div className="panel-scroll">
          {rightTab === 'inspector' ? (
            <InspectorPanel
              node={selected}
              onRename={(name) => selected && renameObject(selected.id, name)}
              onPatchTransform={(field, axis, value) => selected && patchTransform(selected.id, field, axis, value)}
              onToggle={(field) => selected && toggleField(selected.id, field)}
              onDuplicate={duplicateSelected}
              onDelete={deleteSelected}
              camera={selectedCamera}
              light={selectedLight}
              cameraPresets={cameraPresets}
              onPatchCamera={handlePatchCamera}
              onApplyCameraPreset={handleCameraPreset}
              onPatchLight={handlePatchLight}
            />
          ) : rightTab === 'material' ? (
            <MaterialPanel
              materials={materials}
              selectedMaterialId={effectiveMaterialId}
              selectedObjectName={selected?.name ?? null}
              onSelectMaterial={setSelectedMaterialId}
              onPatchMaterial={patchMaterial}
              onAssignToSelected={() => {
                if (!selected || !effectiveMaterialId) return
                assignMaterialToObject(selected.id, effectiveMaterialId)
                notify(`已将「${selectedMaterial?.name ?? '材质'}」指定给「${selected.name}」。`)
              }}
              onCreateMaterial={createNewMaterial}
              onDeleteMaterial={removeMaterial}
              canDeleteMaterial
            />
          ) : (
            <AtmospherePanel
              atmosphere={atmosphere}
              presets={atmospherePresets}
              onApplyPreset={handleAtmospherePreset}
              onPatch={patchAtmosphere}
            />
          )}
        </div>
      </section>

      <TimelineBar />
      <StatusBar />
      <Toast />
    </div>
  )
}
