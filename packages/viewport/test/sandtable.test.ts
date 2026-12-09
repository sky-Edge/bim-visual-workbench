import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import {
  classifyAccentMesh,
  computeDepthRulerTicks,
  computeSandtableBounds,
  extractCreaseSegmentsFromGeometry,
  gradeParticleColor,
  ParticleQualityGovernor,
  QUALITY_PROFILES,
  SandtableEngine,
  signedDistanceToCutout,
} from '../src/sandtable'

describe('科技粒子沙盘引擎纯函数', () => {
  it('立方体提取折痕边时剔除 6 个面的共面对角线，恰好保留 12 条结构棱边', () => {
    const box = new THREE.BoxGeometry(10, 4, 6)
    const segs = extractCreaseSegmentsFromGeometry(box, new THREE.Matrix4(), 0.2, 0.86)
    expect(segs.length).toBe(12)
    box.dispose()
  })

  it('沙盘包围盒自动适配不同跨度桥梁且地板顶面严格锁定在标高 0', () => {
    const bridgeBox = new THREE.Box3(new THREE.Vector3(-120, -18, -20), new THREE.Vector3(120, 14, 20))
    const b = computeSandtableBounds(bridgeBox)
    expect(b.cx).toBeCloseTo(0, 4)
    expect(b.halfW).toBeGreaterThan(120)
    expect(b.halfD).toBeGreaterThan(20)
    expect(b.minY).toBe(0)
    expect(b.skirtDepth).toBeGreaterThanOrEqual(18)
  })

  it('粒子科技调色将低饱和灰混凝土压成深海冷蓝调并限制在 [0,1]', () => {
    const [r, g, b] = gradeParticleColor(0.72, 0.72, 0.7)
    expect(b).toBeGreaterThan(g)
    expect(g).toBeGreaterThan(r)
    expect(r).toBeGreaterThanOrEqual(0)
    expect(b).toBeLessThanOrEqual(1)
  })
})

