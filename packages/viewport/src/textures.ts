/**
 * AAA 级程序化高清 PBR 贴图库（纯 HTML5 Canvas 2D 生成，零外部图片依赖，离线与出图完全一致）。
 *
 * 为每类工程与桥梁材质同时合成完整 PBR 三通道贴图：
 * - `map`（sRGB 反照率贴图：细节肌理、骨料、模板拼缝、自然风化色变）
 * - `normalMap`（无缝 3×3 Scharr/Sobel 切线空间法线贴图：比 bumpMap 立体感强一个量级）
 * - `roughnessMap`（微表面粗糙度分布贴图：砖缝/骨料缝更糙，抛光车辙/金属拉丝/烤漆面板更润）
 * - `bumpMap`（兼容保留，与法线同源）
 */

import * as THREE from 'three'

export type ProceduralTexturePreset =
  | 'concrete'
  | 'asphalt'
  | 'steel'
  | 'ballast'
  | 'grassSlope'
  | 'subgrade'
  | 'water'
  | 'fence'
  | 'hazard'
  | 'equipmentYellow'
  | 'equipmentRed'
  | 'tracks'
  | 'glass'
  | 'office'
  | 'truckBody'
  | 'paintYellow'
  | 'paintRed'
  | 'paintOrange'
  | 'paintBlue'
  | 'paintWhite'
  | 'paintGreen'
  | 'engineGrille'
  | 'tireRubber'
  | 'wheelRim'
  | 'crawlerTrack'
  | 'chromePiston'
  | 'darkChassis'
  | 'cabGlass'
  | 'mixerSpiral'
  | 'hazardStripe'
  | 'beaconAmber'
  | 'corrugatedPanel'
  | 'wornSteel'

export interface TextureBundle {
  map: THREE.CanvasTexture
  normalMap: THREE.CanvasTexture
  roughnessMap: THREE.CanvasTexture
  bumpMap: THREE.CanvasTexture
  bumpScale: number
  normalScale: number
}

export interface MaterialAAAProfile {
  /** 是否启用世界坐标三平面采样（彻底消除长跨主梁/桥面铺装 UV 拉伸，实现全桥 1:1 真实米级精度） */
  triplanar: boolean
  /** 三平面平铺周期（米），如混凝土 4.8m、沥青 6.0m、碎石道砟 2.6m */
  worldTileMeters: number
  /** 世界空间大尺度风化/色变/雨痕增强强度（0~1） */
  weatherStrength: number
  /** 法线凹凸强度倍率 */
  normalStrength: number
  /** IBL 环境反射强度 */
  envMapIntensity: number
  /** 物理清漆层（烤漆机械、瓷绝缘子、沥青薄光、水体） */
  clearcoat: number
  clearcoatRoughness: number
  /** 织物/植被微绒光泽（生态草皮护坡） */
  sheen: number
  sheenColor?: [number, number, number]
  sheenRoughness?: number
  /** 物理镜面高光强度（0~1） */
  specularIntensity: number
  /** 折射率 IOR */
  ior: number
  /** 是否为实时波动水体材质 */
  isWater?: boolean
}

const PAINT_AAA_PROFILE: MaterialAAAProfile = {
  triplanar: true,
  worldTileMeters: 1.8,
  weatherStrength: 0.08,
  normalStrength: 0.55,
  envMapIntensity: 1.48,
  clearcoat: 0.72,
  clearcoatRoughness: 0.18,
  sheen: 0,
  specularIntensity: 0.96,
  ior: 1.54,
}

const CRAWLER_TRACK_PROFILE: MaterialAAAProfile = {
  triplanar: false,
  worldTileMeters: 1.2,
  weatherStrength: 0.16,
  normalStrength: 1.65,
  envMapIntensity: 1.15,
  clearcoat: 0.06,
  clearcoatRoughness: 0.6,
  sheen: 0,
  specularIntensity: 0.82,
  ior: 1.58,
}

const CAB_GLASS_PROFILE: MaterialAAAProfile = {
  triplanar: false,
  worldTileMeters: 1.6,
  weatherStrength: 0.02,
  normalStrength: 0.2,
  envMapIntensity: 2.1,
  clearcoat: 1.0,
  clearcoatRoughness: 0.06,
  sheen: 0,
  specularIntensity: 1.0,
  ior: 1.52,
}

const HAZARD_STRIPE_PROFILE: MaterialAAAProfile = {
  triplanar: false,
  worldTileMeters: 1.5,
  weatherStrength: 0.1,
  normalStrength: 0.7,
  envMapIntensity: 1.22,
  clearcoat: 0.48,
  clearcoatRoughness: 0.22,
  sheen: 0,
  specularIntensity: 0.92,
  ior: 1.52,
}

export const MATERIAL_AAA_PROFILES: Record<ProceduralTexturePreset, MaterialAAAProfile> = {
  concrete: {
    triplanar: true,
    worldTileMeters: 4.8,
    weatherStrength: 0.42,
    normalStrength: 1.05,
    envMapIntensity: 0.92,
    clearcoat: 0.03,
    clearcoatRoughness: 0.72,
    sheen: 0,
    specularIntensity: 0.55,
    ior: 1.5,
  },
  asphalt: {
    triplanar: true,
    worldTileMeters: 6.2,
    weatherStrength: 0.48,
    normalStrength: 1.35,
    envMapIntensity: 1.08,
    clearcoat: 0.12,
    clearcoatRoughness: 0.54,
    sheen: 0,
    specularIntensity: 0.78,
    ior: 1.54,
  },
  steel: {
    triplanar: true,
    worldTileMeters: 3.4,
    weatherStrength: 0.24,
    normalStrength: 0.85,
    envMapIntensity: 1.48,
    clearcoat: 0.24,
    clearcoatRoughness: 0.26,
    sheen: 0,
    specularIntensity: 1.0,
    ior: 1.6,
  },
  ballast: {
    triplanar: true,
    worldTileMeters: 2.6,
    weatherStrength: 0.35,
    normalStrength: 1.65,
    envMapIntensity: 0.78,
    clearcoat: 0,
    clearcoatRoughness: 0.85,
    sheen: 0,
    specularIntensity: 0.48,
    ior: 1.52,
  },
  grassSlope: {
    triplanar: true,
    worldTileMeters: 4.2,
    weatherStrength: 0.36,
    normalStrength: 1.15,
    envMapIntensity: 0.72,
    clearcoat: 0,
    clearcoatRoughness: 0.85,
    sheen: 0.42,
    sheenColor: [0.58, 0.72, 0.46],
    sheenRoughness: 0.75,
    specularIntensity: 0.32,
    ior: 1.4,
  },
  subgrade: {
    triplanar: true,
    worldTileMeters: 4.0,
    weatherStrength: 0.36,
    normalStrength: 1.15,
    envMapIntensity: 0.82,
    clearcoat: 0,
    clearcoatRoughness: 0.8,
    sheen: 0,
    specularIntensity: 0.45,
    ior: 1.5,
  },
  water: {
    triplanar: false,
    worldTileMeters: 16.0,
    weatherStrength: 0.2,
    normalStrength: 0.75,
    envMapIntensity: 1.85,
    clearcoat: 0.92,
    clearcoatRoughness: 0.07,
    sheen: 0,
    specularIntensity: 1.0,
    ior: 1.333,
    isWater: true,
  },
  fence: {
    triplanar: false,
    worldTileMeters: 3.0,
    weatherStrength: 0.16,
    normalStrength: 1.15,
    envMapIntensity: 1.15,
    clearcoat: 0.35,
    clearcoatRoughness: 0.32,
    sheen: 0,
    specularIntensity: 0.85,
    ior: 1.5,
  },
  hazard: HAZARD_STRIPE_PROFILE,
  equipmentYellow: PAINT_AAA_PROFILE,
  equipmentRed: PAINT_AAA_PROFILE,
  truckBody: PAINT_AAA_PROFILE,
  tracks: CRAWLER_TRACK_PROFILE,
  glass: CAB_GLASS_PROFILE,
  office: {
    triplanar: false,
    worldTileMeters: 3.0,
    weatherStrength: 0.12,
    normalStrength: 0.85,
    envMapIntensity: 1.1,
    clearcoat: 0.3,
    clearcoatRoughness: 0.32,
    sheen: 0,
    specularIntensity: 0.8,
    ior: 1.5,
  },
  paintYellow: PAINT_AAA_PROFILE,
  paintRed: PAINT_AAA_PROFILE,
  paintOrange: PAINT_AAA_PROFILE,
  paintBlue: PAINT_AAA_PROFILE,
  paintWhite: {
    ...PAINT_AAA_PROFILE,
    clearcoat: 0.68,
    clearcoatRoughness: 0.2,
    envMapIntensity: 1.42,
  },
  paintGreen: PAINT_AAA_PROFILE,
  engineGrille: {
    triplanar: false,
    worldTileMeters: 1.0,
    weatherStrength: 0.1,
    normalStrength: 1.55,
    envMapIntensity: 1.12,
    clearcoat: 0.08,
    clearcoatRoughness: 0.55,
    sheen: 0,
    specularIntensity: 0.78,
    ior: 1.55,
  },
  tireRubber: {
    triplanar: false,
    worldTileMeters: 1.2,
    weatherStrength: 0.14,
    normalStrength: 1.75,
    envMapIntensity: 0.68,
    clearcoat: 0,
    clearcoatRoughness: 0.85,
    sheen: 0,
    specularIntensity: 0.42,
    ior: 1.52,
  },
  wheelRim: {
    triplanar: false,
    worldTileMeters: 1.0,
    weatherStrength: 0.08,
    normalStrength: 0.95,
    envMapIntensity: 1.55,
    clearcoat: 0.42,
    clearcoatRoughness: 0.24,
    sheen: 0,
    specularIntensity: 0.98,
    ior: 1.6,
  },
  crawlerTrack: CRAWLER_TRACK_PROFILE,
  chromePiston: {
    triplanar: false,
    worldTileMeters: 1.0,
    weatherStrength: 0.02,
    normalStrength: 0.28,
    envMapIntensity: 2.15,
    clearcoat: 0.85,
    clearcoatRoughness: 0.06,
    sheen: 0,
    specularIntensity: 1.0,
    ior: 1.8,
  },
  darkChassis: {
    triplanar: true,
    worldTileMeters: 1.4,
    weatherStrength: 0.14,
    normalStrength: 0.95,
    envMapIntensity: 1.05,
    clearcoat: 0.12,
    clearcoatRoughness: 0.58,
    sheen: 0,
    specularIntensity: 0.72,
    ior: 1.55,
  },
  cabGlass: CAB_GLASS_PROFILE,
  mixerSpiral: {
    triplanar: false,
    worldTileMeters: 2.4,
    weatherStrength: 0.12,
    normalStrength: 0.85,
    envMapIntensity: 1.32,
    clearcoat: 0.58,
    clearcoatRoughness: 0.24,
    sheen: 0,
    specularIntensity: 0.92,
    ior: 1.54,
  },
  hazardStripe: HAZARD_STRIPE_PROFILE,
  beaconAmber: {
    triplanar: false,
    worldTileMeters: 0.5,
    weatherStrength: 0.02,
    normalStrength: 1.25,
    envMapIntensity: 1.75,
    clearcoat: 0.95,
    clearcoatRoughness: 0.08,
    sheen: 0,
    specularIntensity: 1.0,
    ior: 1.54,
  },
  corrugatedPanel: {
    triplanar: false,
    worldTileMeters: 2.4,
    weatherStrength: 0.12,
    normalStrength: 1.45,
    envMapIntensity: 1.18,
    clearcoat: 0.34,
    clearcoatRoughness: 0.3,
    sheen: 0,
    specularIntensity: 0.86,
    ior: 1.52,
  },
  wornSteel: {
    triplanar: true,
    worldTileMeters: 1.3,
    weatherStrength: 0.16,
    normalStrength: 1.15,
    envMapIntensity: 1.38,
    clearcoat: 0.08,
    clearcoatRoughness: 0.48,
    sheen: 0,
    specularIntensity: 0.95,
    ior: 1.62,
  },
}

