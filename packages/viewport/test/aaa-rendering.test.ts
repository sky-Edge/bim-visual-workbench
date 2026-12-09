import { describe, expect, it } from 'vitest'
import {
  buildSeamlessNormalData,
  classifyHardwareTier,
  computeEnvironmentSignature,
  MATERIAL_AAA_PROFILES,
  normalizeSunDirection,
  RENDER_QUALITY_PROFILES,
  resolveProceduralTexturePreset,
  type AtmosphereState,
} from '../src/index'

const SAMPLE_ATMO: AtmosphereState = {
  id: 'clear',
  skyTop: [0.08, 0.25, 0.56],
  skyHorizon: [0.58, 0.72, 0.86],
  skyGround: [0.28, 0.29, 0.31],
  sunDir: [0.52, 0.62, 0.58],
  sunColor: [1, 0.96, 0.88],
  sunIntensity: 2.55,
  ambientIntensity: 0.44,
  fog: null,
  exposure: 1.06,
  technical: false,
  renderMode: 'pbr',
}

describe('AAA 光影与物理材质管线纯函数自检', () => {
  it('水体材质与水下混凝土精准分流，不互相误匹配', () => {
    expect(resolveProceduralTexturePreset('嘉善塘水体', 'mat-water')).toBe('water')
    expect(resolveProceduralTexturePreset('河道水面', 'river')).toBe('water')
    expect(resolveProceduralTexturePreset('C30水下混凝土（承台·桩基）', 'mat-c30-found')).toBe('concrete')
    expect(resolveProceduralTexturePreset('驾驶室反光玻璃', 'mat-glass')).toBe('glass')
  })

  it('3×3 Scharr 无缝切线空间法线生成：平地垂直向上、斜坡准确倾斜、边界无缝环绕', () => {
    const size = 8
    const flat = new Uint8ClampedArray(size * size * 4)
    for (let i = 0; i < size * size; i++) {
      flat[i * 4] = 128
      flat[i * 4 + 1] = 128
      flat[i * 4 + 2] = 128
      flat[i * 4 + 3] = 255
    }
    const flatN = buildSeamlessNormalData(flat, size, 3.0)
    // 平面法线应严格为 (0, 0, 1) -> (128, 128, 255)
    expect(flatN[0]).toBe(128)
    expect(flatN[1]).toBe(128)
    expect(flatN[2]).toBe(255)

    // 周期波纹高度图在 x=0 与 x=size-1 边界平滑过渡且产生非零 X/Y 分量
    const wave = new Uint8ClampedArray(size * size * 4)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const h = Math.round((Math.sin((x / size) * Math.PI * 2) * 0.5 + 0.5) * 255)
        const idx = (y * size + x) * 4
        wave[idx] = h
        wave[idx + 1] = h
        wave[idx + 2] = h
        wave[idx + 3] = 255
      }
    }
    const waveN = buildSeamlessNormalData(wave, size, 4.0)
    // x=0 处正弦递增，法线应向左偏（nx < 128）
    expect(waveN[0]).toBeLessThan(120)
    expect(waveN[2]).toBeGreaterThan(128)
  })

  it('HDR 环境贴图签名随氛围/模式准确区分，技术模式关闭 IBL', () => {
    const realSig = computeEnvironmentSignature({
      atmosphere: SAMPLE_ATMO,
      visualMode: 'real',
      technical: false,
    })
    const duskSig = computeEnvironmentSignature({
      atmosphere: { ...SAMPLE_ATMO, id: 'dusk', sunDir: [0.84, 0.19, 0.48] },
      visualMode: 'real',
      technical: false,
    })
    const particleSig = computeEnvironmentSignature({
      atmosphere: SAMPLE_ATMO,
      visualMode: 'particle',
      technical: false,
    })
    const techSig = computeEnvironmentSignature({
      atmosphere: SAMPLE_ATMO,
      visualMode: 'real',
      technical: true,
    })

    expect(realSig).not.toBe(duskSig)
    expect(particleSig).toBe('particle:cyber-ibl')
    expect(techSig).toBe('technical:off')

    const fallbackSun = normalizeSunDirection([0, 0, 0])
    expect(Math.hypot(...fallbackSun)).toBeCloseTo(1, 1)
  })

  it('三档画质预设与全部 AAA 材质物理参数范围合法', () => {
    expect(RENDER_QUALITY_PROFILES.cinematic.enableGTAO).toBe(true)
    expect(RENDER_QUALITY_PROFILES.cinematic.enableBloom).toBe(true)
    expect(RENDER_QUALITY_PROFILES.cinematic.shadowMapSize).toBe(4096)
    expect(RENDER_QUALITY_PROFILES.high.enableGTAO).toBe(false)
    expect(RENDER_QUALITY_PROFILES.high.enableBloom).toBe(true)
    expect(RENDER_QUALITY_PROFILES.high.shadowMapSize).toBe(2048)
    expect(RENDER_QUALITY_PROFILES.high.maxDpr).toBe(1.25)
    expect(RENDER_QUALITY_PROFILES.fast.enablePostProcess).toBe(false)
    expect(RENDER_QUALITY_PROFILES.fast.shadowMapSize).toBe(1024)
    expect(RENDER_QUALITY_PROFILES.fast.maxDpr).toBe(1.0)
    expect(RENDER_QUALITY_PROFILES.fast.idleAmbientTickMs).toBe(0)

    for (const [key, prof] of Object.entries(MATERIAL_AAA_PROFILES)) {
      expect(prof.worldTileMeters, key).toBeGreaterThan(0)
      expect(prof.ior, key).toBeGreaterThanOrEqual(1)
      expect(prof.clearcoat, key).toBeGreaterThanOrEqual(0)
      expect(prof.clearcoat, key).toBeLessThanOrEqual(1)
      expect(prof.envMapIntensity, key).toBeGreaterThan(0)
    }
    expect(MATERIAL_AAA_PROFILES.water.isWater).toBe(true)
    expect(MATERIAL_AAA_PROFILES.concrete.triplanar).toBe(true)
    expect(MATERIAL_AAA_PROFILES.asphalt.triplanar).toBe(true)
  })

  it('低配电脑/核显/软件渲染/独显硬件自动分级准确匹配流畅档位', () => {
    const sw = classifyHardwareTier({
      rendererString: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)',
      isWebGL2: true,
      maxTextureSize: 8192,
      hardwareConcurrency: 8,
      deviceMemoryGb: 16,
    })
    expect(sw.tier).toBe('low')
    expect(sw.recommendedQuality).toBe('fast')
    expect(sw.maxDpr).toBe(1.0)

    const lowMem = classifyHardwareTier({
      rendererString: 'ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0)',
      isWebGL2: true,
      maxTextureSize: 16384,
      hardwareConcurrency: 4,
      deviceMemoryGb: 4,
    })
    expect(lowMem.tier).toBe('low')
    expect(lowMem.recommendedQuality).toBe('fast')

    const legacyHd = classifyHardwareTier({
      rendererString: 'Intel(R) HD Graphics 4000',
      isWebGL2: true,
      maxTextureSize: 8192,
      hardwareConcurrency: 4,
      deviceMemoryGb: 8,
    })
    expect(legacyHd.tier).toBe('low')
    expect(legacyHd.recommendedQuality).toBe('fast')

    const webgl1 = classifyHardwareTier({
      rendererString: 'NVIDIA GeForce RTX 3060',
      isWebGL2: false,
      maxTextureSize: 8192,
      hardwareConcurrency: 12,
      deviceMemoryGb: 16,
    })
    expect(webgl1.tier).toBe('low')
    expect(webgl1.recommendedQuality).toBe('fast')

    const iris = classifyHardwareTier({
      rendererString: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0)',
      isWebGL2: true,
      maxTextureSize: 16384,
      hardwareConcurrency: 8,
      deviceMemoryGb: 16,
    })
    expect(iris.tier).toBe('mid')
    expect(iris.recommendedQuality).toBe('high')
    expect(iris.maxDpr).toBe(1.25)

    const rtx = classifyHardwareTier({
      rendererString: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Laptop GPU Direct3D11 vs_5_0 ps_5_0)',
      isWebGL2: true,
      maxTextureSize: 16384,
      hardwareConcurrency: 16,
      deviceMemoryGb: 32,
    })
    expect(rtx.tier).toBe('high')
    expect(rtx.recommendedQuality).toBe('cinematic')
    expect(rtx.maxDpr).toBe(1.5)
  })
})
