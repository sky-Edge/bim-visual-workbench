/**
 * 天空穹顶：一个反向渲染的大球，用三段颜色做垂直渐变。
 * 不用 HDRI，不联网，安装包不加素材体积。
 */

import * as THREE from 'three'
import type { ColorRGB } from './contract'

const VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`

const FRAG = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uGround;
varying vec3 vWorld;

void main() {
  float h = normalize(vWorld).y;
  vec3 col;
  if (h > 0.0) {
    col = mix(uHorizon, uTop, pow(h, 0.55));
  } else {
    col = mix(uHorizon, uGround, pow(-h, 0.55));
  }
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`

export interface SkyDome {
  mesh: THREE.Mesh
  setColors(top: ColorRGB, horizon: ColorRGB, ground: ColorRGB): void
  dispose(): void
}

export function createSkyDome(radius = 2400): SkyDome {
  const geo = new THREE.SphereGeometry(radius, 32, 24)
  const uniforms = {
    uTop: { value: new THREE.Vector3(0.2, 0.35, 0.55) },
    uHorizon: { value: new THREE.Vector3(0.72, 0.8, 0.88) },
    uGround: { value: new THREE.Vector3(0.16, 0.18, 0.2) },
  }
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = '天空'
  mesh.frustumCulled = false
  mesh.renderOrder = -1000

  return {
    mesh,
    setColors(top, horizon, ground) {
      uniforms.uTop.value.set(top[0], top[1], top[2])
      uniforms.uHorizon.value.set(horizon[0], horizon[1], horizon[2])
      uniforms.uGround.value.set(ground[0], ground[1], ground[2])
    },
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
}