/** 根据材质名称或缓存键自动匹配对应的程序化 PBR 贴图预设 */
export function resolveProceduralTexturePreset(materialName: string, cacheKey?: string): ProceduralTexturePreset | null {
  const s = `${materialName} ${cacheKey ?? ''}`.toLowerCase()

  // 1. 精确命中 18 套标准机械预设英文标识（最高优先级，零串色）
  if (/paintyellow|paint-yellow/.test(s)) return 'paintYellow'
  if (/paintred|paint-red/.test(s)) return 'paintRed'
  if (/paintorange|paint-orange/.test(s)) return 'paintOrange'
  if (/paintblue|paint-blue/.test(s)) return 'paintBlue'
  if (/paintwhite|paint-white/.test(s)) return 'paintWhite'
  if (/paintgreen|paint-green/.test(s)) return 'paintGreen'
  if (/enginegrille|engine-grille/.test(s)) return 'engineGrille'
  if (/tirerubber|tire-rubber/.test(s)) return 'tireRubber'
  if (/wheelrim|wheel-rim/.test(s)) return 'wheelRim'
  if (/crawlertrack|crawler-track/.test(s)) return 'crawlerTrack'
  if (/chromepiston|chrome-piston/.test(s)) return 'chromePiston'
  if (/darkchassis|dark-chassis/.test(s)) return 'darkChassis'
  if (/cabglass|cab-glass/.test(s)) return 'cabGlass'
  if (/mixerspiral|mixer-spiral/.test(s)) return 'mixerSpiral'
  if (/hazardstripe|hazard-stripe/.test(s)) return 'hazardStripe'
  if (/beaconamber|beacon-amber/.test(s)) return 'beaconAmber'
  if (/corrugatedpanel|corrugated-panel/.test(s)) return 'corrugatedPanel'
  if (/wornsteel|worn-steel/.test(s)) return 'wornSteel'

  // 2. 高区分度机械功能部位与专用涂装（中文与通用别名）
  if (/警示顶灯|警示灯|琥珀灯|工程顶灯|beacon/.test(s)) return 'beaconAmber'
  if (/黄黑警示|黑黄警示|警示斜纹|警示条纹|安全警示|警示|斜纹|支腿|吊钩|hazard/.test(s)) return 'hazardStripe'
  if (/围栏|围挡|护栏板|fence/.test(s)) return 'fence'
  if (/搅拌罐|螺旋漆|搅拌滚筒|罐体螺旋|mixer/.test(s)) return 'mixerSpiral'
  if (/散热百叶|百叶格栅|散热格栅|散热网|进气格栅|机舱格栅|grille/.test(s)) return 'engineGrille'
  if (/彩钢波纹|波纹彩钢|波纹板|压型钢板|集装箱|corrugated/.test(s)) return 'corrugatedPanel'
  if (/钢制轮毂|轮毂|轮辋|钢圈|\brim\b/.test(s)) return 'wheelRim'
  if (/磨损铲斗|耐磨钢|铲斗钢|挖斗钢|推土铲|斗齿|钻头钢/.test(s)) return 'wornSteel'
  if (/镀铬液压|液压杆|活塞杆|镀铬杆|镜面镀铬|piston/.test(s)) return 'chromePiston'
  if (/铸铁|深灰底盘|重型底盘|车架底盘|底盘钢|防滑踏板|chassis|cast-?iron/.test(s)) return 'darkChassis'

  // 3. 工程烤漆中文关键字（优先于履带/路基等泛化词，防止"履带吊工程烤漆红"误路由）
  if (/工程烤漆黄|烤漆黄|工程黄|挖掘机黄|吊车黄|黄漆/.test(s)) return 'paintYellow'
  if (/工程烤漆红|烤漆红|工程红|塔吊红|红漆/.test(s)) return 'paintRed'
  if (/工程烤漆橙|烤漆橙|工程橙|压路机橙|亮橙|橙漆/.test(s)) return 'paintOrange'
  if (/工程烤漆蓝|烤漆蓝|工程蓝|重卡蓝|蓝漆/.test(s)) return 'paintBlue'
  if (/工程烤漆白|烤漆白|乳白烤漆|工程白|白漆/.test(s)) return 'paintWhite'
  if (/工程烤漆绿|烤漆绿|极光绿|工程绿|绿漆/.test(s)) return 'paintGreen'

  // 4. 履带与轮胎（独立拆分为锻钢履带链板 vs 越野橡胶轮胎）
  if (/履带|链板|履刺|crawler|track/.test(s)) return 'crawlerTrack'
  if (/轮胎|橡胶胎|越野胎|胎面|胎纹|橡胶|tire|tyre|rubber/.test(s)) return 'tireRubber'

  // 5. 水体与车窗玻璃（保留 mat-glass / 驾驶室反光玻璃 -> glass 兼容既有渲染测试，实际渲染同等升级隔热玻璃）
  if (/水体|航道|河道|水面|湖泊|mat-water|water|river/.test(s) && !/水下混凝土|水泥/.test(s)) return 'water'
  if (/隔热玻璃|隔热车窗|车窗玻璃|驾驶室玻璃|安全玻璃|挡风玻璃/.test(s)) return 'cabGlass'
  if (/玻璃|车窗|驾驶室窗|glass/.test(s)) return 'glass'

  // 6. 旧版机械与板房名称完全兼容路由到升级烤漆/板房贴图
  if (/挖掘机|汽车吊|吊臂|excavator|crane-yellow/.test(s)) return 'paintYellow'
  if (/随车吊|龙门吊|架桥机|boom-red|crane-red/.test(s)) return 'paintRed'
  if (/车厢|车身|卡车|truck-body/.test(s)) return 'paintWhite'
  if (/板房|办公|office/.test(s)) return 'office'
  if (/彩钢/.test(s)) return 'corrugatedPanel'

  // 7. 常规桥隧与土建工程材质
  if (/道砟|碎石|道床|ballast/.test(s)) return 'ballast'
  if (/护坡|边坡|草皮|路堑|slope|grass/.test(s)) return 'grassSlope'
  if (/路基|基床|路肩|电缆槽|subgrade/.test(s)) return 'subgrade'
  if (/沥青|便道|路面|铺装|asphalt|road/.test(s)) return 'asphalt'
  if (/钢|金属|液压|镀铬|接触网|steel|chrome|metal|catenary/.test(s)) return 'steel'
  if (/混凝土|水泥|承台|墩|箱梁|桩|轨枕|concrete|sleeper/.test(s)) return 'concrete'
  return null
}

function makeCanvas(size = 512): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  return { canvas, ctx }
}

/** 确定性伪随机噪声，保证贴图每次渲染与导出完全一致 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function paintGrain(
  ctx: CanvasRenderingContext2D,
  size: number,
  seed: number,
  count: number,
  alphaMax: number,
  dotSize = 2
): void {
  const rnd = mulberry32(seed)
  for (let i = 0; i < count; i++) {
    const x = rnd() * size
    const y = rnd() * size
    const dark = rnd() > 0.5
    const a = rnd() * alphaMax
    ctx.fillStyle = dark ? `rgba(0,0,0,${a.toFixed(3)})` : `rgba(255,255,255,${(a * 0.85).toFixed(3)})`
    ctx.fillRect(x, y, dotSize, dotSize)
  }
}

/**
 * 将无缝平铺高度图转换为高精切线空间法线贴图（3×3 Scharr 滤波，无缝环绕采样，边缘零接缝）。
 * 纯像素算法也可在单测中直接校验。
 */
export function buildSeamlessNormalData(
  heightRgba: Uint8ClampedArray,
  size: number,
  strength: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4)
  const isPow2 = (size & (size - 1)) === 0
  const mask = size - 1
  const inv255 = 1 / 255
  const scale = strength * inv255 / 16

  for (let y = 0; y < size; y++) {
    const ym = isPow2 ? (y - 1) & mask : (y - 1 + size) % size
    const yp = isPow2 ? (y + 1) & mask : (y + 1) % size
    const rowM = ym * size
    const row0 = y * size
    const rowP = yp * size

    for (let x = 0; x < size; x++) {
      const xm = isPow2 ? (x - 1) & mask : (x - 1 + size) % size
      const xp = isPow2 ? (x + 1) & mask : (x + 1) % size

      const tl = heightRgba[(rowM + xm) << 2]!
      const tc = heightRgba[(rowM + x) << 2]!
      const tr = heightRgba[(rowM + xp) << 2]!
      const ml = heightRgba[(row0 + xm) << 2]!
      const mr = heightRgba[(row0 + xp) << 2]!
      const bl = heightRgba[(rowP + xm) << 2]!
      const bc = heightRgba[(rowP + x) << 2]!
      const br = heightRgba[(rowP + xp) << 2]!

      // 3×3 Scharr 算子：无闭包/无取模热循环，V8 提速 ~5×，边缘无缝环绕
      const dX = (3 * tr + 10 * mr + 3 * br - (3 * tl + 10 * ml + 3 * bl)) * scale
      const dY = (3 * bl + 10 * bc + 3 * br - (3 * tl + 10 * tc + 3 * tr)) * scale

      let nx = -dX
      let ny = dY
      let nz = 1.0
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + 1.0)
      nx *= invLen
      ny *= invLen
      nz *= invLen

      const idx = (row0 + x) << 2
      out[idx] = (nx * 127.5 + 127.5 + 0.5) | 0
      out[idx + 1] = (ny * 127.5 + 127.5 + 0.5) | 0
      out[idx + 2] = (nz * 127.5 + 127.5 + 0.5) | 0
      out[idx + 3] = 255
    }
  }
  return out
}

