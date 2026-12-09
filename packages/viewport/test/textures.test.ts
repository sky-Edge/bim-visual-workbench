import { describe, expect, it } from 'vitest'
import {
  MATERIAL_AAA_PROFILES,
  resolveProceduralTexturePreset,
  SELF_COLORED_TEXTURE_PRESETS,
  type ProceduralTexturePreset,
} from '../src/textures'

const SPEC_18_MATERIALS: ReadonlyArray<{
  preset: ProceduralTexturePreset
  fullName: string
  cnOnly: string
}> = [
  { preset: 'paintYellow', fullName: '工程烤漆黄 paintYellow', cnOnly: '工程烤漆黄' },
  { preset: 'paintRed', fullName: '工程烤漆红 paintRed', cnOnly: '工程烤漆红' },
  { preset: 'paintOrange', fullName: '工程烤漆橙 paintOrange', cnOnly: '工程烤漆橙' },
  { preset: 'paintBlue', fullName: '工程烤漆蓝 paintBlue', cnOnly: '工程烤漆蓝' },
  { preset: 'paintWhite', fullName: '工程烤漆白 paintWhite', cnOnly: '工程烤漆白' },
  { preset: 'paintGreen', fullName: '工程烤漆绿 paintGreen', cnOnly: '工程烤漆绿' },
  { preset: 'engineGrille', fullName: '散热百叶格栅 engineGrille', cnOnly: '散热百叶格栅' },
  { preset: 'tireRubber', fullName: '工程轮胎橡胶 tireRubber', cnOnly: '工程轮胎橡胶' },
  { preset: 'wheelRim', fullName: '钢制轮毂 wheelRim', cnOnly: '钢制轮毂' },
  { preset: 'crawlerTrack', fullName: '履带锻钢链板 crawlerTrack', cnOnly: '履带锻钢链板' },
  { preset: 'chromePiston', fullName: '镀铬液压杆 chromePiston', cnOnly: '镀铬液压杆' },
  { preset: 'darkChassis', fullName: '铸铁深灰底盘 darkChassis', cnOnly: '铸铁深灰底盘' },
  { preset: 'cabGlass', fullName: '驾驶室隔热玻璃 cabGlass', cnOnly: '驾驶室隔热玻璃' },
  { preset: 'mixerSpiral', fullName: '搅拌罐螺旋漆 mixerSpiral', cnOnly: '搅拌罐螺旋漆' },
  { preset: 'hazardStripe', fullName: '黄黑警示斜纹 hazardStripe', cnOnly: '黄黑警示斜纹' },
  { preset: 'beaconAmber', fullName: '警示顶灯 beaconAmber', cnOnly: '警示顶灯' },
  { preset: 'corrugatedPanel', fullName: '彩钢波纹板 corrugatedPanel', cnOnly: '彩钢波纹板' },
  { preset: 'wornSteel', fullName: '磨损铲斗钢 wornSteel', cnOnly: '磨损铲斗钢' },
]

