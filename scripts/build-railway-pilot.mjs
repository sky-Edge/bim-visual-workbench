/**
 * 铁路细化试点场景构建脚本 —— 沪昆铁路（上/下行）跨桥段 144m 高精细试点
 *
 * 目的：先在单段试点验收钢轨、扣件、III型轨枕、道砟、路基电缆槽、1:1.5拱形骨架护坡、
 * 排水侧沟与 25kV 电气化接触网（H型柱+双腕臂+绝缘子+抛物线承力索+吊弦）的视觉精致度、
 * 沙盘融合度、桥梁净空及三角面性能预算，确认后再全桥三条铁路铺开。
 *
 * 输出：d:\app\bim开发\scenes\铁路细化试点-沪昆段.esscene（不修改原全桥模型）
 */

import fs from 'node:fs'
import path from 'node:path'
import {
  appendDetailedRailway,
  createRailwayBuckets,
  railwayBucketStats,
  REFINED_RAILWAY_MATERIALS,
} from './lib/railway-builder.mjs'

function round4(v) {
  return Math.round(v * 10000) / 10000
}

/** 从已验证的全桥场景提取跨沪昆段真实上下文（涉铁11#/12#桥墩、第18跨小箱梁），保持真实高程 */
function extractBridgeContextForHukun() {
  const fullPath = path.resolve('d:\\app\\bim开发\\scenes\\兴善公路全桥模型.esscene')
  const fullDoc = JSON.parse(fs.readFileSync(fullPath, 'utf8'))

  // 找到涉铁11#与涉铁12#桥墩的中心点与盖梁轴线，精准复现沪昆铁路交叉中心与斜交方向
  const findPierObjects = (code) =>
    Object.values(fullDoc.objects).filter(
      (o) =>
        o.kind === 'mesh' &&
        (o.name.startsWith(`${code}-`) || o.tags?.includes(code))
    )

  const pier11Meshes = findPierObjects('涉铁11#')
  const pier12Meshes = findPierObjects('涉铁12#')
  const span18Meshes = Object.values(fullDoc.objects).filter(
    (o) => o.kind === 'mesh' && /第18跨|涉铁11#~涉铁12#/.test(o.name)
  )

  const cap11 = pier11Meshes.find((o) => o.name === '涉铁11#-盖梁')
  const cap12 = pier12Meshes.find((o) => o.name === '涉铁12#-盖梁')
  if (!cap11 || !cap12) {
    throw new Error('未在全桥模型中找到涉铁11#/12#盖梁')
  }

  // 由涉铁11#与12#两座墩柱中点确定沪昆铁路交叉中心（按原设计 K2+144.426 在 2130.9 ~ 2165.9 中 t=0.3865）
  const tRail = (2144.426 - 2130.9) / (2165.9 - 2130.9)
  const p11 = cap11.transform.position
  const p12 = cap12.transform.position
  const rawCx = p11[0] + (p12[0] - p11[0]) * tRail
  const rawCz = p11[2] + (p12[2] - p11[2]) * tRail

  // 由涉铁11#墩4根墩柱的连线计算精确斜交轴向（铁路严格平行于斜交墩列！）
  const cols11 = pier11Meshes
    .filter((o) => o.name.includes('墩柱'))
    .sort((a, b) => a.transform.position[2] - b.transform.position[2])
  const cFirst = cols11[0].transform.position
  const cLast = cols11[cols11.length - 1].transform.position
  let dx = cLast[0] - cFirst[0]
  let dz = cLast[2] - cFirst[2]
  const dl = Math.hypot(dx, dz) || 1
  dx /= dl
  dz /= dl
  const nx = -dz
  const nz = dx

  return {
    fullDoc,
    rawCx,
    rawCz,
    dx,
    dz,
    nx,
    nz,
    contextMeshes: [...pier11Meshes, ...pier12Meshes, ...span18Meshes],
  }
}

