/**
 * AAA 影视级屏幕空间后处理管线（按需懒初始化 + 切换降级即时释放显存）：
 *
 * 三档画质策略（均遵循低配流畅打开 + 高配极致画面）：
 * - `cinematic`（AAA 影视）：HDR MSAA 4× + Ground-Truth 接触环境光遮蔽（GTAO）+ 选择性 HDR 泛光 + AgX/ACES 电影级色调映射 + CAS 微对比锐化；
 * - `high`（高画质）：HDR MSAA 2× + 选择性 HDR 泛光 + 电影级色调映射（不分配 GTAO 显存缓冲，核显笔记本也能流畅跑）；
 * - `fast`（流畅）：完全释放后处理帧缓冲（省 ~150MB 显存），直出原生管线 + 1024 轻量阴影 + 按需静止零功耗。
 */

import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'

export type RenderQualityPreset = 'cinematic' | 'high' | 'fast'

export interface RenderQualityProfile {
  id: RenderQualityPreset
  label: string
  enablePostProcess: boolean
  enableGTAO: boolean
  enableBloom: boolean
  envIntensityMultiplier: number
  materialEnhanceStrength: number
  shadowMapSize: 1024 | 2048 | 4096
  maxDpr: number
  msaaSamples: 0 | 2 | 4
  animateAmbientDetails: boolean
  /** 静止时环境细节（水波/云层）刷新间隔（ms），0 表示完全按需渲染零空转 */
  idleAmbientTickMs: number
}

export const RENDER_QUALITY_PROFILES: Record<RenderQualityPreset, RenderQualityProfile> = {
  cinematic: {
    id: 'cinematic',
    label: 'AAA 影视',
    enablePostProcess: true,
    enableGTAO: true,
    enableBloom: true,
    envIntensityMultiplier: 1.08,
    materialEnhanceStrength: 1.0,
    shadowMapSize: 4096,
    maxDpr: 1.5,
    msaaSamples: 4,
    animateAmbientDetails: true,
    idleAmbientTickMs: 22,
  },
  high: {
    id: 'high',
    label: '高画质',
    enablePostProcess: true,
    enableGTAO: false,
    enableBloom: true,
    envIntensityMultiplier: 1.0,
    materialEnhanceStrength: 0.9,
    shadowMapSize: 2048,
    maxDpr: 1.25,
    msaaSamples: 2,
    animateAmbientDetails: true,
    idleAmbientTickMs: 42,
  },
  fast: {
    id: 'fast',
    label: '流畅',
    enablePostProcess: false,
    enableGTAO: false,
    enableBloom: false,
    envIntensityMultiplier: 0.82,
    materialEnhanceStrength: 0.45,
    shadowMapSize: 1024,
    maxDpr: 1.0,
    msaaSamples: 0,
    animateAmbientDetails: false,
    idleAmbientTickMs: 0,
  },
}

/**
 * 定制版 GTAOPass：在渲染深度/法线 GBuffer 时自动排除天空球、透明水体、全息光束、展厅透明底面、
 * 辅助线与标注精灵，避免出现脏灰噪斑或把透明水面当成不透明遮挡体。
 */
class SceneGTAOPass extends GTAOPass {
  private readonly skippedObjects: THREE.Object3D[] = []

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    deltaTime: number,
    maskActive: boolean
  ): void {
    this.skippedObjects.length = 0
    const visit = (obj: THREE.Object3D): void => {
      if (!obj.visible) return
      if (obj.userData?.skipAO === true || obj instanceof THREE.Sprite) {
        obj.visible = false
        this.skippedObjects.push(obj)
        return
      }
      if (obj instanceof THREE.Mesh) {
        const mat = obj.material
        const isTransparent = Array.isArray(mat)
          ? mat.some((m) => m.transparent && m.opacity < 0.95)
          : Boolean(mat && mat.transparent && mat.opacity < 0.95)
        if (isTransparent) {
          obj.visible = false
          this.skippedObjects.push(obj)
          return
        }
      }
      for (let i = 0; i < obj.children.length; i++) {
        visit(obj.children[i]!)
      }
    }
    visit(this.scene)
    try {
      super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive)
    } finally {
      for (let i = 0; i < this.skippedObjects.length; i++) {
        this.skippedObjects[i]!.visible = true
      }
      this.skippedObjects.length = 0
    }
  }
}