describe('单跨试点三态验证（薄裙边+深度标尺 / 全息互斥 / 45fps降级）', () => {
  function makeSingleSpanPilotMeshes(): THREE.Mesh[] {
    const makeMesh = (
      id: string,
      name: string,
      layerId: string,
      tags: string[],
      geo: THREE.BufferGeometry,
      pos: [number, number, number]
    ): THREE.Mesh => {
      const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial())
      m.position.set(...pos)
      m.updateMatrixWorld(true)
      m.userData = { objectId: id, objectName: name, layerId, tags }
      return m
    }

    return [
      makeMesh('span-1', '第1跨（0#~1# · 55m）钢板主梁与横梁', 'layer-steel', ['上部结构', '钢板梁'], new THREE.BoxGeometry(55, 2.8, 25), [0, 14, 0]),
      makeMesh('rail-1', '跨铁区段钢轨（沪昆铁路）', 'layer-context', ['环境', '铁路'], new THREE.BoxGeometry(80, 0.4, 1.5), [0, 2.6, 0]),
      makeMesh('pier-1', '1#-墩柱1', 'layer-piers', ['下部结构', '墩柱'], new THREE.BoxGeometry(2.2, 10, 2.2), [-27.5, 7.4, 0]),
      makeMesh('bearing-1', '1#-大里程支座1', 'layer-piers', ['支座'], new THREE.BoxGeometry(0.6, 0.3, 0.6), [-27.5, 12.6, 0]),
      makeMesh('pile-1', '1#-左桩-1a', 'layer-piles', ['下部结构', '桩基'], new THREE.CylinderGeometry(0.75, 0.75, 90, 12), [-27.5, -45, -6]),
      makeMesh('pile-2', '1#-右桩-1b', 'layer-piles', ['下部结构', '桩基'], new THREE.CylinderGeometry(0.75, 0.75, 90, 12), [27.5, -45, 6]),
    ]
  }

  it('薄裙边（8~12m）+ 完整桩身至 -90m + 深度标尺刻度计算正确', () => {
    const deepBox = new THREE.Box3(new THREE.Vector3(-40, -90, -20), new THREE.Vector3(40, 16, 20))
    const b = computeSandtableBounds(deepBox, { groundY: 2.4, thinSkirt: true, skirtDepth: 10 })
    expect(b.minY).toBeCloseTo(2.4, 4)
    expect(b.thinSkirt).toBe(true)
    expect(b.skirtDepth).toBeGreaterThanOrEqual(8)
    expect(b.skirtDepth).toBeLessThanOrEqual(12)
    expect(b.deepestY).toBe(-90)

    const ticks = computeDepthRulerTicks(b.minY, b.minY - b.skirtDepth, b.deepestY)
    expect(ticks[0]!.kind).toBe('ground')
    expect(ticks[0]!.label).toContain('+2.4m')
    expect(ticks[1]!.kind).toBe('cut')
    expect(ticks[ticks.length - 1]!.kind).toBe('pileToe')
    expect(ticks[ticks.length - 1]!.y).toBe(-90)
  })

  it('单跨试点三态切换：写实薄裙边 → 节点全息自动降粒子 → 粒子分层光边与点云', () => {
    const meshes = makeSingleSpanPilotMeshes()
    const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 3000)
    cam.position.set(-80, 50, 120)
    cam.lookAt(0, 0, 0)

    const engine = new SandtableEngine()
    engine.setConfig({ groundY: 2.4, thinSkirt: true, skirtDepth: 10, showDepthRuler: true })
    engine.setShowBase(true)
    engine.setMode('real')

    // 状态 1：写实沙盘底座（薄裙边 10m + 切口剖面线 + 深度标尺，不裁切 -90m 桩身）
    engine.update(meshes, cam, 1280, 720, 1, 0.5)
    const bounds = engine.getBounds()
    expect(bounds).not.toBeNull()
    expect(bounds!.thinSkirt).toBe(true)
    expect(bounds!.skirtDepth).toBe(10)
    expect(bounds!.deepestY).toBeLessThanOrEqual(-89)
    expect(engine.root.getObjectByName('__sandtable_depth_ruler')!.children.length).toBeGreaterThan(0)

    // 状态 3（先切粒子以验证后续全息降粒子）：验证语义分层 + 折痕光边 + Points
    engine.setMode('particle')
    engine.update(meshes, cam, 1280, 720, 1, 1.0)
    expect(classifyAccentMesh(meshes[0]!)).toBe('superstructure')
    expect(classifyAccentMesh(meshes[1]!)).toBe('railway')
    expect(classifyAccentMesh(meshes[3]!)).toBe('skip')
    expect(classifyAccentMesh(meshes[4]!)).toBe('pile')

    // 细化铁路粒子过滤：轨枕/扣件/护坡自动跳过防噪点与降帧，钢轨与接触网保留暖金高光
    const sleeperDummy = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
    sleeperDummy.userData = { objectName: '沪昆铁路 · III型预应力混凝土轨枕', tags: ['铁路', '轨枕'] }
    const catenaryDummy = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
    catenaryDummy.userData = { objectName: '沪昆铁路 · 25kV接触网H型镀锌钢柱', tags: ['铁路', '接触网'] }
    expect(classifyAccentMesh(sleeperDummy)).toBe('skip')
    expect(classifyAccentMesh(catenaryDummy)).toBe('railway')
    sleeperDummy.geometry.dispose()
    ;(sleeperDummy.material as THREE.Material).dispose()
    catenaryDummy.geometry.dispose()
    ;(catenaryDummy.material as THREE.Material).dispose()
    const accents = engine.root.getObjectByName('__sandtable_accents')!
    expect(accents.children.some((c) => c instanceof THREE.Mesh)).toBe(true)
    expect(accents.children.some((c) => c instanceof THREE.Points)).toBe(true)

    // 状态 2（工程概况节点特写全息）：开全息自动降粒子为写实，实现严格互斥
    const downgraded = engine.setTourFocus({ focusIds: ['span-1'], hologram: true })
    expect(downgraded).toBe(true)
    expect(engine.getMode()).toBe('real')
    expect(engine.isHologramActive()).toBe(true)
    engine.update(meshes, cam, 1280, 720, 1, 1.5)
    expect(engine.root.getObjectByName('__sandtable_tour_hologram')!.children.length).toBeGreaterThanOrEqual(3)

    // 反向互斥：切回粒子模式时自动清除全息
    engine.setMode('particle')
    expect(engine.isHologramActive()).toBe(false)

    engine.dispose()
    for (const m of meshes) {
      m.geometry.dispose()
      ;(m.material as THREE.Material).dispose()
    }
  })

  it('粒子帧率守护器（目标 >= 45 fps）：低帧自动降级 high -> medium -> low，充裕后稳态恢复', () => {
    const gov = new ParticleQualityGovernor({ targetFps: 45, downgradeHoldMs: 500, upgradeHoldMs: 800, switchCooldownMs: 300 })
    expect(gov.getTier()).toBe('high')

    // 模拟低端机 32 fps (~31.25ms/帧) 持续 0.8s -> 降级到 medium
    let changed = false
    for (let i = 0; i < 30; i++) {
      if (gov.sampleFrame(31.25)) changed = true
    }
    expect(changed).toBe(true)
    expect(gov.getTier()).toBe('medium')
    expect(QUALITY_PROFILES.medium.edgeRatio).toBeLessThan(QUALITY_PROFILES.high.edgeRatio)

    // 继续低帧越过冷却期 -> 降级到 low
    for (let i = 0; i < 40; i++) gov.sampleFrame(31.25)
    expect(gov.getTier()).toBe('low')
    expect(QUALITY_PROFILES.low.enableWaveRibbon).toBe(false)
    expect(QUALITY_PROFILES.low.maxDpr).toBe(1.0)

    // 帧率恢复至 60 fps (16.6ms) 持续超过冷却 + 保持期 -> 回升到 medium
    for (let i = 0; i < 110; i++) gov.sampleFrame(16.6)
    expect(gov.getTier()).toBe('medium')
  })

  it('航道定向挖空 SDF 精准判定旋转河槽内外边界，防止沙盘顶板覆盖低于地面的水体', () => {
    const ang = Math.PI / 6 // 30° 斜交航道
    const cutout = {
      cx: 100,
      cz: -20,
      dx: Math.cos(ang),
      dz: Math.sin(ang),
      halfLen: 110,
      halfWid: 31,
    }
    // 河心位于挖空内部 (< 0)
    expect(signedDistanceToCutout(100, -20, cutout)).toBeLessThan(-25)
    // 沿河轴 90m、偏河宽 20m 仍处于水体内 (< 0)
    const inX = 100 + Math.cos(ang) * 90 - Math.sin(ang) * 20
    const inZ = -20 + Math.sin(ang) * 90 + Math.cos(ang) * 20
    expect(signedDistanceToCutout(inX, inZ, cutout)).toBeLessThan(0)
    // 河岸外侧 40m 处于陆地沙盘地面 (> 0)
    const outX = 100 - Math.sin(ang) * 40
    const outZ = -20 + Math.cos(ang) * 40
    expect(signedDistanceToCutout(outX, outZ, cutout)).toBeCloseTo(9, 2)
  })
})