describe('程序化工程 PBR 贴图语义匹配', () => {
  it('18 套标准机械 PBR 材质预设（中英全名、纯中文、纯英文与 cacheKey）100% 精准命中不串色', () => {
    for (const item of SPEC_18_MATERIALS) {
      expect(resolveProceduralTexturePreset(item.fullName), item.fullName).toBe(item.preset)
      expect(resolveProceduralTexturePreset(item.cnOnly), item.cnOnly).toBe(item.preset)
      expect(resolveProceduralTexturePreset(item.preset), item.preset).toBe(item.preset)
      expect(resolveProceduralTexturePreset('未命名材质', `mat-${item.preset}`), `cacheKey:${item.preset}`).toBe(
        item.preset
      )
    }
  })

  it('旧版机械与现场材质名称完全向后兼容，自动路由到升级高写实贴图', () => {
    expect(resolveProceduralTexturePreset('挖掘机黄')).toBe('paintYellow')
    expect(resolveProceduralTexturePreset('挖掘机工程黄烤漆')).toBe('paintYellow')
    expect(resolveProceduralTexturePreset('吊车黄')).toBe('paintYellow')
    expect(resolveProceduralTexturePreset('随车吊工程红臂')).toBe('paintRed')
    expect(resolveProceduralTexturePreset('卡车车身白漆')).toBe('paintWhite')
    expect(resolveProceduralTexturePreset('车窗玻璃')).toBe('cabGlass')
    expect(resolveProceduralTexturePreset('驾驶室反光玻璃', 'mat-glass')).toBe('glass')
    expect(resolveProceduralTexturePreset('轮胎')).toBe('tireRubber')
    expect(resolveProceduralTexturePreset('重型橡胶轮胎')).toBe('tireRubber')
    expect(resolveProceduralTexturePreset('履带')).toBe('crawlerTrack')
    expect(resolveProceduralTexturePreset('履带与重型橡胶轮胎')).toBe('crawlerTrack')
    expect(resolveProceduralTexturePreset('黑黄安全警示配重')).toBe('hazardStripe')
    expect(resolveProceduralTexturePreset('施工围栏板')).toBe('fence')
    expect(resolveProceduralTexturePreset('施工围栏波纹彩钢')).toBe('fence')
    expect(resolveProceduralTexturePreset('活动板房立面')).toBe('office')
  })

  it('常规桥隧与土建工程材质路由保持稳定且不误串色', () => {
    expect(resolveProceduralTexturePreset('清水混凝土')).toBe('concrete')
    expect(resolveProceduralTexturePreset('施工便道沥青')).toBe('asphalt')
    expect(resolveProceduralTexturePreset('工业钢结构')).toBe('steel')
    expect(resolveProceduralTexturePreset('特级花岗岩碎石道砟')).toBe('ballast')
    expect(resolveProceduralTexturePreset('路基拱形骨架草皮护坡')).toBe('grassSlope')
    expect(resolveProceduralTexturePreset('压实路基基床与电缆槽')).toBe('subgrade')
    expect(resolveProceduralTexturePreset('III型预应力混凝土轨枕')).toBe('concrete')
    expect(resolveProceduralTexturePreset('嘉善塘水体', 'mat-water')).toBe('water')
    expect(resolveProceduralTexturePreset('C30水下混凝土')).toBe('concrete')
  })

  it('18 套机械 PBR 物理参数配置（清漆、三平面、法线深度、自着色防叠暗）符合工程视觉规范', () => {
    const paints: ProceduralTexturePreset[] = [
      'paintYellow',
      'paintRed',
      'paintOrange',
      'paintBlue',
      'paintWhite',
      'paintGreen',
    ]
    for (const p of paints) {
      const prof = MATERIAL_AAA_PROFILES[p]
      expect(prof.triplanar, p).toBe(true)
      expect(prof.clearcoat, p).toBeGreaterThanOrEqual(0.65)
      expect(prof.clearcoat, p).toBeLessThanOrEqual(0.75)
      expect(prof.clearcoatRoughness, p).toBeGreaterThanOrEqual(0.16)
      expect(prof.clearcoatRoughness, p).toBeLessThanOrEqual(0.22)
      expect(SELF_COLORED_TEXTURE_PRESETS.has(p), p).toBe(true)
    }

    // 铸铁底盘与耐磨钢启用三平面无缝细节
    expect(MATERIAL_AAA_PROFILES.darkChassis.triplanar).toBe(true)
    expect(MATERIAL_AAA_PROFILES.wornSteel.triplanar).toBe(true)

    // 方向性强的功能贴图严格保持 triplanar: false 吃几何 UV
    const directional: ProceduralTexturePreset[] = [
      'mixerSpiral',
      'hazardStripe',
      'tireRubber',
      'engineGrille',
      'crawlerTrack',
      'cabGlass',
      'beaconAmber',
      'corrugatedPanel',
      'wheelRim',
      'chromePiston',
    ]
    for (const d of directional) {
      expect(MATERIAL_AAA_PROFILES[d].triplanar, d).toBe(false)
    }

    // 关键物理指标校验
    expect(MATERIAL_AAA_PROFILES.cabGlass.clearcoat).toBe(1.0)
    expect(MATERIAL_AAA_PROFILES.cabGlass.clearcoatRoughness).toBeLessThanOrEqual(0.08)
    expect(MATERIAL_AAA_PROFILES.chromePiston.envMapIntensity).toBeGreaterThanOrEqual(2.0)
    expect(MATERIAL_AAA_PROFILES.tireRubber.normalStrength).toBeGreaterThanOrEqual(1.5)
    expect(MATERIAL_AAA_PROFILES.crawlerTrack.normalStrength).toBeGreaterThanOrEqual(1.5)
    expect(MATERIAL_AAA_PROFILES.engineGrille.normalStrength).toBeGreaterThanOrEqual(1.5)

    // 自着色贴图集合保护彩色与深色机械纹理不被 mat.color 二次叠暗
    for (const sc of [
      'mixerSpiral',
      'hazardStripe',
      'beaconAmber',
      'cabGlass',
      'tireRubber',
      'crawlerTrack',
      'engineGrille',
      'darkChassis',
      'wornSteel',
    ] as ProceduralTexturePreset[]) {
      expect(SELF_COLORED_TEXTURE_PRESETS.has(sc), sc).toBe(true)
    }
    // 中性底色贴图允许由材质 baseColor 自由着色
    expect(SELF_COLORED_TEXTURE_PRESETS.has('wheelRim')).toBe(false)
    expect(SELF_COLORED_TEXTURE_PRESETS.has('chromePiston')).toBe(false)
    expect(SELF_COLORED_TEXTURE_PRESETS.has('corrugatedPanel')).toBe(false)
  })
})