const CINEMATIC_OUTPUT_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uExposure: { value: 1.0 },
    uContrast: { value: 1.06 },
    uSaturation: { value: 1.07 },
    uVignette: { value: 0.14 },
    uSharpen: { value: 0.28 },
    uSplitTone: { value: 0.14 },
    uParticleMode: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uExposure;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uVignette;
    uniform float uSharpen;
    uniform float uSplitTone;
    uniform float uParticleMode;
    varying vec2 vUv;

    vec3 acesFilm(vec3 x) {
      const float a = 2.51;
      const float b = 0.03;
      const float c = 2.43;
      const float d = 0.59;
      const float e = 0.14;
      return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
    }

    vec3 linearToSrgb(vec3 c) {
      vec3 lo = c * 12.92;
      vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
      return mix(lo, hi, step(vec3(0.0031308), c));
    }

    vec3 sampleMapped(vec2 uv) {
      vec3 hdr = max(texture2D(tDiffuse, uv).rgb, vec3(0.0)) * uExposure;
      float peak = max(hdr.r, max(hdr.g, hdr.b));
      if (uParticleMode < 0.5 && peak > 1.25) {
        float roll = smoothstep(1.25, 4.0, peak) * 0.18;
        hdr = mix(hdr, vec3(peak * 1.01, peak * 0.99, peak * 0.95), roll);
      }
      return acesFilm(hdr);
    }

    void main() {
      vec2 texel = 1.0 / max(uResolution, vec2(1.0));
      vec3 center = sampleMapped(vUv);

      vec3 col = center;
      if (uSharpen > 0.001) {
        vec3 n = sampleMapped(vUv + vec2(0.0, texel.y));
        vec3 s = sampleMapped(vUv - vec2(0.0, texel.y));
        vec3 e = sampleMapped(vUv + vec2(texel.x, 0.0));
        vec3 w = sampleMapped(vUv - vec2(texel.x, 0.0));
        vec3 mn = min(center, min(min(n, s), min(e, w)));
        vec3 mx = max(center, max(max(n, s), max(e, w)));
        vec3 avg = (n + s + e + w) * 0.25;
        float localContrast = clamp(length(mx - mn), 0.0, 1.0);
        float weight = uSharpen * (1.0 - smoothstep(0.28, 0.72, localContrast));
        col = clamp(center + (center - avg) * weight, 0.0, 1.0);
      }

      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      if (uParticleMode < 0.5 && uSplitTone > 0.001) {
        vec3 shadowCool = vec3(0.95, 0.985, 1.055);
        vec3 highWarm = vec3(1.035, 1.008, 0.965);
        vec3 tint = mix(shadowCool, highWarm, smoothstep(0.14, 0.78, lum));
        col = mix(col, col * tint, uSplitTone);
      }

      col = clamp((col - 0.5) * uContrast + 0.5, 0.0, 1.0);
      float lum2 = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = clamp(mix(vec3(lum2), col, uSaturation), 0.0, 1.0);

      if (uVignette > 0.001) {
        vec2 d = vUv - 0.5;
        float dist2 = dot(d, d);
        float vig = 1.0 - smoothstep(0.18, 0.78, dist2) * uVignette;
        col *= vig;
      }

      gl_FragColor = vec4(linearToSrgb(clamp(col, 0.0, 1.0)), 1.0);
    }
  `,
}

export interface PostProcessRenderOptions {
  camera: THREE.Camera
  quality: RenderQualityPreset
  isParticle: boolean
  exposure: number
  cameraDistance: number
}

export class AAAPostProcessPipeline {
  private renderer: THREE.WebGLRenderer | null = null
  private scene: THREE.Scene | null = null
  private defaultCamera: THREE.Camera | null = null

  private composer: EffectComposer | null = null
  private renderPass: RenderPass | null = null
  private gtaoPass: SceneGTAOPass | null = null
  private bloomPass: UnrealBloomPass | null = null
  private outputPass: ShaderPass | null = null
  private renderTarget: THREE.WebGLRenderTarget | null = null
  private builtWithGTAO = false
  private builtSamples = 0
  private width = 1
  private height = 1
  private pixelRatio = 1

  /** 轻量绑定上下文：启动阶段零显存分配，直到真正启用高画质/AAA 才按需创建帧缓冲 */
  init(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    this.releaseGpuTargets()
    this.renderer = renderer
    this.scene = scene
    this.defaultCamera = camera
  }

  private ensureComposer(needGTAO: boolean, desiredSamples: number): boolean {
    if (!this.renderer || !this.scene || !this.defaultCamera) return false
    const capSamples = this.renderer.capabilities.isWebGL2
      ? Math.min(desiredSamples, this.renderer.capabilities.maxSamples || 0)
      : 0

    if (this.composer && this.builtWithGTAO === needGTAO && this.builtSamples === capSamples) {
      return true
    }

    this.releaseGpuTargets()
    const rt = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: capSamples,
      depthBuffer: true,
    })
    rt.texture.name = 'AAA.HDR.MSAA'
    this.renderTarget = rt

    const composer = new EffectComposer(this.renderer, rt)
    const renderPass = new RenderPass(this.scene, this.defaultCamera)
    composer.addPass(renderPass)

    let gtaoPass: SceneGTAOPass | null = null
    if (needGTAO) {
      gtaoPass = new SceneGTAOPass(this.scene, this.defaultCamera, 640, 360)
      gtaoPass.output = GTAOPass.OUTPUT.Default
      gtaoPass.blendIntensity = 0.72
      gtaoPass.updateGtaoMaterial({
        radius: 0.28,
        distanceExponent: 1.5,
        thickness: 3.5,
        scale: 1.05,
        samples: 12,
        distanceFallOff: 0.9,
        screenSpaceRadius: true,
      })
      gtaoPass.updatePdMaterial({
        lumaPhi: 10,
        depthPhi: 2,
        normalPhi: 3,
        radius: 7,
        radiusExponent: 2,
        rings: 2,
        samples: 12,
      })
      composer.addPass(gtaoPass)
    }

    const bloomPass = new UnrealBloomPass(new THREE.Vector2(640, 360), 0.22, 0.48, 1.08)
    const outputPass = new ShaderPass(CINEMATIC_OUTPUT_SHADER)
    composer.addPass(bloomPass)
    composer.addPass(outputPass)

    this.composer = composer
    this.renderPass = renderPass
    this.gtaoPass = gtaoPass
    this.bloomPass = bloomPass
    this.outputPass = outputPass
    this.builtWithGTAO = needGTAO
    this.builtSamples = capSamples

    this.applyComposerSize()
    return true
  }

  private applyComposerSize(): void {
    if (!this.composer) return
    this.composer.setPixelRatio(this.pixelRatio)
    this.composer.setSize(this.width, this.height)
    if (this.gtaoPass) {
      const aoW = Math.max(128, Math.round(this.width * this.pixelRatio * 0.72))
      const aoH = Math.max(128, Math.round(this.height * this.pixelRatio * 0.72))
      this.gtaoPass.setSize(aoW, aoH)
    }
    if (this.bloomPass) {
      this.bloomPass.setSize(
        Math.max(128, Math.round(this.width * this.pixelRatio * 0.5)),
        Math.max(128, Math.round(this.height * this.pixelRatio * 0.5))
      )
    }
    if (this.outputPass) {
      ;(this.outputPass.uniforms.uResolution.value as THREE.Vector2).set(
        this.width * this.pixelRatio,
        this.height * this.pixelRatio
      )
    }
  }

  resize(width: number, height: number, dpr: number): void {
    this.width = Math.max(1, Math.round(width))
    this.height = Math.max(1, Math.round(height))
    this.pixelRatio = Math.min(2, Math.max(1, dpr))
    this.applyComposerSize()
  }

  /** 切到「流畅」档时立即释放全部后处理显存缓冲，把 VRAM 还给系统 */
  releaseGpuTargets(): void {
    this.gtaoPass?.dispose()
    this.gtaoPass = null
    this.bloomPass?.dispose()
    this.bloomPass = null
    this.outputPass?.dispose()
    this.outputPass = null
    this.renderPass = null
    this.composer?.dispose()
    this.composer = null
    this.renderTarget?.dispose()
    this.renderTarget = null
    this.builtWithGTAO = false
    this.builtSamples = 0
  }

  render(opts: PostProcessRenderOptions): boolean {
    const profile = RENDER_QUALITY_PROFILES[opts.quality]
    if (!profile.enablePostProcess) {
      if (this.composer) this.releaseGpuTargets()
      return false
    }

    const wantGTAO = profile.enableGTAO
    if (!this.ensureComposer(wantGTAO, profile.msaaSamples)) return false
    if (!this.composer || !this.renderPass || !this.bloomPass || !this.outputPass) return false

    this.renderPass.camera = opts.camera

    if (this.gtaoPass) {
      const useGTAO = !opts.isParticle && opts.camera instanceof THREE.PerspectiveCamera
      this.gtaoPass.enabled = useGTAO
      if (useGTAO) {
        this.gtaoPass.camera = opts.camera
        const adaptiveThickness = Math.max(0.9, Math.min(18, opts.cameraDistance * 0.042))
        this.gtaoPass.updateGtaoMaterial({ thickness: adaptiveThickness })
      }
    }

    this.bloomPass.enabled = profile.enableBloom
    if (opts.isParticle) {
      this.bloomPass.threshold = 0.72
      this.bloomPass.strength = 0.42
      this.bloomPass.radius = 0.52
    } else {
      this.bloomPass.threshold = 1.08
      this.bloomPass.strength = 0.22
      this.bloomPass.radius = 0.46
    }

    const ou = this.outputPass.uniforms
    ou.uExposure.value = opts.exposure
    ou.uParticleMode.value = opts.isParticle ? 1.0 : 0.0
    ou.uContrast.value = opts.isParticle ? 1.03 : 1.06
    ou.uSaturation.value = opts.isParticle ? 1.04 : 1.08
    ou.uVignette.value = opts.isParticle ? 0.18 : 0.14
    ou.uSharpen.value = opts.quality === 'cinematic' ? 0.28 : 0.16
    ou.uSplitTone.value = opts.isParticle ? 0.0 : 0.15

    this.composer.render()
    return true
  }

  dispose(): void {
    this.releaseGpuTargets()
    this.renderer = null
    this.scene = null
    this.defaultCamera = null
  }
}