function drawPreset(
  preset: ProceduralTexturePreset,
  albedo: CanvasRenderingContext2D,
  bump: CanvasRenderingContext2D,
  rough: CanvasRenderingContext2D,
  S: number
): { bumpScale: number; normalStrength: number } {
  bump.fillStyle = '#808080'
  bump.fillRect(0, 0, S, S)
  // roughnessMap 与材质 roughness 标量相乘：默认 0.88~1.0 范围（中性偏润），细节凹缝更糙
  rough.fillStyle = '#dcdcdc'
  rough.fillRect(0, 0, S, S)

  if (preset === 'concrete') {
    albedo.fillStyle = '#d7d9db'
    albedo.fillRect(0, 0, S, S)
    // 大尺度柔和浇筑云斑（消除平板塑料感）
    const rndPatch = mulberry32(100)
    for (let i = 0; i < 48; i++) {
      const x = rndPatch() * S
      const y = rndPatch() * S
      const rad = S * (0.08 + rndPatch() * 0.16)
      const dark = rndPatch() > 0.48
      const g = albedo.createRadialGradient(x, y, 2, x, y, rad)
      g.addColorStop(0, dark ? 'rgba(65,70,76,0.085)' : 'rgba(255,255,252,0.075)')
      g.addColorStop(1, 'rgba(0,0,0,0)')
      albedo.fillStyle = g
      albedo.fillRect(x - rad, y - rad, rad * 2, rad * 2)

      const rg = rough.createRadialGradient(x, y, 2, x, y, rad)
      rg.addColorStop(0, dark ? 'rgba(255,255,255,0.22)' : 'rgba(140,140,140,0.22)')
      rg.addColorStop(1, 'rgba(0,0,0,0)')
      rough.fillStyle = rg
      rough.fillRect(x - rad, y - rad, rad * 2, rad * 2)
    }
    paintGrain(albedo, S, 101, S >= 1024 ? 12000 : 5200, 0.085, 2)
    paintGrain(bump, S, 102, S >= 1024 ? 12000 : 5200, 0.16, 2)
    paintGrain(rough, S, 103, S >= 1024 ? 8000 : 3600, 0.18, 2)

    // 清水混凝土大模板倒角拼缝 + 微雨痕 + 对拉螺栓锥孔
    albedo.strokeStyle = 'rgba(38,44,52,0.20)'
    albedo.lineWidth = Math.max(2, S / 256)
    bump.strokeStyle = '#383838'
    bump.lineWidth = Math.max(3, S / 170)
    rough.strokeStyle = '#ffffff'
    rough.lineWidth = Math.max(4, S / 140)
    for (const step of [S * 0.5, S]) {
      albedo.beginPath()
      albedo.moveTo(0, step - 1)
      albedo.lineTo(S, step - 1)
      albedo.moveTo(step - 1, 0)
      albedo.lineTo(step - 1, S)
      albedo.stroke()

      bump.beginPath()
      bump.moveTo(0, step - 1)
      bump.lineTo(S, step - 1)
      bump.moveTo(step - 1, 0)
      bump.lineTo(step - 1, S)
      bump.stroke()

      rough.beginPath()
      rough.moveTo(0, step - 1)
      rough.lineTo(S, step - 1)
      rough.moveTo(step - 1, 0)
      rough.lineTo(step - 1, S)
      rough.stroke()
    }
    const rDot = Math.max(4, S * 0.0085)
    for (const y of [S * 0.15, S * 0.35, S * 0.65, S * 0.85]) {
      for (const x of [S * 0.25, S * 0.75]) {
        albedo.fillStyle = 'rgba(40,46,54,0.32)'
        albedo.beginPath()
        albedo.arc(x, y, rDot, 0, Math.PI * 2)
        albedo.fill()
        // 对拉孔下方极淡竖向雨痕
        const streak = albedo.createLinearGradient(x, y, x, y + rDot * 7)
        streak.addColorStop(0, 'rgba(42,46,50,0.12)')
        streak.addColorStop(1, 'rgba(42,46,50,0)')
        albedo.fillStyle = streak
        albedo.fillRect(x - rDot * 0.7, y, rDot * 1.4, rDot * 7)

        bump.fillStyle = '#2a2a2a'
        bump.beginPath()
        bump.arc(x, y, rDot * 1.15, 0, Math.PI * 2)
        bump.fill()
      }
    }
    return { bumpScale: 0.07, normalStrength: 3.2 }
  }

  if (preset === 'asphalt') {
    albedo.fillStyle = '#8b9097'
    albedo.fillRect(0, 0, S, S)
    rough.fillStyle = '#ececec'
    rough.fillRect(0, 0, S, S)
    // 密集玄武岩沥青骨料颗粒 + 凹凸
    paintGrain(albedo, S, 203, S >= 1024 ? 22000 : 9500, 0.25, 2)
    paintGrain(bump, S, 204, S >= 1024 ? 22000 : 9500, 0.38, 2)
    paintGrain(rough, S, 205, S >= 1024 ? 12000 : 5500, 0.22, 2)
    // 细小高反光石英矿料点（AAA 公路路面阳光斜射微闪烁质感）
    const rndSpk = mulberry32(209)
    for (let i = 0; i < 1800; i++) {
      const x = rndSpk() * S
      const y = rndSpk() * S
      rough.fillStyle = 'rgba(72,72,72,0.55)'
      rough.fillRect(x, y, 2, 2)
      albedo.fillStyle = 'rgba(235,240,248,0.16)'
      albedo.fillRect(x, y, 1.5, 1.5)
    }
    // 轮迹带：更光滑低粗糙度，斜逆光下显现逼真车辙反光带
    albedo.fillStyle = 'rgba(22,26,32,0.08)'
    albedo.fillRect(0, S * 0.20, S, S * 0.16)
    albedo.fillRect(0, S * 0.62, S, S * 0.16)
    rough.fillStyle = 'rgba(135,135,135,0.45)'
    rough.fillRect(0, S * 0.20, S, S * 0.16)
    rough.fillRect(0, S * 0.62, S, S * 0.16)
    return { bumpScale: 0.12, normalStrength: 4.2 }
  }

  if (preset === 'steel') {
    albedo.fillStyle = '#dae1ea'
    albedo.fillRect(0, 0, S, S)
    rough.fillStyle = '#c8c8c8'
    rough.fillRect(0, 0, S, S)
    // 细腻金属拉丝与各向异性微粗糙度变化
    const rnd = mulberry32(305)
    for (let y = 0; y < S; y += 2) {
      const a = 0.025 + rnd() * 0.06
      albedo.fillStyle = rnd() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(18,28,42,${a})`
      albedo.fillRect(0, y, S, 1.5)
      bump.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.10)'
      bump.fillRect(0, y, S, 1.5)
      rough.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.14)' : 'rgba(70,70,70,0.14)'
      rough.fillRect(0, y, S, 2)
    }
    // 钢板拼接焊缝与高强螺栓群
    albedo.strokeStyle = 'rgba(22,32,46,0.26)'
    albedo.lineWidth = Math.max(2, S / 256)
    albedo.strokeRect(4, 4, S - 8, S - 8)
    bump.strokeStyle = '#3c3c3c'
    bump.lineWidth = Math.max(3, S / 170)
    bump.strokeRect(4, 4, S - 8, S - 8)
    rough.strokeStyle = '#f0f0f0'
    rough.lineWidth = Math.max(4, S / 140)
    rough.strokeRect(4, 4, S - 8, S - 8)

    const boltStep = Math.max(48, S / 8)
    const boltR = Math.max(3.5, S * 0.0068)
    for (let i = boltStep * 0.5; i < S; i += boltStep) {
      albedo.fillStyle = 'rgba(28,38,52,0.36)'
      albedo.beginPath()
      albedo.arc(i, boltR * 4.5, boltR, 0, Math.PI * 2)
      albedo.arc(i, S - boltR * 4.5, boltR, 0, Math.PI * 2)
      albedo.fill()

      bump.fillStyle = '#dedede'
      bump.beginPath()
      bump.arc(i, boltR * 4.5, boltR * 1.15, 0, Math.PI * 2)
      bump.arc(i, S - boltR * 4.5, boltR * 1.15, 0, Math.PI * 2)
      bump.fill()
    }
    return { bumpScale: 0.055, normalStrength: 2.6 }
  }

  if (preset === 'water') {
    // 周期性无缝河道涟漪高度场（用于双层反向流动法线水体）
    albedo.fillStyle = '#e8f4f8'
    albedo.fillRect(0, 0, S, S)
    rough.fillStyle = '#404040'
    rough.fillRect(0, 0, S, S)

    const img = bump.createImageData(S, S)
    const d = img.data
    const TAU = Math.PI * 2
    // 多组严格整数波数的正弦叠加，保证 100% 无缝平铺且波纹自然有机
    const waves = [
      { kx: 2, ky: 1, ph: 0.3, amp: 0.28 },
      { kx: -3, ky: 2, ph: 1.7, amp: 0.22 },
      { kx: 4, ky: -3, ph: 2.9, amp: 0.16 },
      { kx: 6, ky: 5, ph: 0.8, amp: 0.12 },
      { kx: -7, ky: 4, ph: 4.1, amp: 0.10 },
      { kx: 11, ky: -8, ph: 2.2, amp: 0.07 },
      { kx: -13, ky: -9, ph: 5.0, amp: 0.05 },
    ]
    for (let y = 0; y < S; y++) {
      const v = y / S
      for (let x = 0; x < S; x++) {
        const u = x / S
        let h = 0
        for (const w of waves) {
          h += Math.sin(TAU * (u * w.kx + v * w.ky) + w.ph) * w.amp
        }
        const g = Math.max(0, Math.min(255, Math.round((h * 0.45 + 0.5) * 255)))
        const idx = (y * S + x) * 4
        d[idx] = g
        d[idx + 1] = g
        d[idx + 2] = g
        d[idx + 3] = 255
      }
    }
    bump.putImageData(img, 0, 0)
    return { bumpScale: 0.08, normalStrength: 3.4 }
  }

  if (preset === 'ballast') {
    albedo.fillStyle = '#c8c4be'
    albedo.fillRect(0, 0, S, S)
    bump.fillStyle = '#444444'
    bump.fillRect(0, 0, S, S)
    rough.fillStyle = '#f2f2f2'
    rough.fillRect(0, 0, S, S)
    const rnd = mulberry32(811)
    const tones = ['#e6e2dd', '#d4d0c8', '#bcb8b1', '#a6a19a', '#dcd8d1', '#928d87']
    const stoneCount = S >= 1024 ? 5400 : 2800
    const scaleFactor = S / 512
    for (let i = 0; i < stoneCount; i++) {
      const cx = rnd() * S
      const cy = rnd() * S
      const rx = (2.8 + rnd() * 6.2) * scaleFactor
      const ry = (2.2 + rnd() * 5.0) * scaleFactor
      const ang = rnd() * Math.PI
      const tone = tones[Math.floor(rnd() * tones.length)]!
      const shade = Math.round(140 + rnd() * 110)
      const rShade = Math.round(185 + rnd() * 65)

      const margin = 16 * scaleFactor
      const oxList = cx < margin ? [0, S] : cx > S - margin ? [0, -S] : [0]
      const oyList = cy < margin ? [0, S] : cy > S - margin ? [0, -S] : [0]
      for (const ox of oxList) {
        for (const oy of oyList) {
          const px = cx + ox
          const py = cy + oy
          albedo.save()
          albedo.translate(px, py)
          albedo.rotate(ang)
          albedo.fillStyle = tone
          albedo.beginPath()
          albedo.moveTo(-rx, -ry * 0.3)
          albedo.lineTo(-rx * 0.25, -ry)
          albedo.lineTo(rx * 0.85, -ry * 0.45)
          albedo.lineTo(rx, ry * 0.45)
          albedo.lineTo(rx * 0.15, ry)
          albedo.lineTo(-rx * 0.78, ry * 0.55)
          albedo.closePath()
          albedo.fill()
          albedo.strokeStyle = 'rgba(24,22,20,0.34)'
          albedo.lineWidth = 0.9 * scaleFactor
          albedo.stroke()
          albedo.restore()

          bump.save()
          bump.translate(px, py)
          bump.rotate(ang)
          bump.fillStyle = `rgb(${shade},${shade},${shade})`
          bump.beginPath()
          bump.ellipse(0, 0, rx * 0.86, ry * 0.86, 0, 0, Math.PI * 2)
          bump.fill()
          bump.restore()

          rough.save()
          rough.translate(px, py)
          rough.rotate(ang)
          rough.fillStyle = `rgb(${rShade},${rShade},${rShade})`
          rough.beginPath()
          rough.ellipse(0, 0, rx * 0.8, ry * 0.8, 0, 0, Math.PI * 2)
          rough.fill()
          rough.restore()
        }
      }
    }
    paintGrain(albedo, S, 812, 7000, 0.1, 2)
    return { bumpScale: 0.18, normalStrength: 5.5 }
  }

  if (preset === 'grassSlope') {
    albedo.fillStyle = '#6f8466'
    albedo.fillRect(0, 0, S, S)
    rough.fillStyle = '#f0f0f0'
    rough.fillRect(0, 0, S, S)
    const rnd = mulberry32(913)
    const grassN = S >= 1024 ? 14000 : 6500
    for (let i = 0; i < grassN; i++) {
      const x = rnd() * S
      const y = rnd() * S
      const w = 1.5 + rnd() * 3.8
      const h = 1.5 + rnd() * 3.8
      albedo.fillStyle =
        rnd() > 0.5
          ? `rgba(154,174,132,${(0.10 + rnd() * 0.18).toFixed(3)})`
          : `rgba(68,86,60,${(0.10 + rnd() * 0.20).toFixed(3)})`
      albedo.fillRect(x, y, w, h)
    }
    paintGrain(bump, S, 914, 9000, 0.22, 2)

    // 预制混凝土菱形骨架护坡
    const cell = S / 4
    const lw = Math.max(10, S / 50)
    albedo.strokeStyle = '#c6c8c1'
    albedo.lineWidth = lw
    bump.strokeStyle = '#e0e0e0'
    bump.lineWidth = lw + 1
    rough.strokeStyle = '#d0d0d0'
    rough.lineWidth = lw
    for (let k = -4; k <= 8; k++) {
      const x0 = k * cell
      albedo.beginPath()
      albedo.moveTo(x0, 0)
      albedo.lineTo(x0 + S, S)
      albedo.moveTo(x0 + S, 0)
      albedo.lineTo(x0, S)
      albedo.stroke()

      bump.beginPath()
      bump.moveTo(x0, 0)
      bump.lineTo(x0 + S, S)
      bump.moveTo(x0 + S, 0)
      bump.lineTo(x0, S)
      bump.stroke()

      rough.beginPath()
      rough.moveTo(x0, 0)
      rough.lineTo(x0 + S, S)
      rough.moveTo(x0 + S, 0)
      rough.lineTo(x0, S)
      rough.stroke()
    }
    albedo.strokeStyle = 'rgba(38,48,36,0.28)'
    albedo.lineWidth = Math.max(2, S / 256)
    for (let k = -4; k <= 8; k++) {
      const x0 = k * cell + lw * 0.52
      albedo.beginPath()
      albedo.moveTo(x0, 0)
      albedo.lineTo(x0 + S, S)
      albedo.stroke()
    }
    return { bumpScale: 0.12, normalStrength: 4.0 }
  }

  if (preset === 'subgrade') {
    albedo.fillStyle = '#cfccc6'
    albedo.fillRect(0, 0, S, S)
    rough.fillStyle = '#ececec'
    rough.fillRect(0, 0, S, S)
    paintGrain(albedo, S, 951, 9000, 0.15, 2)
    paintGrain(bump, S, 952, 9000, 0.25, 2)
    albedo.strokeStyle = 'rgba(55,58,62,0.18)'
    albedo.lineWidth = 2
    for (let y = S / 8; y < S; y += S / 8) {
      albedo.beginPath()
      albedo.moveTo(0, y)
      albedo.lineTo(S, y)
      albedo.stroke()
      bump.strokeStyle = '#4c4c4c'
      bump.beginPath()
      bump.moveTo(0, y)
      bump.lineTo(S, y)
      bump.stroke()
    }
    return { bumpScale: 0.085, normalStrength: 3.4 }
  }

  if (preset === 'fence') {
    albedo.fillStyle = '#eef2f6'
    albedo.fillRect(0, 0, S, S)
    rough.fillStyle = '#b4b4b4'
    rough.fillRect(0, 0, S, S)
    const ribW = 24
    for (let x = 0; x < S; x += ribW) {
      const grad = albedo.createLinearGradient(x, 0, x + ribW, 0)
      grad.addColorStop(0, 'rgba(255,255,255,0.22)')
      grad.addColorStop(0.45, 'rgba(180,194,210,0.08)')
      grad.addColorStop(0.55, 'rgba(30,48,68,0.16)')
      grad.addColorStop(1, 'rgba(255,255,255,0.12)')
      albedo.fillStyle = grad
      albedo.fillRect(x, 0, ribW, S)

      const bGrad = bump.createLinearGradient(x, 0, x + ribW, 0)
      bGrad.addColorStop(0, '#cecece')
      bGrad.addColorStop(0.5, '#525252')
      bGrad.addColorStop(1, '#cecece')
      bump.fillStyle = bGrad
      bump.fillRect(x, 0, ribW, S)
    }
    albedo.fillStyle = '#1d5fa7'
    albedo.fillRect(0, 0, S, S * 0.14)
    albedo.fillStyle = '#e8f3ff'
    albedo.fillRect(0, S * 0.14, S, 6)
    albedo.fillStyle = 'rgba(29, 95, 167, 0.85)'
    albedo.fillRect(0, S * 0.48, S, S * 0.07)
    const kickY = S * 0.84
    albedo.save()
    albedo.beginPath()
    albedo.rect(0, kickY, S, S - kickY)
    albedo.clip()
    albedo.fillStyle = '#f5b800'
    albedo.fillRect(0, kickY, S, S - kickY)
    albedo.fillStyle = '#1b1f24'
    for (let x = -S; x < S * 2; x += 44) {
      albedo.beginPath()
      albedo.moveTo(x, S)
      albedo.lineTo(x + 22, S)
      albedo.lineTo(x + 22 + (S - kickY), kickY)
      albedo.lineTo(x + (S - kickY), kickY)
      albedo.closePath()
      albedo.fill()
    }
    albedo.restore()
    paintGrain(albedo, S, 407, 1800, 0.05, 2)
    return { bumpScale: 0.09, normalStrength: 3.4 }
  }

  if (preset === 'hazard' || preset === 'hazardStripe') {
    // 高反光黄黑 45° 斜纹安全警示贴图（锐利无糊边 + 反光微珠菱形格质感）
    albedo.fillStyle = '#f4ba10'
    albedo.fillRect(0, 0, S, S)
    rough.fillStyle = '#9c9c9c'
    rough.fillRect(0, 0, S, S)

    // 黄色区域：高反光菱形微珠膜细纹（8px 周期，无缝平铺）
    const cell = 8
    albedo.strokeStyle = 'rgba(255, 245, 195, 0.16)'
    albedo.lineWidth = 0.8
    bump.strokeStyle = 'rgba(218, 218, 218, 0.32)'
    bump.lineWidth = 0.8
    for (let x = -S; x < S * 2; x += cell) {
      albedo.beginPath()
      albedo.moveTo(x, 0)
      albedo.lineTo(x + S, S)
      albedo.moveTo(x + S, 0)
      albedo.lineTo(x, S)
      albedo.stroke()

      bump.beginPath()
      bump.moveTo(x, 0)
      bump.lineTo(x + S, S)
      bump.moveTo(x + S, 0)
      bump.lineTo(x, S)
      bump.stroke()
    }

    // 锐利 45° 黑色警示斜带（stripe = 64，与 512 严格整除，100% 无缝）
    const stripe = S / 8
    albedo.fillStyle = '#15181d'
    rough.fillStyle = '#dcdcdc'
    bump.fillStyle = '#6e6e6e'
    for (let x = -S; x < S * 2; x += stripe * 2) {
      for (const ctx of [albedo, rough, bump]) {
        ctx.beginPath()
        ctx.moveTo(x, S)
        ctx.lineTo(x + stripe, S)
        ctx.lineTo(x + stripe + S, 0)
        ctx.lineTo(x + S, 0)
        ctx.closePath()
        ctx.fill()
      }
    }

    // 极轻度使用微尘与划痕，保持警示条高对比锐利度
    paintGrain(albedo, S, 509, 1400, 0.035, 1.5)
    paintGrain(bump, S, 510, 1200, 0.06, 1.5)
    return { bumpScale: 0.04, normalStrength: 2.0 }
  }

  if (
    preset === 'paintYellow' ||
    preset === 'paintRed' ||
    preset === 'paintOrange' ||
    preset === 'paintBlue' ||
    preset === 'paintWhite' ||
    preset === 'paintGreen' ||
    preset === 'equipmentYellow' ||
    preset === 'equipmentRed' ||
    preset === 'truckBody'
  ) {
    // 6 套纯工程汽车级金属烤漆（微金属颗粒/桔皮 + 含蓄钣金分缝 + 微弱边角磨损，彻底去除旧版黑裙与假百叶）
    const palette: Record<string, { base: string; flake: string; shadow: string; seed: number }> = {
      paintYellow: { base: '#eab318', flake: 'rgba(255,244,185,0.16)', shadow: 'rgba(92,58,4,0.13)', seed: 611 },
      equipmentYellow: { base: '#eab318', flake: 'rgba(255,244,185,0.16)', shadow: 'rgba(92,58,4,0.13)', seed: 611 },
      paintRed: { base: '#c82420', flake: 'rgba(255,195,180,0.14)', shadow: 'rgba(64,8,8,0.16)', seed: 617 },
      equipmentRed: { base: '#c82420', flake: 'rgba(255,195,180,0.14)', shadow: 'rgba(64,8,8,0.16)', seed: 617 },
      paintOrange: { base: '#e86012', flake: 'rgba(255,220,165,0.15)', shadow: 'rgba(84,28,4,0.15)', seed: 623 },
      paintBlue: { base: '#1f64b5', flake: 'rgba(182,224,255,0.15)', shadow: 'rgba(10,28,58,0.16)', seed: 629 },
      paintWhite: { base: '#e8ecef', flake: 'rgba(255,255,255,0.18)', shadow: 'rgba(42,50,62,0.10)', seed: 635 },
      truckBody: { base: '#e8ecef', flake: 'rgba(255,255,255,0.18)', shadow: 'rgba(42,50,62,0.10)', seed: 635 },
      paintGreen: { base: '#7ec222', flake: 'rgba(228,255,175,0.16)', shadow: 'rgba(32,58,8,0.14)', seed: 641 },
    }
    const cfg = palette[preset]!
    albedo.fillStyle = cfg.base
    albedo.fillRect(0, 0, S, S)
    // 汽车烤漆低粗糙度微变化基底
    rough.fillStyle = '#cfcfcf'
    rough.fillRect(0, 0, S, S)

    // 极柔和无缝漆面喷涂色韵与微弱灰尘过渡（环绕绘制确保三平面无缝）
    const rndCloud = mulberry32(cfg.seed)
    for (let i = 0; i < 24; i++) {
      const cx = rndCloud() * S
      const cy = rndCloud() * S
      const rad = S * (0.11 + rndCloud() * 0.16)
      const light = rndCloud() > 0.5
      for (const ox of [-S, 0, S]) {
        for (const oy of [-S, 0, S]) {
          if (cx + ox + rad < 0 || cx + ox - rad > S || cy + oy + rad < 0 || cy + oy - rad > S) continue
          const g = albedo.createRadialGradient(cx + ox, cy + oy, 2, cx + ox, cy + oy, rad)
          g.addColorStop(0, light ? 'rgba(255,255,255,0.032)' : 'rgba(22,26,32,0.036)')
          g.addColorStop(1, 'rgba(0,0,0,0)')
          albedo.fillStyle = g
          albedo.fillRect(cx + ox - rad, cy + oy - rad, rad * 2, rad * 2)

          const rg = rough.createRadialGradient(cx + ox, cy + oy, 2, cx + ox, cy + oy, rad)
          rg.addColorStop(0, light ? 'rgba(170,170,170,0.18)' : 'rgba(235,235,235,0.18)')
          rg.addColorStop(1, 'rgba(0,0,0,0)')
          rough.fillStyle = rg
          rough.fillRect(cx + ox - rad, cy + oy - rad, rad * 2, rad * 2)
        }
      }
    }

    // 金属烤漆微闪粉（metallic flake）+ 细腻汽车漆桔皮（orange-peel）微凹凸
    const rndFlake = mulberry32(cfg.seed + 3)
    for (let i = 0; i < 4200; i++) {
      const x = rndFlake() * S
      const y = rndFlake() * S
      albedo.fillStyle = rndFlake() > 0.32 ? cfg.flake : cfg.shadow
      albedo.fillRect(x, y, 1.4, 1.4)
    }
    paintGrain(bump, S, cfg.seed + 5, 5600, 0.055, 2)
    paintGrain(rough, S, cfg.seed + 7, 3200, 0.075, 2)

    // 极其含蓄的钣金分缝（仅 1 条十字细缝 + 微弱倒角高光，无黑边无粗框）
    const seamPos = S * 0.5
    albedo.strokeStyle = 'rgba(16, 20, 26, 0.16)'
    albedo.lineWidth = 1.5
    albedo.beginPath()
    albedo.moveTo(0, seamPos)
    albedo.lineTo(S, seamPos)
    albedo.moveTo(seamPos, 0)
    albedo.lineTo(seamPos, S)
    albedo.stroke()

    albedo.strokeStyle = 'rgba(255, 255, 255, 0.11)'
    albedo.lineWidth = 1
    albedo.beginPath()
    albedo.moveTo(0, seamPos + 1.5)
    albedo.lineTo(S, seamPos + 1.5)
    albedo.moveTo(seamPos + 1.5, 0)
    albedo.lineTo(seamPos + 1.5, S)
    albedo.stroke()

    bump.strokeStyle = '#565656'
    bump.lineWidth = 2.2
    bump.beginPath()
    bump.moveTo(0, seamPos)
    bump.lineTo(S, seamPos)
    bump.moveTo(seamPos, 0)
    bump.lineTo(seamPos, S)
    bump.stroke()

    rough.strokeStyle = '#f2f2f2'
    rough.lineWidth = 3
    rough.beginPath()
    rough.moveTo(0, seamPos)
    rough.lineTo(S, seamPos)
    rough.moveTo(seamPos, 0)
    rough.lineTo(seamPos, S)
    rough.stroke()

    // 沿分缝稀疏分布的沉头小铆钉点与微弱边角划丝
    for (const p of [S * 0.125, S * 0.375, S * 0.625, S * 0.875]) {
      for (const [rx, ry] of [
        [p, seamPos - 10],
        [p, seamPos + 10],
        [seamPos - 10, p],
        [seamPos + 10, p],
      ]) {
        albedo.fillStyle = 'rgba(18, 22, 28, 0.18)'
        albedo.beginPath()
        albedo.arc(rx, ry, 2.2, 0, Math.PI * 2)
        albedo.fill()
        bump.fillStyle = '#9a9a9a'
        bump.beginPath()
        bump.arc(rx, ry, 2.2, 0, Math.PI * 2)
        bump.fill()
      }
    }
    const rndScuff = mulberry32(cfg.seed + 11)
    for (let i = 0; i < 36; i++) {
      const x = rndScuff() * S
      const y = rndScuff() * S
      const len = 8 + rndScuff() * 24
      const ang = (rndScuff() - 0.5) * 0.9
      albedo.strokeStyle = 'rgba(255,255,255,0.065)'
      albedo.lineWidth = 1
      albedo.beginPath()
      albedo.moveTo(x, y)
      albedo.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len)
      albedo.stroke()
    }
    return { bumpScale: 0.03, normalStrength: 1.6 }
  }

  if (preset === 'engineGrille') {
    // 发动机舱高对比深灰金属百叶格栅 + 冲孔散热网孔，高法线深度
    albedo.fillStyle = '#14171c'
    albedo.fillRect(0, 0, S, S)
    bump.fillStyle = '#1e1e1e'
    bump.fillRect(0, 0, S, S)
    rough.fillStyle = '#e8e8e8'
    rough.fillRect(0, 0, S, S)

    // 底层错位冲孔散热金属网（8px 周期，无缝平铺）
    const holeStep = 8
    for (let row = 0; row < S / holeStep; row++) {
      const y = row * holeStep
      const xOff = (row % 2) * (holeStep * 0.5)
      for (let x = -holeStep; x < S + holeStep; x += holeStep) {
        albedo.fillStyle = '#262b33'
        albedo.fillRect(x + xOff, y, holeStep - 1, holeStep - 1)
        albedo.fillStyle = '#090b0e'
        albedo.beginPath()
        albedo.arc(x + xOff + holeStep * 0.5, y + holeStep * 0.5, 2.3, 0, Math.PI * 2)
        albedo.fill()

        bump.fillStyle = '#484848'
        bump.fillRect(x + xOff, y, holeStep - 1, holeStep - 1)
        bump.fillStyle = '#0d0d0d'
        bump.beginPath()
        bump.arc(x + xOff + holeStep * 0.5, y + holeStep * 0.5, 2.4, 0, Math.PI * 2)
        bump.fill()
      }
    }

    // 16 道冲压倾斜金属散热百叶条（32px 周期，无缝平铺）
    const pitch = S / 16
    for (let y = 0; y < S; y += pitch) {
      // 百叶底部进气暗缝
      albedo.fillStyle = '#080a0d'
      albedo.fillRect(0, y, S, 10)
      bump.fillStyle = '#101010'
      bump.fillRect(0, y, S, 10)
      rough.fillStyle = '#ffffff'
      rough.fillRect(0, y, S, 10)

      // 冲压斜叶金属受光面
      const lg = albedo.createLinearGradient(0, y + 10, 0, y + pitch)
      lg.addColorStop(0, '#505864')
      lg.addColorStop(0.28, '#363c46')
      lg.addColorStop(1, '#20252c')
      albedo.fillStyle = lg
      albedo.fillRect(0, y + 10, S, pitch - 10)

      const bg = bump.createLinearGradient(0, y + 10, 0, y + pitch)
      bg.addColorStop(0, '#f4f4f4')
      bg.addColorStop(0.35, '#c2c2c2')
      bg.addColorStop(1, '#686868')
      bump.fillStyle = bg
      bump.fillRect(0, y + 10, S, pitch - 10)

      rough.fillStyle = '#a6a6a6'
      rough.fillRect(0, y + 10, S, 6)
      rough.fillStyle = '#cecece'
      rough.fillRect(0, y + 16, S, pitch - 16)
    }

    // 竖向加强筋分隔框（x = 0/S 与 x = S/2，保持无缝）
    for (const vx of [0, S * 0.5, S]) {
      albedo.fillStyle = '#2c313a'
      albedo.fillRect(vx - 8, 0, 16, S)
      albedo.strokeStyle = 'rgba(255,255,255,0.12)'
      albedo.lineWidth = 1.5
      albedo.beginPath()
      albedo.moveTo(vx - 7, 0)
      albedo.lineTo(vx - 7, S)
      albedo.stroke()

      bump.fillStyle = '#d4d4d4'
      bump.fillRect(vx - 8, 0, 16, S)
      rough.fillStyle = '#bcbcbc'
      rough.fillRect(vx - 8, 0, 16, S)
    }
    paintGrain(albedo, S, 741, 2200, 0.06, 1.5)
    return { bumpScale: 0.16, normalStrength: 5.2 }
  }

  if (preset === 'tireRubber') {
    // 真实工程机械越野深人字花纹 + 胎肩横块橡胶纹，高法线深度 + 微量胎沟灰土
    albedo.fillStyle = '#15171b'
    albedo.fillRect(0, 0, S, S)
    bump.fillStyle = '#1a1a1a'
    bump.fillRect(0, 0, S, S)
    rough.fillStyle = '#f8f8f8'
    rough.fillRect(0, 0, S, S)

    // 胎沟深处微弱工地干灰土渍
    const rndDust = mulberry32(751)
    for (let i = 0; i < 3600; i++) {
      const x = rndDust() * S
      const y = rndDust() * S
      albedo.fillStyle = `rgba(92, 84, 72, ${(0.06 + rndDust() * 0.16).toFixed(3)})`
      albedo.fillRect(x, y, 2.5, 2.5)
    }

    // 8 排无缝错位人字越野深胎块（64px 周期，沿旋转体圆周 UV 无缝包覆）
    const rows = 8
    const pitch = S / rows
    const drawChevronLug = (side: -1 | 1, yBase: number) => {
      const mid = S * 0.5
      const innerX = mid + side * (S * 0.028)
      const outerX = mid + side * (S * 0.44)
      const slopeY = pitch * 0.56
      const thick = pitch * 0.54
      const pts: [number, number][] = [
        [innerX, yBase + 4],
        [outerX, yBase + slopeY],
        [outerX, yBase + slopeY + thick],
        [innerX, yBase + thick + 4],
      ]

      const trace = (ctx: CanvasRenderingContext2D) => {
        ctx.beginPath()
        ctx.moveTo(pts[0]![0], pts[0]![1])
        ctx.lineTo(pts[1]![0], pts[1]![1])
        ctx.lineTo(pts[2]![0], pts[2]![1])
        ctx.lineTo(pts[3]![0], pts[3]![1])
        ctx.closePath()
      }

      // 胎块倒角坡面（形成极强立体斜坡法线）
      trace(bump)
      bump.strokeStyle = '#969696'
      bump.lineWidth = 10
      bump.lineJoin = 'round'
      bump.stroke()
      bump.fillStyle = '#ededed'
      bump.fill()

      // 胎块硫化哑光橡胶反照率
      trace(albedo)
      albedo.fillStyle = '#292d33'
      albedo.fill()
      albedo.strokeStyle = '#363b42'
      albedo.lineWidth = 2.5
      albedo.stroke()

      // 胎块表面细排水刀槽
      const sx1 = (innerX + outerX) * 0.5 - side * 26
      const sx2 = (innerX + outerX) * 0.5 + side * 26
      const sy1 = yBase + slopeY * 0.35 + thick * 0.52
      const sy2 = yBase + slopeY * 0.65 + thick * 0.52
      albedo.strokeStyle = '#181b20'
      albedo.lineWidth = 2
      albedo.beginPath()
      albedo.moveTo(sx1, sy1)
      albedo.lineTo(sx2, sy2)
      albedo.stroke()
      bump.strokeStyle = '#606060'
      bump.lineWidth = 2.5
      bump.beginPath()
      bump.moveTo(sx1, sy1)
      bump.lineTo(sx2, sy2)
      bump.stroke()

      // 胎面粗糙度：略低于灰土沟槽，保持哑光橡胶感
      trace(rough)
      rough.fillStyle = '#dedede'
      rough.fill()
    }

    for (let r = -1; r <= rows + 1; r++) {
      const yL = r * pitch
      const yR = (r + 0.5) * pitch
      drawChevronLug(-1, yL)
      drawChevronLug(1, yR)

      // 左右胎肩横块防滑护耳（增强侧视角越野轮胎厚重感）
      const shW = S * 0.085
      const shH = pitch * 0.56
      for (const [sx, sy] of [
        [0, yL + pitch * 0.42],
        [S - shW, yR + pitch * 0.42],
      ]) {
        bump.fillStyle = '#d6d6d6'
        bump.fillRect(sx, sy, shW, shH)
        albedo.fillStyle = '#25292f'
        albedo.fillRect(sx, sy, shW, shH)
        rough.fillStyle = '#e2e2e2'
        rough.fillRect(sx, sy, shW, shH)
      }
    }

    // 细腻橡胶颗粒与微裂纹肌理
    paintGrain(albedo, S, 755, 6400, 0.08, 1.5)
    paintGrain(bump, S, 756, 6400, 0.14, 1.5)
    return { bumpScale: 0.2, normalStrength: 6.0 }
  }

  if (preset === 'wheelRim') {
    // 拉丝金属 / 银灰烤漆钢轮辋 + 辐射状加强筋与螺栓凹坑质感
    albedo.fillStyle = '#e4e9ef'
    albedo.fillRect(0, 0, S, S)
    bump.fillStyle = '#848484'
    bump.fillRect(0, 0, S, S)
    rough.fillStyle = '#b4b4b4'
    rough.fillRect(0, 0, S, S)

    const cx = S * 0.5
    const cy = S * 0.5
    const rnd = mulberry32(761)

    // 同心车削拉丝微纹（同时兼容旋转体圆周展开与端面辐射映射）
    for (let r = 8; r < S * 0.72; r += 2) {
      const a = 0.02 + rnd() * 0.055
      albedo.strokeStyle = rnd() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(38,48,62,${a})`
      albedo.lineWidth = 1.2
      albedo.beginPath()
      albedo.arc(cx, cy, r, 0, Math.PI * 2)
      albedo.stroke()

      bump.strokeStyle = rnd() > 0.5 ? 'rgba(220,220,220,0.14)' : 'rgba(65,65,65,0.14)'
      bump.lineWidth = 1.2
      bump.beginPath()
      bump.arc(cx, cy, r, 0, Math.PI * 2)
      bump.stroke()
    }

    // 轮辋阶梯深凹槽与中心轴头法兰凸台
    for (const [rad, lw, col, bCol] of [
      [S * 0.45, 14, 'rgba(30,38,48,0.22)', '#484848'],
      [S * 0.34, 8, 'rgba(30,38,48,0.18)', '#565656'],
      [S * 0.17, 10, 'rgba(24,30,40,0.28)', '#383838'],
    ] as const) {
      albedo.strokeStyle = col
      albedo.lineWidth = lw
      albedo.beginPath()
      albedo.arc(cx, cy, rad, 0, Math.PI * 2)
      albedo.stroke()

      bump.strokeStyle = bCol
      bump.lineWidth = lw
      bump.beginPath()
      bump.arc(cx, cy, rad, 0, Math.PI * 2)
      bump.stroke()
    }

    // 6 条辐射状加强筋与散热手孔
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2
      const rx = cx + Math.cos(ang) * S * 0.39
      const ry = cy + Math.sin(ang) * S * 0.39
      albedo.fillStyle = 'rgba(20,24,32,0.42)'
      albedo.beginPath()
      albedo.ellipse(rx, ry, 18, 11, ang + Math.PI * 0.5, 0, Math.PI * 2)
      albedo.fill()
      bump.fillStyle = '#262626'
      bump.beginPath()
      bump.ellipse(rx, ry, 19, 12, ang + Math.PI * 0.5, 0, Math.PI * 2)
      bump.fill()

      const ribAng = ang + Math.PI / 6
      albedo.strokeStyle = 'rgba(255,255,255,0.22)'
      albedo.lineWidth = 6
      albedo.beginPath()
      albedo.moveTo(cx + Math.cos(ribAng) * S * 0.2, cy + Math.sin(ribAng) * S * 0.2)
      albedo.lineTo(cx + Math.cos(ribAng) * S * 0.44, cy + Math.sin(ribAng) * S * 0.44)
      albedo.stroke()
      bump.strokeStyle = '#d8d8d8'
      bump.lineWidth = 7
      bump.beginPath()
      bump.moveTo(cx + Math.cos(ribAng) * S * 0.2, cy + Math.sin(ribAng) * S * 0.2)
      bump.lineTo(cx + Math.cos(ribAng) * S * 0.44, cy + Math.sin(ribAng) * S * 0.44)
      bump.stroke()
    }

    // 10 颗重型轮毂螺栓凹坑与六角螺母凸起
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2
      const bx = cx + Math.cos(ang) * S * 0.255
      const by = cy + Math.sin(ang) * S * 0.255
      albedo.fillStyle = 'rgba(24,30,38,0.45)'
      albedo.beginPath()
      albedo.arc(bx, by, 10, 0, Math.PI * 2)
      albedo.fill()
      albedo.fillStyle = '#c8d0da'
      albedo.beginPath()
      albedo.arc(bx, by, 6, 0, Math.PI * 2)
      albedo.fill()

      bump.fillStyle = '#2c2c2c'
      bump.beginPath()
      bump.arc(bx, by, 10.5, 0, Math.PI * 2)
      bump.fill()
      bump.fillStyle = '#f2f2f2'
      bump.beginPath()
      bump.arc(bx, by, 6, 0, Math.PI * 2)
      bump.fill()
    }
    paintGrain(albedo, S, 763, 2000, 0.04, 1.5)
    return { bumpScale: 0.1, normalStrength: 3.6 }
  }

  if (preset === 'tracks' || preset === 'crawlerTrack') {
    // 锻钢履带链板横筋 + 双防滑履刺 + 履刺顶部磨亮金属高光条 + 链节缝隙阴影
    albedo.fillStyle = '#2d3138'
    albedo.fillRect(0, 0, S, S)
    bump.fillStyle = '#787878'
    bump.fillRect(0, 0, S, S)
    rough.fillStyle = '#dedede'
    rough.fillRect(0, 0, S, S)

    const pitch = S / 16 // 32px，与 512 严格整除
    const rnd = mulberry32(771)

    for (let y = 0; y < S; y += pitch) {
      // 1. 链节深铰缝阴影
      albedo.fillStyle = '#111418'
      albedo.fillRect(0, y, S, 4.5)
      bump.fillStyle = '#101010'
      bump.fillRect(0, y, S, 4.5)
      rough.fillStyle = '#ffffff'
      rough.fillRect(0, y, S, 4.5)

      // 2. 锻钢履带板主体
      albedo.fillStyle = '#343942'
      albedo.fillRect(0, y + 4.5, S, pitch - 4.5)
      bump.fillStyle = '#929292'
      bump.fillRect(0, y + 4.5, S, pitch - 4.5)

      // 3. 双防滑履刺横筋（grouser bars）+ 顶部岩石磨亮金属高光条
      for (const gy of [y + 8, y + 20]) {
        // 履刺背阴面
        albedo.fillStyle = '#1b1f25'
        albedo.fillRect(0, gy - 2, S, 3)
        bump.fillStyle = '#404040'
        bump.fillRect(0, gy - 2, S, 3)

        // 履刺高凸峰
        bump.fillStyle = '#f2f2f2'
        bump.fillRect(0, gy + 1, S, 5)
        albedo.fillStyle = '#4b525c'
        albedo.fillRect(0, gy + 1, S, 5)

        // 顶部被砂石磨亮的裸钢高光条（分段磨损更逼真 + 低粗糙度金属反光）
        for (let x = 0; x < S; x += 8) {
          const wear = 0.55 + rnd() * 0.45
          const v = Math.round(112 + wear * 54)
          albedo.fillStyle = `rgb(${v},${v + 5},${v + 12})`
          albedo.fillRect(x, gy + 1.8, 8, 2.6)
          const rv = Math.round(62 + (1 - wear) * 48)
          rough.fillStyle = `rgb(${rv},${rv},${rv})`
          rough.fillRect(x, gy + 1, 8, 4.5)
        }
      }

      // 4. 中央排泥孔与履带板紧固螺栓
      albedo.fillStyle = '#16191e'
      albedo.fillRect(S * 0.44, y + 12, S * 0.12, 7)
      bump.fillStyle = '#202020'
      bump.fillRect(S * 0.44, y + 12, S * 0.12, 7)

      for (const bx of [S * 0.22, S * 0.34, S * 0.66, S * 0.78]) {
        albedo.fillStyle = '#1e2228'
        albedo.beginPath()
        albedo.arc(bx, y + 15.5, 3, 0, Math.PI * 2)
        albedo.fill()
        bump.fillStyle = '#c8c8c8'
        bump.beginPath()
        bump.arc(bx, y + 15.5, 2.6, 0, Math.PI * 2)
        bump.fill()
      }
    }

    // 链板凹槽微弱干土污渍与锻钢颗粒
    const rndMud = mulberry32(773)
    for (let i = 0; i < 2200; i++) {
      const x = rndMud() * S
      const y = rndMud() * S
      albedo.fillStyle = `rgba(98, 86, 70, ${(0.05 + rndMud() * 0.14).toFixed(3)})`
      albedo.fillRect(x, y, 2.5, 2)
    }
    paintGrain(albedo, S, 775, 3200, 0.08, 1.5)
    return { bumpScale: 0.18, normalStrength: 5.5 }
  }

  if (preset === 'chromePiston') {
    // 镜面级硬镀铬液压活塞杆 / 排气管：极细轴向车削抛光微纹 + 超低粗糙度
    albedo.fillStyle = '#f3f7fb'
    albedo.fillRect(0, 0, S, S)
    bump.fillStyle = '#808080'
    bump.fillRect(0, 0, S, S)
    rough.fillStyle = '#dedede'
    rough.fillRect(0, 0, S, S)

    const rnd = mulberry32(781)
    // 极细轴向精车/珩磨微丝（沿纵/横方向极柔和反光层次）
    for (let y = 0; y < S; y += 2) {
      const a = 0.012 + rnd() * 0.026
      albedo.fillStyle = rnd() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(120,140,165,${a})`
      albedo.fillRect(0, y, S, 1.2)
      bump.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.035)'
      bump.fillRect(0, y, S, 1.2)
      rough.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.08)' : 'rgba(110,110,110,0.08)'
      rough.fillRect(0, y, S, 1.5)
    }
    // 轻微冷色调镜面环境反光过渡
    const cg = albedo.createLinearGradient(0, 0, S, 0)
    cg.addColorStop(0, 'rgba(210,226,242,0.08)')
    cg.addColorStop(0.28, 'rgba(255,255,255,0.12)')
    cg.addColorStop(0.55, 'rgba(180,200,222,0.08)')
    cg.addColorStop(0.82, 'rgba(255,255,255,0.10)')
    cg.addColorStop(1, 'rgba(210,226,242,0.08)')
    albedo.fillStyle = cg
    albedo.fillRect(0, 0, S, S)
    return { bumpScale: 0.015, normalStrength: 0.9 }
  }

  if (preset === 'darkChassis') {
    // 哑光重型喷塑铸铁 / 深灰底盘钢：防滑喷砂颗粒 + 含蓄边角微磨损
    albedo.fillStyle = '#32363e'
    albedo.fillRect(0, 0, S, S)
    rough.fillStyle = '#dcdcdc'
    rough.fillRect(0, 0, S, S)

    // 铸铁件微弱无缝斑驳明暗
    const rndP = mulberry32(791)
    for (let i = 0; i < 32; i++) {
      const cx = rndP() * S
      const cy = rndP() * S
      const rad = S * (0.08 + rndP() * 0.14)
      const dark = rndP() > 0.5
      for (const ox of [-S, 0, S]) {
        for (const oy of [-S, 0, S]) {
          if (cx + ox + rad < 0 || cx + ox - rad > S || cy + oy + rad < 0 || cy + oy - rad > S) continue
          const g = albedo.createRadialGradient(cx + ox, cy + oy, 2, cx + ox, cy + oy, rad)
          g.addColorStop(0, dark ? 'rgba(14,16,20,0.12)' : 'rgba(98,108,122,0.09)')
          g.addColorStop(1, 'rgba(0,0,0,0)')
          albedo.fillStyle = g
          albedo.fillRect(cx + ox - rad, cy + oy - rad, rad * 2, rad * 2)
        }
      }
    }

    // 致密喷塑铸砂微颗粒（防滑底盘质感）
    paintGrain(albedo, S, 793, 7200, 0.09, 1.8)
    paintGrain(bump, S, 794, 8400, 0.19, 1.8)
    paintGrain(rough, S, 795, 4800, 0.16, 2)

    // 含蓄结构焊筋与极细金属擦痕
    albedo.strokeStyle = 'rgba(14,18,22,0.22)'
    albedo.lineWidth = 2
    bump.strokeStyle = '#505050'
    bump.lineWidth = 2.5
    for (const p of [S * 0.5]) {
      albedo.beginPath()
      albedo.moveTo(0, p)
      albedo.lineTo(S, p)
      albedo.stroke()
      bump.beginPath()
      bump.moveTo(0, p)
      bump.lineTo(S, p)
      bump.stroke()
    }
    const rndEdge = mulberry32(797)
    for (let i = 0; i < 42; i++) {
      const x = rndEdge() * S
      const y = rndEdge() * S
      const len = 10 + rndEdge() * 28
      const ang = rndEdge() * Math.PI
      albedo.strokeStyle = 'rgba(148,158,172,0.14)'
      albedo.lineWidth = 1.2
      albedo.beginPath()
      albedo.moveTo(x, y)
      albedo.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len)
      albedo.stroke()

      rough.strokeStyle = '#828282'
      rough.lineWidth = 1.6
      rough.beginPath()
      rough.moveTo(x, y)
      rough.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len)
      rough.stroke()
    }
    return { bumpScale: 0.08, normalStrength: 3.0 }
  }

  if (preset === 'glass' || preset === 'cabGlass') {
    // 深烟蓝灰汽车安全隔热玻璃 + 边缘黑色 EPDM 密封胶条与点阵陶瓷黑边渐晕
    const grad = albedo.createLinearGradient(0, 0, S * 0.85, S)
    grad.addColorStop(0, '#31536e')
    grad.addColorStop(0.32, '#1b3347')
    grad.addColorStop(0.68, '#102130')
    grad.addColorStop(1, '#203c52')
    albedo.fillStyle = grad
    albedo.fillRect(0, 0, S, S)

    // 玻璃主体极低粗糙度（乘以 spec.roughness=0.08 -> ~0.06）
    rough.fillStyle = '#c0c0c0'
    rough.fillRect(0, 0, S, S)

    // 极克制的斜向天空镀膜微光泽带（写实隔热玻璃，不做生硬漫画斜杠）
    const sheenGrad = albedo.createLinearGradient(0, 0, S * 0.65, S * 0.65)
    sheenGrad.addColorStop(0, 'rgba(195, 230, 255, 0.14)')
    sheenGrad.addColorStop(0.45, 'rgba(165, 210, 240, 0.04)')
    sheenGrad.addColorStop(1, 'rgba(20, 40, 60, 0)')
    albedo.fillStyle = sheenGrad
    albedo.fillRect(0, 0, S, S)

    // 汽车玻璃边缘黑边渐晕（ceramic frit vignette）
    const vig = 36
    const drawEdgeGrad = (x0: number, y0: number, x1: number, y1: number, rx: number, ry: number, rw: number, rh: number) => {
      const g = albedo.createLinearGradient(x0, y0, x1, y1)
      g.addColorStop(0, 'rgba(12, 16, 22, 0.72)')
      g.addColorStop(0.55, 'rgba(12, 16, 22, 0.24)')
      g.addColorStop(1, 'rgba(12, 16, 22, 0)')
      albedo.fillStyle = g
      albedo.fillRect(rx, ry, rw, rh)
    }
    drawEdgeGrad(0, 0, 0, vig, 0, 0, S, vig)
    drawEdgeGrad(0, S, 0, S - vig, 0, S - vig, S, vig)
    drawEdgeGrad(0, 0, vig, 0, 0, 0, vig, S)
    drawEdgeGrad(S, 0, S - vig, 0, S - vig, 0, vig, S)

    // 外圈黑色 EPDM 橡胶密封胶条（带轻微胶条隆起法线与哑光粗糙度）
    albedo.strokeStyle = '#11151b'
    albedo.lineWidth = 18
    albedo.strokeRect(9, 9, S - 18, S - 18)

    bump.strokeStyle = '#a8a8a8'
    bump.lineWidth = 18
    bump.strokeRect(9, 9, S - 18, S - 18)

    rough.strokeStyle = '#ffffff'
    rough.lineWidth = 20
    rough.strokeRect(10, 10, S - 20, S - 20)
    return { bumpScale: 0.025, normalStrength: 1.4 }
  }

  if (preset === 'mixerSpiral') {
    // 经典红白 45° 斜向螺旋工程搅拌罐涂装 + 滚筒环焊缝 + 轻微浅灰水泥旧化痕迹
    albedo.fillStyle = '#eceef0'
    albedo.fillRect(0, 0, S, S)
    rough.fillStyle = '#c4c4c4'
    rough.fillRect(0, 0, S, S)

    // 两条饱满清晰 45° 红白螺旋带（period = S/2 = 256，旋转体环向 UV 100% 无缝衔接）
    const period = S / 2
    const redW = period * 0.45
    for (let x = -S; x < S * 2; x += period) {
      albedo.fillStyle = '#c9231f'
      albedo.beginPath()
      albedo.moveTo(x, S)
      albedo.lineTo(x + redW, S)
      albedo.lineTo(x + redW + S, 0)
      albedo.lineTo(x + S, 0)
      albedo.closePath()
      albedo.fill()

      // 彩带边沿极细深红勾边，增加工业涂装锐利质感
      albedo.strokeStyle = 'rgba(95, 16, 14, 0.36)'
      albedo.lineWidth = 3
      albedo.beginPath()
      albedo.moveTo(x, S)
      albedo.lineTo(x + S, 0)
      albedo.moveTo(x + redW, S)
      albedo.lineTo(x + redW + S, 0)
      albedo.stroke()
    }

    // 金属烤漆微颗粒
    paintGrain(albedo, S, 821, 2800, 0.04, 1.5)
    paintGrain(bump, S, 822, 2400, 0.06, 1.5)

    // 滚筒筒节环向焊缝（y = 0.25S / 0.75S，带轻微凸起焊道法线）
    for (const wy of [S * 0.25, S * 0.75]) {
      albedo.strokeStyle = 'rgba(38, 42, 48, 0.22)'
      albedo.lineWidth = 3.5
      albedo.beginPath()
      albedo.moveTo(0, wy)
      albedo.lineTo(S, wy)
      albedo.stroke()

      bump.strokeStyle = '#c4c4c4'
      bump.lineWidth = 5
      bump.beginPath()
      bump.moveTo(0, wy)
      bump.lineTo(S, wy)
      bump.stroke()

      rough.strokeStyle = '#ececec'
      rough.lineWidth = 6
      rough.beginPath()
      rough.moveTo(0, wy)
      rough.lineTo(S, wy)
      rough.stroke()
    }

    // 少量逼真浅灰干水泥溅渍与粉尘旧化（哑光高粗糙度）
    const rndCem = mulberry32(825)
    for (let i = 0; i < 42; i++) {
      const cx = rndCem() * S
      const cy = rndCem() * S
      const rad = 8 + rndCem() * 26
      const a = 0.08 + rndCem() * 0.16
      for (const ox of [-S, 0, S]) {
        if (cx + ox + rad < 0 || cx + ox - rad > S) continue
        const cg = albedo.createRadialGradient(cx + ox, cy, 1, cx + ox, cy, rad)
        cg.addColorStop(0, `rgba(182, 184, 179, ${a.toFixed(3)})`)
        cg.addColorStop(1, 'rgba(182, 184, 179, 0)')
        albedo.fillStyle = cg
        albedo.fillRect(cx + ox - rad, cy - rad, rad * 2, rad * 2)

        const rg = rough.createRadialGradient(cx + ox, cy, 1, cx + ox, cy, rad)
        rg.addColorStop(0, 'rgba(255, 255, 255, 0.55)')
        rg.addColorStop(1, 'rgba(255, 255, 255, 0)')
        rough.fillStyle = rg
        rough.fillRect(cx + ox - rad, cy - rad, rad * 2, rad * 2)
      }
    }
    return { bumpScale: 0.06, normalStrength: 2.5 }
  }

  if (preset === 'beaconAmber') {
    // 琥珀橙色菱形棱镜光学工程警示灯罩纹理（配合 emissive 呈现真实警示灯光泽）
    const baseGrad = albedo.createLinearGradient(0, 0, 0, S)
    baseGrad.addColorStop(0, '#ffae26')
    baseGrad.addColorStop(0.5, '#ff8e0c')
    baseGrad.addColorStop(1, '#e86804')
    albedo.fillStyle = baseGrad
    albedo.fillRect(0, 0, S, S)
    rough.fillStyle = '#9c9c9c'
    rough.fillRect(0, 0, S, S)

    // 菱形微棱镜折射刻面（16px 周期，无缝平铺）
    const step = 16
    for (let y = 0; y < S; y += step) {
      for (let x = 0; x < S; x += step) {
        const half = step * 0.5
        // 上半亮折射刻面
        albedo.fillStyle = 'rgba(255, 236, 155, 0.32)'
        albedo.beginPath()
        albedo.moveTo(x + half, y)
        albedo.lineTo(x + step, y + half)
        albedo.lineTo(x + half, y + half)
        albedo.closePath()
        albedo.fill()

        // 下半深琥珀折射刻面
        albedo.fillStyle = 'rgba(155, 48, 0, 0.30)'
        albedo.beginPath()
        albedo.moveTo(x, y + half)
        albedo.lineTo(x + half, y + step)
        albedo.lineTo(x + half, y + half)
        albedo.closePath()
        albedo.fill()

        // 棱镜椎体法线高度
        bump.fillStyle = '#ebebeb'
        bump.beginPath()
        bump.moveTo(x + half, y + 1)
        bump.lineTo(x + step - 1, y + half)
        bump.lineTo(x + half, y + step - 1)
        bump.lineTo(x + 1, y + half)
        bump.closePath()
        bump.fill()

        bump.strokeStyle = '#363636'
        bump.lineWidth = 2
        bump.stroke()
      }
    }

    // 水平菲涅尔光学环带
    for (let y = 0; y < S; y += 32) {
      albedo.fillStyle = 'rgba(255, 245, 200, 0.16)'
      albedo.fillRect(0, y, S, 3)
      bump.fillStyle = '#484848'
      bump.fillRect(0, y, S, 3)
    }
    return { bumpScale: 0.1, normalStrength: 4.2 }
  }

  if (preset === 'corrugatedPanel') {
    // 活动板房 / 集装箱立面压型竖向波纹彩钢瓦（强法线立体起伏 + 柔和谷底阴影，中性底色可随 baseColor 着色）
    albedo.fillStyle = '#eff3f7'
    albedo.fillRect(0, 0, S, S)
    rough.fillStyle = '#c4c4c4'
    rough.fillRect(0, 0, S, S)

    const ribW = S / 16 // 32px，16 道无缝梯形波纹
    for (let x = 0; x < S; x += ribW) {
      // 梯形波峰受光 + 斜坡明暗 + 波谷 AO
      const ag = albedo.createLinearGradient(x, 0, x + ribW, 0)
      ag.addColorStop(0, '#f8fbff')
      ag.addColorStop(0.32, '#f2f6fa')
      ag.addColorStop(0.46, '#ced6e0')
      ag.addColorStop(0.56, '#c4cdd8')
      ag.addColorStop(0.78, '#ced7e2')
      ag.addColorStop(0.92, '#ffffff')
      ag.addColorStop(1, '#f8fbff')
      albedo.fillStyle = ag
      albedo.fillRect(x, 0, ribW, S)

      const bg = bump.createLinearGradient(x, 0, x + ribW, 0)
      bg.addColorStop(0, '#eaeaea')
      bg.addColorStop(0.30, '#eaeaea')
      bg.addColorStop(0.46, '#303030')
      bg.addColorStop(0.78, '#303030')
      bg.addColorStop(0.94, '#eaeaea')
      bg.addColorStop(1, '#eaeaea')
      bump.fillStyle = bg
      bump.fillRect(x, 0, ribW, S)

      const rg = rough.createLinearGradient(x, 0, x + ribW, 0)
      rg.addColorStop(0, '#b4b4b4')
      rg.addColorStop(0.48, '#dfdfdf')
      rg.addColorStop(0.80, '#dfdfdf')
      rg.addColorStop(1, '#b4b4b4')
      rough.fillStyle = rg
      rough.fillRect(x, 0, ribW, S)
    }

    // 水平彩钢板搭接微缝
    albedo.strokeStyle = 'rgba(28, 38, 52, 0.14)'
    albedo.lineWidth = 2
    albedo.beginPath()
    albedo.moveTo(0, S * 0.5)
    albedo.lineTo(S, S * 0.5)
    albedo.stroke()
    bump.strokeStyle = '#4a4a4a'
    bump.lineWidth = 2.5
    bump.beginPath()
    bump.moveTo(0, S * 0.5)
    bump.lineTo(S, S * 0.5)
    bump.stroke()

    paintGrain(albedo, S, 841, 1800, 0.035, 1.5)
    return { bumpScale: 0.13, normalStrength: 4.6 }
  }

  if (preset === 'wornSteel') {
    // 挖斗 / 推土铲 / 钻头高强度耐磨钢：深钢灰底色 + 多向亮钢擦痕（低粗糙度）+ 泥土微渍
    albedo.fillStyle = '#454b54'
    albedo.fillRect(0, 0, S, S)
    rough.fillStyle = '#e0e0e0'
    rough.fillRect(0, 0, S, S)

    // 锻打钢板明暗云斑 + 少量泥土污渍（环绕绘制确保三平面无缝）
    const rndP = mulberry32(851)
    for (let i = 0; i < 36; i++) {
      const cx = rndP() * S
      const cy = rndP() * S
      const rad = S * (0.06 + rndP() * 0.14)
      const mode = rndP()
      for (const ox of [-S, 0, S]) {
        for (const oy of [-S, 0, S]) {
          if (cx + ox + rad < 0 || cx + ox - rad > S || cy + oy + rad < 0 || cy + oy - rad > S) continue
          const g = albedo.createRadialGradient(cx + ox, cy + oy, 2, cx + ox, cy + oy, rad)
          if (mode < 0.35) {
            // 干泥土/砂石附着污渍
            g.addColorStop(0, 'rgba(104, 88, 68, 0.24)')
            g.addColorStop(1, 'rgba(104, 88, 68, 0)')
            const rg = rough.createRadialGradient(cx + ox, cy + oy, 2, cx + ox, cy + oy, rad)
            rg.addColorStop(0, 'rgba(255, 255, 255, 0.65)')
            rg.addColorStop(1, 'rgba(255, 255, 255, 0)')
            rough.fillStyle = rg
            rough.fillRect(cx + ox - rad, cy + oy - rad, rad * 2, rad * 2)
          } else if (mode < 0.68) {
            g.addColorStop(0, 'rgba(22, 26, 32, 0.18)')
            g.addColorStop(1, 'rgba(0, 0, 0, 0)')
          } else {
            g.addColorStop(0, 'rgba(145, 156, 170, 0.16)')
            g.addColorStop(1, 'rgba(0, 0, 0, 0)')
          }
          albedo.fillStyle = g
          albedo.fillRect(cx + ox - rad, cy + oy - rad, rad * 2, rad * 2)
        }
      }
    }

    paintGrain(albedo, S, 853, 5200, 0.1, 1.8)
    paintGrain(bump, S, 854, 6200, 0.18, 1.8)

    // 多向岩石刮擦亮钢划痕（高反照裸钢 + 凹刻法线 + 低粗糙度金属反光）
    const rndSc = mulberry32(857)
    for (let i = 0; i < 140; i++) {
      const x = rndSc() * S
      const y = rndSc() * S
      const len = 18 + rndSc() * 88
      const ang = (rndSc() - 0.5) * 1.15 + (rndSc() > 0.7 ? Math.PI * 0.5 : 0)
      const dx = Math.cos(ang) * len
      const dy = Math.sin(ang) * len
      const lw = 0.8 + rndSc() * 2.2
      const bright = Math.round(148 + rndSc() * 56)

      for (const ox of [-S, 0, S]) {
        for (const oy of [-S, 0, S]) {
          const x1 = x + ox
          const y1 = y + oy
          const x2 = x1 + dx
          const y2 = y1 + dy
          if (Math.max(x1, x2) < 0 || Math.min(x1, x2) > S || Math.max(y1, y2) < 0 || Math.min(y1, y2) > S) {
            continue
          }
          albedo.strokeStyle = `rgba(${bright}, ${bright + 5}, ${bright + 12}, ${(0.32 + rndSc() * 0.42).toFixed(2)})`
          albedo.lineWidth = lw
          albedo.beginPath()
          albedo.moveTo(x1, y1)
          albedo.lineTo(x2, y2)
          albedo.stroke()

          bump.strokeStyle = '#3e3e3e'
          bump.lineWidth = lw + 0.6
          bump.beginPath()
          bump.moveTo(x1, y1)
          bump.lineTo(x2, y2)
          bump.stroke()

          rough.strokeStyle = '#4c4c4c'
          rough.lineWidth = lw + 1.2
          rough.beginPath()
          rough.moveTo(x1, y1)
          rough.lineTo(x2, y2)
          rough.stroke()
        }
      }
    }
    return { bumpScale: 0.11, normalStrength: 3.8 }
  }

  // office
  albedo.fillStyle = '#eff3f7'
  albedo.fillRect(0, 0, S, S)
  rough.fillStyle = '#b8b8b8'
  rough.fillRect(0, 0, S, S)
  for (let x = 0; x < S; x += 32) {
    albedo.fillStyle = 'rgba(30,45,65,0.08)'
    albedo.fillRect(x, 0, 2, S)
    bump.fillStyle = '#565656'
    bump.fillRect(x, 0, 2, S)
  }
  albedo.fillStyle = '#1f5a99'
  albedo.fillRect(0, 0, S, 36)
  albedo.fillRect(0, S - 28, S, 28)
  for (const wx of [S * 0.12, S * 0.56]) {
    albedo.fillStyle = '#1d4f82'
    albedo.fillRect(wx - 6, S * 0.28 - 6, S * 0.32 + 12, S * 0.36 + 12)
    const wg = albedo.createLinearGradient(wx, S * 0.28, wx + S * 0.32, S * 0.64)
    wg.addColorStop(0, '#7ab4dc')
    wg.addColorStop(1, '#24486a')
    albedo.fillStyle = wg
    albedo.fillRect(wx, S * 0.28, S * 0.32, S * 0.36)
    rough.fillStyle = '#282828'
    rough.fillRect(wx, S * 0.28, S * 0.32, S * 0.36)
    albedo.strokeStyle = '#dce8f5'
    albedo.lineWidth = 4
    albedo.beginPath()
    albedo.moveTo(wx + S * 0.16, S * 0.28)
    albedo.lineTo(wx + S * 0.16, S * 0.64)
    albedo.stroke()
  }
  return { bumpScale: 0.06, normalStrength: 2.6 }
}

/** 自带完整色彩或深色明暗反照率的预设集合（渲染层需提亮 mat.color 避免二次叠暗或串色） */
export const SELF_COLORED_TEXTURE_PRESETS: ReadonlySet<ProceduralTexturePreset> = new Set([
  'fence',
  'hazard',
  'glass',
  'tracks',
  'office',
  'equipmentYellow',
  'equipmentRed',
  'truckBody',
  'grassSlope',
  'paintYellow',
  'paintRed',
  'paintOrange',
  'paintBlue',
  'paintWhite',
  'paintGreen',
  'engineGrille',
  'tireRubber',
  'crawlerTrack',
  'darkChassis',
  'cabGlass',
  'mixerSpiral',
  'hazardStripe',
  'beaconAmber',
  'wornSteel',
])

const CANONICAL_TEXTURE_ALIAS: Partial<Record<ProceduralTexturePreset, ProceduralTexturePreset>> = {
  equipmentYellow: 'paintYellow',
  equipmentRed: 'paintRed',
  truckBody: 'paintWhite',
  tracks: 'crawlerTrack',
  hazard: 'hazardStripe',
  glass: 'cabGlass',
}

/** 渲染器级缓存的程序化高清 PBR 贴图库；统一 512px 兼顾世界三平面清晰度、秒开速度与低配显存（省 75% VRAM、提速 4×） */
export class ProceduralTextureBank {
  private readonly cache = new Map<ProceduralTexturePreset, TextureBundle>()

  get(preset: ProceduralTexturePreset, maxAnisotropy = 8): TextureBundle | null {
    const canonical = CANONICAL_TEXTURE_ALIAS[preset] ?? preset
    const hit = this.cache.get(canonical)
    if (hit) return hit

    const size = 512
    const albedoC = makeCanvas(size)
    const bumpC = makeCanvas(size)
    const roughC = makeCanvas(size)
    const normC = makeCanvas(size)
    if (!albedoC || !bumpC || !roughC || !normC) return null

    const { bumpScale, normalStrength } = drawPreset(canonical, albedoC.ctx, bumpC.ctx, roughC.ctx, size)

    // 从高度缓冲无缝合成 Scharr 切线空间法线贴图
    const heightImg = bumpC.ctx.getImageData(0, 0, size, size)
    const normPixels = buildSeamlessNormalData(heightImg.data, size, normalStrength)
    const normImg = normC.ctx.createImageData(size, size)
    normImg.data.set(normPixels)
    normC.ctx.putImageData(normImg, 0, 0)

    const aniso = Math.min(16, Math.max(1, maxAnisotropy))
    const configure = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
      const tex = new THREE.CanvasTexture(canvas)
      if (isColor) tex.colorSpace = THREE.SRGBColorSpace
      tex.wrapS = THREE.RepeatWrapping
      tex.wrapT = THREE.RepeatWrapping
      tex.anisotropy = aniso
      tex.needsUpdate = true
      return tex
    }

    const bundle: TextureBundle = {
      map: configure(albedoC.canvas, true),
      normalMap: configure(normC.canvas, false),
      roughnessMap: configure(roughC.canvas, false),
      bumpMap: configure(bumpC.canvas, false),
      bumpScale,
      normalScale: MATERIAL_AAA_PROFILES[canonical].normalStrength,
    }
    this.cache.set(canonical, bundle)
    return bundle
  }

  dispose(): void {
    for (const b of this.cache.values()) {
      b.map.dispose()
      b.normalMap.dispose()
      b.roughnessMap.dispose()
      b.bumpMap.dispose()
    }
    this.cache.clear()
  }
}
