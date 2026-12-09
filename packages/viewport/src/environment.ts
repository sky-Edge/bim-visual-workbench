/**
 * 程序化 HDR 物理环境光（IBL / PMREM）生成器。
 *
 * 为所有 PBR 材质（钢混组合梁、60kg/m 钢轨、接触网镀锌钢柱、支座、工程机械烤漆、嘉善塘水体、
 * 清水混凝土与沥青路面）提供真实的天空散射漫反射辐照度与 HDR 太阳/云层镜面高光反射：
 * - 零外部 HDRI 文件依赖，离线与高分辨率出图完全一致；
 * - 仅在氛围或渲染模式变化时重烘焙 PMREM（单次 < 3ms），常规帧 0 开销。
 */

import * as THREE from 'three'
import type { AtmosphereState, ColorRGB, Vec3 } from './contract'
import type { SandtableVisualMode } from './sandtable'

export interface EnvironmentInputs {
  atmosphere: AtmosphereState
  visualMode: SandtableVisualMode
  technical: boolean
}

/** 归一化太阳方向（兼容零向量兜底） */
export function normalizeSunDirection(dir: Vec3): Vec3 {
  const len = Math.hypot(dir[0], dir[1], dir[2])
  if (!Number.isFinite(len) || len < 1e-4) return [0.42, 0.72, 0.55]
  return [dir[0] / len, dir[1] / len, dir[2] / len]
}

/** 生成环境贴图缓存签名（纯函数，可用于单测） */
export function computeEnvironmentSignature(input: EnvironmentInputs): string {
  if (input.technical) return 'technical:off'
  if (input.visualMode === 'particle') return 'particle:cyber-ibl'
  const a = input.atmosphere
  const q = (n: number): number => Math.round(n * 50)
  const sd = normalizeSunDirection(a.sunDir)
  return [
    'real',
    a.id,
    a.skyTop.map(q).join(','),
    a.skyHorizon.map(q).join(','),
    a.skyGround.map(q).join(','),
    sd.map((v) => Math.round(v * 20)).join(','),
    a.sunColor.map(q).join(','),
    q(a.sunIntensity),
    q(a.ambientIntensity),
  ].join('|')
}

const IBL_SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const IBL_SKY_FRAG = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunPower;
uniform float uParticle;
varying vec3 vDir;

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