/** 校验几何体是否有有效顶点、合法索引与朝外有向体积（闭合体） */
function verifyGeometryIntegrity(name, serialized, expectClosed = true) {
  const { positions: p, indices: idx } = serialized.geometry
  const nVerts = p.length / 3
  if (nVerts < 3 || idx.length < 3) throw new Error(`${name}: 空几何`)
  let cx = 0, cy = 0, cz = 0
  for (let i = 0; i < p.length; i += 3) {
    if (!Number.isFinite(p[i]) || !Number.isFinite(p[i + 1]) || !Number.isFinite(p[i + 2])) {
      throw new Error(`${name}: 非法顶点 NaN/Infinity`)
    }
    cx += p[i]; cy += p[i + 1]; cz += p[i + 2]
  }
  cx /= nVerts; cy /= nVerts; cz /= nVerts
  let vol6 = 0
  for (let t = 0; t < idx.length; t += 3) {
    if (idx[t] >= nVerts || idx[t + 1] >= nVerts || idx[t + 2] >= nVerts) {
      throw new Error(`${name}: 索引越界`)
    }
    const i0 = idx[t] * 3, i1 = idx[t + 1] * 3, i2 = idx[t + 2] * 3
    const ax = p[i0] - cx, ay = p[i0 + 1] - cy, az = p[i0 + 2] - cz
    const bx = p[i1] - cx, by = p[i1 + 1] - cy, bz = p[i1 + 2] - cz
    const dx = p[i2] - cx, dy = p[i2 + 1] - cy, dz = p[i2 + 2] - cz
    vol6 += ax * (by * dz - bz * dy) + ay * (bz * dx - bx * dz) + az * (bx * dy - by * dx)
  }
  if (expectClosed && vol6 < -1e-2) {
    throw new Error(`${name}: 发现法线反转（vol6=${vol6.toFixed(4)}）`)
  }
  return { triangles: idx.length / 3, vol6: Number(vol6.toFixed(2)) }
}

