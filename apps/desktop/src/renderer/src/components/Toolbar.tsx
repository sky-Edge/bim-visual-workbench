import { useEffect, type ReactElement } from 'react'
import { applyAtmospherePreset, atmosphereView } from '../scene'
import { useWorkbench } from '../store'
import { StudioIcon, type StudioIconName } from './StudioIcons'

const QUICK_MOODS: ReadonlyArray<{ id: string; icon: StudioIconName; label: string; tip: string }> = [
  { id: 'clear', icon: 'sun', label: '晴天', tip: '明快日光 + 瑞利蓝天 + 立体云层与高清硬柔影' },
  { id: 'dusk', icon: 'sunset', label: '黄金日落', tip: '低角度暖金夕阳斜射，全桥拉出电影级长阴影与钢梁金光' },
  { id: 'cloudy', icon: 'cloud', label: '多云', tip: '柔和散射天光，建筑材质色彩还原最均衡' },
  { id: 'night', icon: 'moon', label: '星夜', tip: '深蓝星穹与清冷月光高光层次' },
] as const

export default function Toolbar({
  onImportModel,
  onImportDrawing,
  onImportOblique,
}: {
  onImportModel: () => void
  onImportDrawing: () => void
  onImportOblique: () => void
}): ReactElement {
  const sceneName = useWorkbench((s) => s.sceneName)
  const dirty = useWorkbench((s) => s.dirty)
  const openExport = useWorkbench((s) => s.openExport)
  const setModelExportOpen = useWorkbench((s) => s.setModelExportOpen)

  const visualMode = useWorkbench((s) => s.visualMode)
  const setVisualMode = useWorkbench((s) => s.setVisualMode)
  const renderQuality = useWorkbench((s) => s.renderQuality)
  const setRenderQuality = useWorkbench((s) => s.setRenderQuality)
  const revision = useWorkbench((s) => s.revision)
  const reload = useWorkbench((s) => s.reload)
  const notify = useWorkbench((s) => s.notify)
  const sandtableBase = useWorkbench((s) => s.sandtableBase)
  const setSandtableBase = useWorkbench((s) => s.setSandtableBase)
  const concreteLook = useWorkbench((s) => s.concreteLook)
  const setConcreteLook = useWorkbench((s) => s.setConcreteLook)
  const resetConcreteLook = useWorkbench((s) => s.resetConcreteLook)
  const pileDisplay = useWorkbench((s) => s.pileDisplay)
  const setPileDisplay = useWorkbench((s) => s.setPileDisplay)
  const tourOpen = useWorkbench((s) => s.tourOpen)
  const setTourOpen = useWorkbench((s) => s.setTourOpen)
  const triModePlay = useWorkbench((s) => s.triModePlay)
  const triModeStage = useWorkbench((s) => s.triModeStage)
  const setTriModePlay = useWorkbench((s) => s.setTriModePlay)
  const appearanceOpen = useWorkbench((s) => s.appearanceOpen)
  const setAppearanceOpen = useWorkbench((s) => s.setAppearanceOpen)

  const leftPanelOpen = useWorkbench((s) => s.leftPanelOpen)
  const rightPanelOpen = useWorkbench((s) => s.rightPanelOpen)
  const toggleLeftPanel = useWorkbench((s) => s.toggleLeftPanel)
  const toggleRightPanel = useWorkbench((s) => s.toggleRightPanel)
  const toggleImmersive = useWorkbench((s) => s.toggleImmersive)

  const isImmersive = !leftPanelOpen && !rightPanelOpen
  const hasAppearanceActive = sandtableBase || concreteLook.enabled || pileDisplay.mode === 'short'
  const currentMoodId = revision >= 0 ? atmosphereView().id : 'clear'

  // 点击外部或按 Esc 自动收起「外观微调」浮层，避免一直挡住下方画面与按钮
  useEffect(() => {
    if (!appearanceOpen) return
    const close = (): void => setAppearanceOpen(false)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setAppearanceOpen(false)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [appearanceOpen, setAppearanceOpen])

  return (
    <header className="toolbar">
      {/* 左区：品牌、项目胶囊与左侧栏开关 */}
      <div className="tb-left">
        <div className="tb-brand">
          <span className="brand-mark" aria-hidden>
            <svg viewBox="0 0 18 18" width="16" height="16">
              <path d="M9 1.6l6.2 3.1v7.4L9 15.9 2.8 12.1V4.7z" fill="none" stroke="currentColor" strokeWidth="1.5" />
              <path d="M2.9 4.8L9 8l6.1-3.2M9 8v7.8" fill="none" stroke="currentColor" strokeWidth="1.1" opacity="0.6" />
            </svg>
          </span>
          <span className="brand-name">BIM 工作台</span>
        </div>

        <div className="tb-scene" title={dirty ? '当前项目有未保存修改' : '当前项目已保存'}>
          <i className={`tb-dirty${dirty ? ' is-on' : ''}`} />
          <span>{sceneName}</span>
        </div>

        <button
          className={`tb-icon-btn${leftPanelOpen ? ' is-active' : ''}`}
          onClick={toggleLeftPanel}
          title={leftPanelOpen ? '收起左侧大纲栏' : '展开左侧大纲栏'}
          aria-label="切换左侧栏"
        >
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden>
            <rect x="2" y="2.5" width="12" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.25" />
            <path d="M6 2.5v11" stroke="currentColor" strokeWidth="1.25" />
          </svg>
        </button>
      </div>

      {/* 中区：核心展示模式（写实 / 粒子）+ 快捷导入 */}
      <div className="tb-center">
        <div className="tb-mode-picker" role="group" aria-label="沙盘画面模式">
          <button
            className={`tb-mode-btn${visualMode === 'real' ? ' is-active' : ''}`}
            aria-pressed={visualMode === 'real'}
            onClick={() => {
              if (triModePlay) setTriModePlay(false)
              setVisualMode('real', true)
            }}
            title="写实模式：默认实体地质沙盘底座 + 真实物理材质（记住本次选择）"
          >
            <svg viewBox="0 0 18 18" width="13" height="13" aria-hidden>
              <path d="m2 14 4.8-6.8 3.2 4.3 2.3-3.1 3.7 5.6z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
              <circle cx="12.6" cy="4.6" r="1.4" fill="currentColor" />
            </svg>
            <span>写实</span>
          </button>
          <button
            className={`tb-mode-btn is-particle${visualMode === 'particle' ? ' is-active' : ''}`}
            aria-pressed={visualMode === 'particle'}
            onClick={() => {
              if (triModePlay) setTriModePlay(false)
              setVisualMode('particle', true)
            }}
            title="粒子科技沙盘：深海冷蓝调色 + 分层发光轮廓 + 星点粒子 + ≥45fps 自动降级守护（记住本次选择）"
          >
            <svg viewBox="0 0 18 18" width="13" height="13" aria-hidden>
              <path d="m4 5 9-1.2 1 9.2-6.3 1.7-3.7-9.7 6 4.6 3-5.8" fill="none" stroke="currentColor" strokeWidth="1.15" />
              <circle cx="4" cy="5" r="1.4" fill="currentColor" />
              <circle cx="13" cy="3.8" r="1.3" fill="currentColor" />
              <circle cx="14" cy="13" r="1.3" fill="currentColor" />
              <circle cx="7.7" cy="14.7" r="1.2" fill="currentColor" />
              <circle cx="10" cy="9.6" r="1.5" fill="currentColor" />
            </svg>
            <span>粒子沙盘</span>
          </button>
        </div>

        <button
          className={`tb-pill-btn tb-trimode-btn${triModePlay ? ' is-active' : ''}`}
          aria-pressed={triModePlay}
          onClick={() => setTriModePlay(!triModePlay)}
          title="三态连播：自动按「写实沙盘 → 工程概况（含节点全息）→ 粒子特效」循环演示"
        >
          <span className="tb-trimode-dot" aria-hidden />
          <span>
            {triModePlay
              ? `停止连播 · ${triModeStage === 'overview' ? '概况' : triModeStage === 'particle' ? '粒子' : '写实'}`
              : '三态连播'}
          </span>
        </button>

        <span className="tb-sep" />

        <div className="tb-import-group">
          <button
            className="tb-pill-btn"
            onClick={onImportModel}
            title="导入三维模型：GLB / GLTF / OBJ / STL / FBX / PLY（Ctrl+I，也支持直接拖进窗口）"
          >
            <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
              <path d="M8 2L13.5 5v6L8 14 2.5 11V5L8 2z" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
              <path d="M8 8v6M2.5 5L8 8l5.5-3" fill="none" stroke="currentColor" strokeWidth="1.1" opacity="0.65" />
            </svg>
            <span>导入模型</span>
          </button>
          <button
            className="tb-pill-btn"
            onClick={onImportDrawing}
            title="导入 CAD 图纸并参数化翻模：DWG / DXF（Ctrl+Shift+I）"
          >
            <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
              <rect x="2.2" y="2.6" width="11.6" height="10.8" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.25" />
              <path d="M5 6h6M5 9h4M10.5 9l1.2 1.2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
            </svg>
            <span>CAD 翻模</span>
          </button>
          <button
            className="tb-pill-btn"
            onClick={onImportOblique}
            title="导入大疆倾斜摄影 / 正射地面贴图：3D Tiles (B3DM) / DOM+DSM GeoTIFF / GLB / OBJ（Ctrl+Alt+I，支持直接拖入大疆文件夹）"
          >
            <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
              <path d="M1.8 11.5L5.2 6.2l3.1 3.8 2.2-2.8 3.7 4.3z" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
              <path d="M2 13.4h12" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" opacity="0.7" />
              <circle cx="11.8" cy="4.2" r="1.2" fill="currentColor" />
            </svg>
            <span>倾斜摄影</span>
          </button>
        </div>
      </div>

      {/* 右区：汇报导览、沙盘外观、导出与视图布局 */}
      <div className="tb-right">
        <button
          className={`tb-pill-btn${tourOpen ? ' is-active' : ''}`}
          title="工程概况分幕式交互导览：每幕可独立存视角并平滑飞镜播放"
          onClick={() => setTourOpen(!tourOpen)}
        >
          <span>工程概况</span>
        </button>

        <div className="tb-pop-anchor" onPointerDown={(e) => e.stopPropagation()}>
          <button
            className={`tb-pill-btn${appearanceOpen || hasAppearanceActive ? ' is-active' : ''}`}
            title="沙盘底座、混凝土色调亮度、桩长示意上限设置"
            onClick={() => setAppearanceOpen(!appearanceOpen)}
          >
            <span>外观微调</span>
          </button>

          {appearanceOpen && (
            <div className="tb-appearance-pop" onPointerDown={(e) => e.stopPropagation()}>
              <div className="tb-pop-head">
                <b>AAA 光影与沙盘外观</b>
                <button className="cmp-close" onClick={() => setAppearanceOpen(false)} title="关闭">
                  ×
                </button>
              </div>

              <div className="tb-pop-sec">
                <div className="tb-pop-row">
                  <span className="tb-pop-label">画面品质</span>
                  <div className="tb-seg-mini">
                    {([
                      ['cinematic', 'AAA 影视', 'HDR 环境反射 + GTAO 接触阴影 + 选择性日光泛光 + 世界三平面材质'],
                      ['high', '高画质', 'HDR 环境反射 + 选择性泛光 + 三平面材质（关闭 GTAO 更省显卡）'],
                      ['fast', '流畅', '轻量直出，老旧核显也稳 60 FPS'],
                    ] as const).map(([qid, label, tip]) => (
                      <button
                        key={qid}
                        className={renderQuality === qid ? 'is-active' : ''}
                        title={tip}
                        onClick={() => {
                          setRenderQuality(qid, true)
                          notify(`画面品质已切换为「${label}」`)
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="tb-mood-grid" role="group" aria-label="快捷光影氛围">
                  {QUICK_MOODS.map((m) => (
                    <button
                      key={m.id}
                      className={`tb-mood-btn${currentMoodId === m.id ? ' is-active' : ''}`}
                      title={m.tip}
                      onClick={() => {
                        if (visualMode === 'particle') setVisualMode('real', true)
                        applyAtmospherePreset(m.id)
                        reload()
                        notify(`光影氛围已切换为「${m.label}」（太阳角度、投影与天光反射已联动更新）`)
                      }}
                    >
                      <StudioIcon name={m.icon} size={13} />
                      <span>{m.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="tb-pop-sec">
                <label className="tb-pop-check">
                  <input
                    type="checkbox"
                    checked={visualMode === 'particle' || sandtableBase}
                    disabled={visualMode === 'particle'}
                    onChange={(e) => setSandtableBase(e.target.checked)}
                  />
                  <span>{visualMode === 'particle' ? '科技立体沙盘底座（粒子模式常开）' : '写实模式显示地质沙盘底座'}</span>
                </label>
              </div>

              <div className="tb-pop-sec">
                <div className="tb-pop-row">
                  <label className="tb-pop-check">
                    <input
                      type="checkbox"
                      checked={concreteLook.enabled}
                      onChange={(e) => setConcreteLook({ enabled: e.target.checked })}
                    />
                    <span>混凝土外观微调</span>
                  </label>
                  <button className="dwg-tiny-btn" onClick={resetConcreteLook}>
                    复原
                  </button>
                </div>
                <div className="tb-pop-controls">
                  <label>
                    <span>色调</span>
                    <input
                      type="color"
                      value={concreteLook.tint}
                      onChange={(e) => setConcreteLook({ enabled: true, tint: e.target.value })}
                    />
                  </label>
                  <label className="tb-pop-range">
                    <span>亮度 {Math.round(concreteLook.brightness * 100)}%</span>
                    <input
                      type="range"
                      min={0.55}
                      max={1.5}
                      step={0.02}
                      value={concreteLook.brightness}
                      onChange={(e) => setConcreteLook({ enabled: true, brightness: Number(e.target.value) })}
                    />
                  </label>
                </div>
              </div>

              <div className="tb-pop-sec">
                <div className="tb-pop-row">
                  <span className="tb-pop-label">桩长展示</span>
                  <div className="tb-seg-mini">
                    <button
                      className={pileDisplay.mode === 'real' ? 'is-active' : ''}
                      onClick={() => setPileDisplay({ mode: 'real' })}
                    >
                      真实桩长
                    </button>
                    <button
                      className={pileDisplay.mode === 'short' ? 'is-active' : ''}
                      onClick={() => setPileDisplay({ mode: 'short' })}
                    >
                      示意上限
                    </button>
                  </div>
                </div>
                {pileDisplay.mode === 'short' && (
                  <label className="tb-pop-limit">
                    <span>显示上限（不改真实桩长）</span>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      step={1}
                      value={pileDisplay.maxLength}
                      onChange={(e) => setPileDisplay({ maxLength: Math.max(1, Number(e.target.value) || 8) })}
                    />
                    <em>m</em>
                  </label>
                )}
              </div>
            </div>
          )}
        </div>

        <button
          className="tb-pill-btn"
          onClick={() => setModelExportOpen(true)}
          title="导出场景为其他软件模型格式：GLB / glTF / OBJ(+MTL) / DXF / STL / PLY / USDZ（Ctrl+Alt+E）"
        >
          <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
            <path d="M8 2L13.5 5v6L8 14 2.5 11V5L8 2z" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
            <path d="M8 10V4.2M5.7 6.4L8 4.1l2.3 2.3" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>导出模型</span>
        </button>

        <button
          className="tb-cta-btn"
          onClick={() => openExport('image')}
          title="导出高清图、工程图框 PDF、MP4 漫游视频或汇报 PPT"
        >
          <span>导出成果</span>
        </button>

        <span className="tb-sep" />

        <button
          className={`tb-icon-btn${isImmersive ? ' is-active' : ''}`}
          onClick={toggleImmersive}
          title={isImmersive ? '退出沉浸全屏（Tab）' : '一键收起两侧面板进入全屏沙盘（Tab）'}
          aria-label="沉浸全屏"
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
            <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>

        <button
          className={`tb-icon-btn${rightPanelOpen ? ' is-active' : ''}`}
          onClick={toggleRightPanel}
          title={rightPanelOpen ? '收起右侧属性栏' : '展开右侧属性栏'}
          aria-label="切换右侧栏"
        >
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden>
            <rect x="2" y="2.5" width="12" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.25" />
            <path d="M10 2.5v11" stroke="currentColor" strokeWidth="1.25" />
          </svg>
        </button>
      </div>
    </header>
  )
}