void main() {
  vec3 dir = normalize(vDir);
  float h = dir.y;

  if (uParticle > 0.5) {
    // 粒子科技深海青蓝棚拍反射环境：冷暗苍穹 + 柔和青色天际光带 + 双侧科技高光条
    vec3 col = mix(vec3(0.012, 0.045, 0.10), vec3(0.005, 0.018, 0.045), smoothstep(0.0, 0.7, abs(h)));
    float rimBand = exp(-abs(h - 0.12) * 7.0);
    col += vec3(0.14, 0.68, 1.15) * rimBand * 1.4;
    float topStrip = smoothstep(0.55, 0.85, h) * (0.45 + 0.55 * sin(atan(dir.z, dir.x) * 2.0));
    col += vec3(0.22, 0.85, 1.35) * topStrip * 1.15;
    float warmAccent = pow(max(0.0, dot(dir, normalize(vec3(-0.6, 0.35, 0.7)))), 14.0);
    col += vec3(0.45, 0.92, 1.4) * warmAccent * 1.6;
    gl_FragColor = vec4(col, 1.0);
    return;
  }

  // 物理写实 HDR 穹顶：瑞利天空 + 地平线大气暖霾 + 柔云亮斑 + 高动态太阳圆盘
  vec3 skyCol;
  if (h >= 0.0) {
    skyCol = mix(uHorizon * 1.18, uTop * 1.08, pow(h, 0.52));
    // 云层高光补丁（给金属和路面提供自然的明暗反射层次，消除塑料感）
    vec2 cloudUv = dir.xz / (h + 0.22) * 1.15;
    float c1 = noise2(cloudUv * 1.4 + vec2(1.7, 3.1));
    float c2 = noise2(cloudUv * 2.9 - vec2(4.2, 1.3));
    float clouds = smoothstep(0.42, 0.78, c1 * 0.65 + c2 * 0.35) * smoothstep(0.04, 0.35, h);
    vec3 cloudLit = mix(uHorizon * 1.25, uSunColor * 1.75, 0.45);
    skyCol = mix(skyCol, cloudLit, clouds * 0.42);
  } else {
    // 地面漫反射回弹（给箱梁底面与墩柱阴影面提供柔和自然的环境反光，不再死黑）
    vec3 warmBounce = mix(uGround * 1.15, uHorizon * 0.52, 0.38);
    skyCol = mix(uHorizon * 0.78, warmBounce, pow(-h, 0.45));
  }

  // 米氏前向散射光晕 + 太阳高动态 HDR 能量核心（让钢梁/钢轨/水面迸发真实高光）
  float sunDot = max(0.0, dot(dir, normalize(uSunDir)));
  float mieWide = pow(sunDot, 5.0) * 0.55;
  float mieCore = pow(sunDot, 42.0) * 2.4;
  float sunDisc = smoothstep(0.992, 0.9985, sunDot) * 16.0;
  skyCol += uSunColor * (mieWide + mieCore + sunDisc) * uSunPower;

  // 对侧天空冷色柔补光（三点布光思路，增强 3D 体积雕塑性）
  vec3 oppositeDir = normalize(vec3(-uSunDir.x, 0.42, -uSunDir.z));
  float rimBounce = pow(max(0.0, dot(dir, oppositeDir)), 4.0);
  skyCol += mix(uTop, vec3(0.45, 0.68, 0.98), 0.5) * rimBounce * 0.35;

  gl_FragColor = vec4(max(skyCol, vec3(0.0)), 1.0);
}
`

export class ProceduralEnvironmentRig {
  private pmrem: THREE.PMREMGenerator | null = null
  private envScene: THREE.Scene | null = null
  private envSkyMat: THREE.ShaderMaterial | null = null
  private envSkyGeo: THREE.SphereGeometry | null = null
  private envTarget: THREE.WebGLRenderTarget | null = null
  private lastSig = ''

  init(renderer: THREE.WebGLRenderer): void {
    this.dispose()
    this.pmrem = new THREE.PMREMGenerator(renderer)
    this.pmrem.compileEquirectangularShader()

    const envScene = new THREE.Scene()
    const geo = new THREE.SphereGeometry(40, 32, 24)
    const mat = new THREE.ShaderMaterial({
      vertexShader: IBL_SKY_VERT,
      fragmentShader: IBL_SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        uTop: { value: new THREE.Vector3(0.12, 0.30, 0.56) },
        uHorizon: { value: new THREE.Vector3(0.62, 0.74, 0.86) },
        uGround: { value: new THREE.Vector3(0.28, 0.27, 0.25) },
        uSunDir: { value: new THREE.Vector3(0.42, 0.72, 0.55) },
        uSunColor: { value: new THREE.Vector3(1.0, 0.96, 0.88) },
        uSunPower: { value: 1.0 },
        uParticle: { value: 0.0 },
      },
    })
    const dome = new THREE.Mesh(geo, mat)
    envScene.add(dome)

    this.envScene = envScene
    this.envSkyGeo = geo
    this.envSkyMat = mat
    this.lastSig = ''
  }

  /** 根据当前氛围与画面模式更新场景 HDR IBL 贴图；参数未变时零开销跳过 */
  sync(scene: THREE.Scene, input: EnvironmentInputs, intensityMultiplier = 1.0): void {
    const sig = computeEnvironmentSignature(input)
    if (sig === 'technical:off') {
      if (this.lastSig !== sig) {
        scene.environment = null
        this.lastSig = sig
      }
      return
    }

    if (this.lastSig !== sig && this.pmrem && this.envScene && this.envSkyMat) {
      const a = input.atmosphere
      const u = this.envSkyMat.uniforms
      const isParticle = input.visualMode === 'particle'
      u.uParticle.value = isParticle ? 1.0 : 0.0
      if (!isParticle) {
        const sd = normalizeSunDirection(a.sunDir)
        const setRgb = (v: THREE.Vector3, c: ColorRGB): void => {
          v.set(c[0], c[1], c[2])
        }
        setRgb(u.uTop.value as THREE.Vector3, a.skyTop)
        setRgb(u.uHorizon.value as THREE.Vector3, a.skyHorizon)
        setRgb(u.uGround.value as THREE.Vector3, a.skyGround)
        ;(u.uSunDir.value as THREE.Vector3).set(sd[0], sd[1], sd[2])
        setRgb(u.uSunColor.value as THREE.Vector3, a.sunColor)
        // 夜景大幅压低太阳圆盘能量，白昼/黄昏保留强烈 HDR 高光反射
        const skyLum = a.skyTop[0] * 0.3 + a.skyTop[1] * 0.55 + a.skyTop[2] * 0.15
        const isNight = skyLum < 0.06
        u.uSunPower.value = isNight ? Math.min(0.45, a.sunIntensity * 0.35) : Math.max(0.45, Math.min(1.65, a.sunIntensity * 0.56))
      }

      const nextTarget = this.pmrem.fromScene(this.envScene, 0.025, 0.1, 100)
      this.envTarget?.dispose()
      this.envTarget = nextTarget
      scene.environment = nextTarget.texture
      this.lastSig = sig
    }

    if (scene.environment) {
      const baseEnv =
        input.visualMode === 'particle'
          ? 0.92
          : Math.max(0.45, Math.min(1.35, 0.72 + input.atmosphere.ambientIntensity * 0.55))
      scene.environmentIntensity = baseEnv * intensityMultiplier
    }
  }

  dispose(): void {
    this.envTarget?.dispose()
    this.envTarget = null
    this.envSkyGeo?.dispose()
    this.envSkyGeo = null
    this.envSkyMat?.dispose()
    this.envSkyMat = null
    this.envScene = null
    this.pmrem?.dispose()
    this.pmrem = null
    this.lastSig = ''
  }
}