function buildPilotScene() {
  const { fullDoc, rawCx, rawCz, dx, dz, nx, nz, contextMeshes } = extractBridgeContextForHukun()

  // 将试点场景水平归零到沪昆铁路交叉中心（Y 保持真实 1985 国家高程基准）
  const shiftX = -rawCx
  const shiftZ = -rawCz

  const now = Date.now()
  const doc = {
    formatVersion: '1.0',
    meta: {
      id: `scene-rail-pilot-${now.toString(36)}`,
      name: '铁路细化试点 · 沪昆双线跨桥144m段',
      projectName: '嘉善县兴善公路涉铁段 · 精细铁路单段试点',
      createdAt: now,
      updatedAt: now,
      author: 'bimvz-railway-pilot',
    },
    settings: {
      unit: 'm',
      gridSize: 10,
      gridDivisions: 40,
      backgroundColor: [0.09, 0.12, 0.16],
      upAxis: 'y',
      defaultMaterialId: 'mat-c40-sub',
      atmosphere: {
        id: 'clear',
        skyTop: [0.09, 0.24, 0.45],
        skyHorizon: [0.55, 0.68, 0.80],
        skyGround: [0.34, 0.35, 0.36],
        sunDir: [0.42, 0.72, 0.56],
        sunColor: [1, 0.96, 0.90],
        sunIntensity: 2.35,
        ambientIntensity: 0.42,
        fog: { color: [0.64, 0.72, 0.80], near: 480, far: 2200 },
        exposure: 1.06,
        technical: false,
        renderMode: 'pbr',
      },
    },
    objects: {},
    rootIds: [],
    materials: {
      ...fullDoc.materials,
      ...REFINED_RAILWAY_MATERIALS,
    },
    cameras: {},
    lights: {},
    animations: {},
    layers: {
      'layer-rail-sub': { id: 'layer-rail-sub', name: '铁路·路基边坡与道砟', visible: true, locked: false, order: 1 },
      'layer-rail-track': { id: 'layer-rail-track', name: '铁路·钢轨轨枕与扣件', visible: true, locked: false, order: 2 },
      'layer-rail-catenary': { id: 'layer-rail-catenary', name: '铁路·25kV接触网系统', visible: true, locked: false, order: 3 },
      'layer-bridge-ref': { id: 'layer-bridge-ref', name: '上跨主桥参照（涉铁11#~12#）', visible: true, locked: false, order: 4 },
    },
    importedGeometries: {},
  }

  let seq = 0
  const nextId = (p) => `${p}-${++seq}`
  const addObject = (spec) => {
    const id = spec.id ?? nextId(spec.kind)
    const obj = {
      id,
      name: spec.name,
      kind: spec.kind,
      parentId: spec.parentId ?? null,
      children: [],
      transform: {
        position: spec.position ?? [0, 0, 0],
        rotation: spec.rotation ?? [0, 0, 0, 1],
        scale: spec.scale ?? [1, 1, 1],
      },
      visible: spec.visible ?? true,
      locked: spec.locked ?? false,
      ...(spec.component ? { component: spec.component } : {}),
      ...(spec.importedGeometryKey ? { importedGeometryKey: spec.importedGeometryKey } : {}),
      ...(spec.materialId ? { materialId: spec.materialId } : {}),
      ...(spec.cameraId ? { cameraId: spec.cameraId } : {}),
      ...(spec.lightId ? { lightId: spec.lightId } : {}),
      ...(spec.layerId ? { layerId: spec.layerId } : {}),
      tags: spec.tags ?? [],
      ...(spec.userData ? { userData: spec.userData } : {}),
    }
    doc.objects[id] = obj
    if (obj.parentId === null) doc.rootIds.push(id)
    else doc.objects[obj.parentId].children.push(id)
    return id
  }

  const addCustomMesh = (name, parentId, layerId, materialId, tags, serialized) => {
    if (!serialized) return null
    const key = `pilot:${nextId('geo')}`
    doc.importedGeometries[key] = serialized.geometry
    return addObject({
      name,
      kind: 'mesh',
      parentId,
      position: serialized.origin,
      importedGeometryKey: key,
      materialId,
      layerId,
      tags,
    })
  }

  // ---- 分组结构 ----
  const grpRoot = addObject({
    id: 'grp-pilot-root',
    name: '铁路细化试点 · 沪昆双线（144m · 含上跨主桥参照）',
    kind: 'group',
    tags: ['试点', '铁路'],
    userData: {
      sandtable: {
        groundY: 2.4,
        thinSkirt: true,
        skirtDepth: 10,
        showDepthRuler: true,
      },
    },
  })

  const grpRail = addObject({ name: '沪昆铁路（上/下行）精细轨道与接触网', kind: 'group', parentId: grpRoot, tags: ['铁路'] })
  const grpBridgeRef = addObject({ name: '上跨兴善公路主桥参照（涉铁11#~12#墩·第18跨）', kind: 'group', parentId: grpRoot, tags: ['桥梁参照'] })

  // ---- 1. 生成 144m 高精细双线电气化铁路（3 整跨 48m 接触网） ----
  const buckets = createRailwayBuckets()
  const rwInfo = appendDetailedRailway(buckets, {
    name: '沪昆铁路（上/下行）',
    cx: 0,
    cz: 0,
    dx,
    dz,
    nx,
    nz,
    railTop: 5.13,
    groundY: 2.4,
    tracks: 2,
    trackSpacing: 4.2,
    len: 144,
    mastSpan: 48.0,
    sleeperSpacing: 0.6,
    fastenerZoneHalfLen: 42,
    electrified: true,
    cutSlopeOuter: true,
  })

  const partSpecs = [
    ['slope', '沪昆铁路 · 1:1.5拱形骨架生态护坡与路堑收口', 'layer-rail-sub', 'mat-rail-slope', ['铁路', '边坡', '护坡'], true],
    ['subgrade', '沪昆铁路 · 路基基床、电缆槽盖板、排水侧沟与支柱基础', 'layer-rail-sub', 'mat-rail-subgrade', ['铁路', '路基'], false],
    ['ballast', '沪昆铁路 · 1:1.75特级花岗岩碎石道砟道床', 'layer-rail-sub', 'mat-rail-ballast', ['铁路', '道砟'], true],
    ['sleeper', '沪昆铁路 · III型预应力混凝土轨枕（0.60m间距·476根）', 'layer-rail-track', 'mat-rail-sleeper', ['铁路', '轨枕'], false],
    ['railSteel', '沪昆铁路 · 60kg/m工字断面钢轨（1.435m准轨）', 'layer-rail-track', 'mat-rail-steel', ['铁路', '钢轨'], true],
    ['clip', '沪昆铁路 · 钢轨弹条扣件与垫板', 'layer-rail-track', 'mat-rail-clip', ['铁路', '扣件'], false],
    ['catenarySteel', '沪昆铁路 · 25kV接触网H型镀锌钢柱与双腕臂支持装置', 'layer-rail-catenary', 'mat-catenary-steel', ['铁路', '接触网'], true],
    ['insulator', '沪昆铁路 · 接触网棒式陶瓷绝缘子串', 'layer-rail-catenary', 'mat-catenary-insulator', ['铁路', '接触网', '绝缘子'], true],
    ['wire', '沪昆铁路 · 接触线(5.85m) + 抛物线承力索 + 吊弦 + 回流线', 'layer-rail-catenary', 'mat-catenary-wire', ['铁路', '接触网', '导线'], false],
  ]

  console.log('\n=== 沪昆 144m 试点段分项几何自检 ===')
  const partReport = {}
  for (const [key, label, layerId, matId, tags, expectClosed] of partSpecs) {
    const ser = buckets[key].toCenteredSerialized()
    const check = verifyGeometryIntegrity(label, ser, expectClosed)
    partReport[key] = check.triangles
    console.log(`  ✓ ${label}: ${check.triangles} tris (vol6=${check.vol6})`)
    addCustomMesh(label, grpRail, layerId, matId, tags, ser)
  }

  // ---- 2. 迁入真实上跨桥梁参照（涉铁11#墩、涉铁12#墩、第18跨小箱梁） ----
  let minPierToToeClear = Infinity
  let minPierToMastClear = Infinity
  let girderSoffitApprox = Infinity
  for (const src of contextMeshes) {
    const pos = [
      round4(src.transform.position[0] + shiftX),
      round4(src.transform.position[1]),
      round4(src.transform.position[2] + shiftZ),
    ]
    let importedKey
    if (src.importedGeometryKey) {
      importedKey = `ref:${src.importedGeometryKey}`
      doc.importedGeometries[importedKey] = fullDoc.importedGeometries[src.importedGeometryKey]
      if (src.name.includes('第18跨')) {
        girderSoffitApprox = Math.min(girderSoffitApprox, pos[1])
      }
    }
    addObject({
      name: src.name,
      kind: 'mesh',
      parentId: grpBridgeRef,
      position: pos,
      rotation: src.transform.rotation,
      scale: src.transform.scale,
      component: src.component,
      importedGeometryKey: importedKey,
      materialId: src.materialId,
      layerId: 'layer-bridge-ref',
      tags: [...(src.tags ?? []), '桥梁参照'],
    })

    // 校验桥墩墩柱/承台与细化铁路最外侧护坡收口缘、接触网支柱的净距
    if (src.tags?.includes('墩柱') || src.tags?.includes('承台')) {
      const perp = Math.abs(pos[0] * nx + pos[2] * nz)
      const halfObj = src.tags?.includes('承台') ? 3.2 : 1.1
      const toeClear = perp - rwInfo.halfFullOuterW - halfObj
      if (toeClear < minPierToToeClear) minPierToToeClear = toeClear
      const mastOffset = 4.2 * 0.5 + 2.95 // 5.05m
      for (const ms of rwInfo.mastPositions) {
        for (const side of [-1, 1]) {
          const mx = dx * ms + nx * (side * mastOffset)
          const mz = dz * ms + nz * (side * mastOffset)
          const d = Math.hypot(pos[0] - mx, pos[2] - mz) - halfObj - 0.4
          if (d < minPierToMastClear) minPierToMastClear = d
        }
      }
    }
  }

  const verticalClear = girderSoffitApprox - rwInfo.mastTopElev
  console.log('\n=== 跨桥净空与防碰撞自检 ===')
  console.log(`  ✓ 路堤护坡+排水侧沟最外缘(半宽${rwInfo.halfFullOuterW.toFixed(2)}m)距最近桥墩/承台水平净距: ${minPierToToeClear.toFixed(2)} m`)
  console.log(`  ✓ 接触网H型钢柱距最近桥墩/承台水平净距: ${minPierToMastClear.toFixed(2)} m`)
  console.log(`  ✓ 接触网支柱顶(${rwInfo.mastTopElev.toFixed(2)}m)距第18跨箱梁底(${girderSoffitApprox.toFixed(2)}m)垂直净空: ${verticalClear.toFixed(2)} m`)
  if (minPierToToeClear < 0.25) throw new Error(`坡脚外缘净距不足: ${minPierToToeClear.toFixed(2)}m`)
  if (minPierToMastClear < 1.5) throw new Error(`接触网支柱与桥墩冲突: ${minPierToMastClear.toFixed(2)}m`)
  if (verticalClear < 3.0) throw new Error(`接触网与箱梁底垂直净空不足: ${verticalClear.toFixed(2)}m`)

  // ---- 3. 灯光与 5 组验收机位 ----
  const addLight = (id, name, spec) => {
    doc.lights[id] = { id, name, ...spec }
    addObject({ id: `obj-${id}`, name, kind: 'light', lightId: id, position: spec.position, tags: ['灯光'] })
  }
  addLight('light-sun', '主日光（侧逆光勾勒钢轨与接触网）', {
    kind: 'directional',
    color: [1, 0.96, 0.90],
    intensity: 2.45,
    position: [85, 110, 95],
    target: [0, 6, 0],
    castShadow: true,
  })
  addLight('light-hemi', '天空环境光', {
    kind: 'hemisphere',
    color: [0.68, 0.80, 0.96],
    groundColor: [0.34, 0.36, 0.35],
    intensity: 0.78,
    position: [0, 100, 0],
    target: [0, 0, 0],
    castShadow: false,
  })

  const wPos = (s, t, y) => [round4(dx * s + nx * t), round4(y), round4(dz * s + nz * t)]
  const addCamera = (id, name, pos, target, fov = 38) => {
    doc.cameras[id] = {
      id,
      name,
      projection: 'perspective',
      position: pos,
      target,
      fov,
      orthoHeight: 60,
      near: 0.2,
      far: 2400,
    }
    addObject({ id: `obj-${id}`, name, kind: 'camera', cameraId: id, position: pos, tags: ['机位'] })
  }

  addCamera('cam-pilot-overview', '01 试点全段鸟瞰（144m双线与跨桥净空）', wPos(-62, 46, 36), wPos(4, 0, 8.5), 38)
  addCamera('cam-pilot-track', '02 轨道近景（60kg工字轨·扣件·III型轨枕·碎石道砟）', wPos(-16, 4.6, 6.8), wPos(-6, 1.8, 5.05), 34)
  addCamera('cam-pilot-catenary', '03 接触网特写（H型柱·双腕臂·陶瓷绝缘子·抛物线承力索）', wPos(-37, 13.5, 11.8), wPos(-22, 1.0, 11.2), 36)
  addCamera('cam-pilot-slope', '04 路基边坡与沙盘衔接（1:1.5骨架护坡·电缆槽·排水沟）', wPos(-42, 18.5, 9.2), wPos(-20, 4.5, 3.8), 36)
  addCamera('cam-pilot-driver', '05 顺线路透视（双线接触网与上跨主桥纵深）', wPos(-68, 2.1, 8.6), wPos(25, 2.1, 8.8), 38)

  // ---- 4. 试点专属 4 幕工程概况剧本（方便直接测三态与节点全息） ----
  doc.objects[grpRoot].userData.overviewTour = {
    programTitle: '沪昆铁路 144m 精细试点 · 细节验收导览',
    chapters: [
      {
        id: 'pilot-overview',
        section: '（一）试点全貌',
        title: '沪昆双线跨桥 144m 精细试点总览',
        description:
          '本试点按 TB 10001 / TB 10009 真实铁路标准构建 144m 双线电气化铁路，包含 3 整跨 48m 接触网、476 根 III 型混凝土轨枕与 1:1.5 拱形骨架生态护坡，并与涉铁 11#~12# 墩及第 18 跨主桥实景校验净空。',
        cameraId: 'cam-pilot-overview',
        triModeHighlight: true,
      },
      {
        id: 'pilot-track-detail',
        section: '（二）轨道上部细节',
        title: '60kg/m 钢轨 · 弹条扣件 · III型轨枕 · 碎石道砟',
        description:
          '严格按 1.435m 准轨轨距挤出 60kg/m 工字断面钢轨，轨枕按 0.60m 真实间距布置并半嵌于 1:1.75 花岗岩碎石道砟中，核心区段逐枕配置弹条扣件垫板。',
        focusNamePatterns: ['钢轨', '轨枕', '扣件', '道砟'],
        cameraId: 'cam-pilot-track',
        triModeHighlight: true,
      },
      {
        id: 'pilot-catenary-holo',
        section: '（三）接触网节点全息特写',
        title: '25kV 接触网系统（H型柱 · 双腕臂 · 抛物线承力索）',
        description:
          '支柱以 48m 标准跨距对称立于跨桥两侧路肩（±24m、±72m），配杯形基础、平/斜腕臂、棕红陶瓷绝缘子、5.85m 导高之字接触线、真实抛物线承力索与吊弦，距上方主梁底净空 > 5.5m。',
        focusNamePatterns: ['接触网'],
        cameraId: 'cam-pilot-catenary',
        hologram: true,
        hologramLift: 16,
        accentColor: '#38e8ff',
        triModeHighlight: true,
      },
      {
        id: 'pilot-slope-blend',
        section: '（四）路基边坡与沙盘融合',
        title: '路基 4% 路拱 · 电缆槽 · 1:1.5 骨架护坡 · 排水沟',
        description:
          '双线路基设 4% 排水路拱与两侧盖板电缆槽，1:1.5 混凝土菱形骨架植草护坡与坡脚混凝土排水侧沟平顺落入 +2.40m 沙盘大地，消除悬浮割裂感。',
        focusNamePatterns: ['护坡', '路基'],
        cameraId: 'cam-pilot-slope',
      },
    ],
  }

  const stats = railwayBucketStats(buckets)
  const outPath = path.resolve('d:\\app\\bim开发\\scenes\\铁路细化试点-沪昆段.esscene')
  const json = JSON.stringify(doc)
  fs.writeFileSync(outPath, json, 'utf8')

  console.log('\n=== 试点生成完成 ===')
  console.log('输出文件:', outPath)
  console.log('文件大小:', (Buffer.byteLength(json, 'utf8') / 1024 / 1024).toFixed(2), 'MB')
  console.log('铁路细化三角面统计（144m 双线试点）:', stats)
  console.log('推算全桥 3 条铁路（5 股道 × 180m）总新增面数约:', Math.round(stats.totalTriangles * 2.7), 'tris（仅 9 个合批 draw calls）')
}

buildPilotScene()
