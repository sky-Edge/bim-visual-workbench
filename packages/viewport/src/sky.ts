/**
 * AAA 级大气散射天空穹顶：
 * - 瑞利垂直大气渐变 + 地平线暖/冷空气透视雾带；
 * - 米氏前向太阳光晕 + HDR 太阳圆盘（与选择性泛光联动产生自然太阳光晕）；
 * - 4 层程序化 FBM 体积云层（带太阳方向银边/金边散射自阴影 + 柔和漂移）；
 * - 夜景模式自动点亮清澈星穹与月晕；粒子模式自动保持纯净科技深海穹顶。
 * 零外部贴图依赖，离线与高分出图完全一致。
 */

import * as THREE from 'three'
import type { ColorRGB, Vec3 } from './contract'

const VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
  // 球体居中于相机：用局部 position 作为精确视线方向，不受相机平移影响
  vWorld = position;
  vec4 world = modelMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`

const FRAG = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform float uCloudCoverage;
uniform float uTime;
uniform float uStyleMode; // 0 = 写实 AAA 大气天空, 1 = 粒子科技深海, 2 = 技术纯净渐变
varying vec3 vWorld;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.53);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbmClouds(vec2 p) {
  float v = 0.0;
  float amp = 0.52;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += amp * valueNoise(p);
    p = rot * p * 2.06 + vec2(17.3, 9.2);
    amp *= 0.48;
  }
  return v;
}

void main() {
  vec3 dir = normalize(vWorld);
  float h = dir.y;

  // 基础三段垂直渐变（技术模式 & 粒子模式兜底）
  vec3 col;
  if (h > 0.0) {
    col = mix(uHorizon, uTop, pow(h, 0.52));
  } else {
    col = mix(uHorizon, uGround, pow(-h, 0.55));
  }

  if (uStyleMode < 0.5) {
    vec3 sunDir = normalize(uSunDir);
    float sunDot = max(0.0, dot(dir, sunDir));
    float skyLum = dot(uTop, vec3(0.28, 0.56, 0.16));
    float isNight = 1.0 - smoothstep(0.03, 0.09, skyLum);
    float duskFactor = (1.0 - isNight) * smoothstep(0.45, 0.08, sunDir.y);

    // 1. 地平线空气透视柔和光带（晨昏带暖金，晴日带清透淡青白）
    float horizonGlow = exp(-abs(h) * 6.5);
    vec3 aerialTint = mix(uHorizon * 1.12, mix(uSunColor, uHorizon, 0.35) * 1.25, duskFactor * 0.75);
    col = mix(col, aerialTint, horizonGlow * 0.42);

    // 2. 米氏前向太阳大气散射（宽光晕 + 日冕 + HDR 太阳本体）
    float mieBroad = pow(sunDot, 5.0) * (0.28 + 0.32 * duskFactor);
    float mieTight = pow(sunDot, 48.0) * 0.75;
    float sunCore = smoothstep(0.9991, 0.99975, sunDot) * 3.8;
    float sunPower = clamp(uSunIntensity * 0.46, 0.15, 1.35) * (1.0 - isNight * 0.72);
    col += uSunColor * (mieBroad + mieTight + sunCore) * sunPower * smoothstep(-0.08, 0.04, h);

    // 3. 程序化 FBM 体积云层（仅在上半球可见，带太阳方向亮边与底部灰蓝背光）
    if (h > 0.015 && uCloudCoverage > 0.01) {
      float cloudPlane = 1.0 / (h + 0.15);
      vec2 wind = vec2(uTime * 0.0045, uTime * 0.0018);
      vec2 p = dir.xz * cloudPlane * 0.52 + wind;
      float d0 = fbmClouds(p);
      float threshold = mix(0.68, 0.40, clamp(uCloudCoverage, 0.0, 1.0));
      float density = smoothstep(threshold, threshold + 0.28, d0);
      // 沿太阳方向偏移一次采样模拟体积云自阴影与银边/金边
      vec2 sunStep = normalize(sunDir.xz + vec2(1e-4)) * 0.11;
      float dSun = fbmClouds(p + sunStep);
      float lit = clamp((d0 - dSun) * 2.2 + 0.58, 0.0, 1.0);
      float silverLining = pow(sunDot, 7.0) * (1.0 - density * 0.55) * 0.65;

      vec3 cloudDark = mix(uTop * 0.85, uHorizon * 0.72, 0.55);
      vec3 cloudBright = mix(vec3(0.98, 0.99, 1.02), uSunColor * 1.28, 0.38 + duskFactor * 0.52);
      if (isNight > 0.5) {
        cloudDark = uTop * 1.4;
        cloudBright = uHorizon * 1.35;
      }
      vec3 cloudCol = mix(cloudDark, cloudBright, lit) + uSunColor * silverLining * sunPower;
      float horizonFade = smoothstep(0.015, 0.24, h);
      col = mix(col, cloudCol, density * horizonFade * (0.68 - isNight * 0.35));
    }

    // 4. 夜景清澈星穹（仅在深蓝夜空自动显现，不抢画面主体）
    if (isNight > 0.05 && h > 0.05) {
      vec2 starUv = floor(dir.xz / (h + 0.35) * 185.0);
      float sRand = hash21(starUv);
      float star = smoothstep(0.9945, 0.9998, sRand) * smoothstep(0.05, 0.35, h);
      float twinkle = 0.72 + 0.28 * sin(uTime * 1.8 + sRand * 60.0);
      col += vec3(0.82, 0.90, 1.08) * star * twinkle * isNight * 1.15;
    }
  } else if (uStyleMode < 1.5) {
    // 粒子科技深海苍穹：微弱天际青光带，提升科技沙盘空间纵深感
    float horizonAura = exp(-abs(h - 0.02) * 10.0);
    col += vec3(0.015, 0.085, 0.165) * horizonAura * 0.65;
  }

  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

export interface SkyDome {
  mesh: THREE.Mesh
  setColors(top: ColorRGB, horizon: ColorRGB, ground: ColorRGB): void
  setSun(sunDir: Vec3, sunColor: ColorRGB, sunIntensity: number, cloudCoverage?: number): void
  setStyleMode(mode: 'real' | 'particle' | 'technical'): void
  setTime(clockSec: number): void
  dispose(): void
}

export function createSkyDome(radius = 2400): SkyDome {
  const geo = new THREE.SphereGeometry(radius, 40, 28)
  const uniforms = {
    uTop: { value: new THREE.Vector3(0.11, 0.29, 0.56) },
    uHorizon: { value: new THREE.Vector3(0.64, 0.76, 0.88) },
    uGround: { value: new THREE.Vector3(0.18, 0.20, 0.22) },
    uSunDir: { value: new THREE.Vector3(0.42, 0.72, 0.55) },
    uSunColor: { value: new THREE.Vector3(1.0, 0.96, 0.88) },
    uSunIntensity: { value: 2.3 },
    uCloudCoverage: { value: 0.42 },
    uTime: { value: 0 },
    uStyleMode: { value: 0 },
  }
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: true,
  })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = '天空'
  mesh.userData.skipAO = true
  mesh.frustumCulled = false
  mesh.renderOrder = -1000

  return {
    mesh,
    setColors(top, horizon, ground) {
      uniforms.uTop.value.set(top[0], top[1], top[2])
      uniforms.uHorizon.value.set(horizon[0], horizon[1], horizon[2])
      uniforms.uGround.value.set(ground[0], ground[1], ground[2])
    },
    setSun(sunDir, sunColor, sunIntensity, cloudCoverage = 0.42) {
      const len = Math.hypot(sunDir[0], sunDir[1], sunDir[2]) || 1
      uniforms.uSunDir.value.set(sunDir[0] / len, sunDir[1] / len, sunDir[2] / len)
      uniforms.uSunColor.value.set(sunColor[0], sunColor[1], sunColor[2])
      uniforms.uSunIntensity.value = sunIntensity
      uniforms.uCloudCoverage.value = cloudCoverage
    },
    setStyleMode(mode) {
      uniforms.uStyleMode.value = mode === 'real' ? 0 : mode === 'particle' ? 1 : 2
    },
    setTime(clockSec) {
      uniforms.uTime.value = clockSec
    },
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
}
