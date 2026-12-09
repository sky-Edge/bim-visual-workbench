/**
 * 倾斜摄影 / 正射地形统一着色器注入器（压平 Flatten + 挖洞 Cutout + 色彩还原与明暗对比度调节）
 *
 * 设计要点：
 * - 统一挂在任意 Three.js 材质（MeshStandard / MeshPhysical / MeshBasic / MeshLambert / MeshPhong）的 onBeforeCompile；
 * - 最多支持 16 个多边形区域，每个区域最多 16 顶点，双顶点打包进 vec4[128]（总 uniform 向量仅 162，远低于 WebGL2 256 下限，且零浮点纹理依赖）；
 * - 顶点阶段计算世界坐标 `obWorldPos`，对 `flatten` 模式在多边形内及羽化带 `featherM` 内平滑插值 `y -> targetY`；
 * - 片元阶段对 `cutout` 模式在多边形内直接 `discard`；
 * - 同步注入 `uObliqueColorParams`（亮度、sRGB 感知对比度），让 3D Tiles / GeoTIFF / OBJ 全部零重载实时热调；
 * - 固定 `customProgramCacheKey`，同一图层所有瓦片共享同一份编译后 GPU 着色器。
 */

import * as THREE from 'three'
import type { FlattenCutoutZone } from '@bimvz/geo-oblique'

export const MAX_OBLIQUE_ZONES = 16
export const MAX_ZONE_VERTICES = 16
export const ZONE_VERT_PAIR_COUNT = (MAX_OBLIQUE_ZONES * MAX_ZONE_VERTICES) / 2 // 128

export interface ObliqueShaderUniforms {
  uObliqueZoneCount: { value: number }
  /** (mode: 0=cutout | 1=flatten, targetY, featherM, vertexCount) */
  uObliqueZoneMeta: { value: THREE.Vector4[] }
  /** (minX, minZ, maxX, maxZ) 用于 O(1) AABB 粗剔除 */
  uObliqueZoneBounds: { value: THREE.Vector4[] }
  /** 每区 8 个 vec4，共 128 个 vec4，每个 vec4 打包两个顶点 (x0, z0, x1, z1) */
  uObliqueZoneVerts: { value: THREE.Vector4[] }
  /** (brightness, contrast, opacity, 0) */
  uObliqueColorParams: { value: THREE.Vector4 }
}

export interface PackedObliqueZones {
  zoneCount: number
  meta: Float32Array
  bounds: Float32Array
  verts: Float32Array
}

/** 创建一组可供整个倾斜摄影图层所有瓦片材质共享的 Uniform 对象 */
export function createObliqueShaderUniforms(): ObliqueShaderUniforms {
  const meta: THREE.Vector4[] = []
  const bounds: THREE.Vector4[] = []
  const verts: THREE.Vector4[] = []

  for (let i = 0; i < MAX_OBLIQUE_ZONES; i++) {
    meta.push(new THREE.Vector4(0, 0, 0, 0))
    bounds.push(new THREE.Vector4(0, 0, 0, 0))
  }
  for (let i = 0; i < ZONE_VERT_PAIR_COUNT; i++) {
    verts.push(new THREE.Vector4(0, 0, 0, 0))
  }

  return {
    uObliqueZoneCount: { value: 0 },
    uObliqueZoneMeta: { value: meta },
    uObliqueZoneBounds: { value: bounds },
    uObliqueZoneVerts: { value: verts },
    uObliqueColorParams: { value: new THREE.Vector4(1, 1, 1, 0) },
  }
}

/**
 * 纯函数：把 FlattenCutoutZone[] 过滤并打包为紧凑浮点数组（便于单元测试与 Uniform 写入）。
 * - 自动过滤 disabled 或顶点数 < 3 的无效区；
 * - 超过 16 个区域截断至前 16 个；单区超过 16 顶点按等步长抽稀保留轮廓。
 */
export function packObliqueZones(zones: readonly FlattenCutoutZone[] | undefined): PackedObliqueZones {
  const meta = new Float32Array(MAX_OBLIQUE_ZONES * 4)
  const bounds = new Float32Array(MAX_OBLIQUE_ZONES * 4)
  const verts = new Float32Array(ZONE_VERT_PAIR_COUNT * 4)

  if (!zones || zones.length === 0) {
    return { zoneCount: 0, meta, bounds, verts }
  }

  let outIdx = 0
  for (let z = 0; z < zones.length && outIdx < MAX_OBLIQUE_ZONES; z++) {
    const zone = zones[z]
    if (!zone || !zone.enabled || !Array.isArray(zone.polygonXZ) || zone.polygonXZ.length < 3) {
      continue
    }

    // 过滤非法点并按需等步长抽稀至 MAX_ZONE_VERTICES
    const validPts: Array<[number, number]> = []
    for (const pt of zone.polygonXZ) {
      if (Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
        validPts.push([pt[0], pt[1]])
      }
    }
    if (validPts.length < 3) continue

    const sampled: Array<[number, number]> =
      validPts.length <= MAX_ZONE_VERTICES
        ? validPts
        : Array.from({ length: MAX_ZONE_VERTICES }, (_, k) => {
            const srcIdx = Math.floor((k * validPts.length) / MAX_ZONE_VERTICES)
            return validPts[srcIdx]!
          })

    let minX = Infinity
    let minZ = Infinity
    let maxX = -Infinity
    let maxZ = -Infinity

    const basePairOffset = outIdx * (MAX_ZONE_VERTICES / 2)
    for (let i = 0; i < sampled.length; i++) {
      const [px, pz] = sampled[i]!
      if (px < minX) minX = px
      if (px > maxX) maxX = px
      if (pz < minZ) minZ = pz
      if (pz > maxZ) maxZ = pz

      const pairIdx = basePairOffset + Math.floor(i / 2)
      const elemOffset = pairIdx * 4 + (i % 2 === 0 ? 0 : 2)
      verts[elemOffset] = px
      verts[elemOffset + 1] = pz
    }

    const modeNum = zone.mode === 'flatten' ? 1 : 0
    const targetY = Number.isFinite(zone.targetY) ? (zone.targetY as number) : 0
    const featherM = Number.isFinite(zone.featherM) ? Math.max(0, zone.featherM as number) : 0

    meta[outIdx * 4 + 0] = modeNum
    meta[outIdx * 4 + 1] = targetY
    meta[outIdx * 4 + 2] = featherM
    meta[outIdx * 4 + 3] = sampled.length

    bounds[outIdx * 4 + 0] = minX
    bounds[outIdx * 4 + 1] = minZ
    bounds[outIdx * 4 + 2] = maxX
    bounds[outIdx * 4 + 3] = maxZ

    outIdx++
  }

  return { zoneCount: outIdx, meta, bounds, verts }
}

/** 将最新多边形区域与色彩参数热写入共享 Uniform（零着色器重编） */
export function updateObliqueShaderUniforms(
  uniforms: ObliqueShaderUniforms,
  params: {
    zones?: readonly FlattenCutoutZone[]
    brightness?: number
    contrast?: number
    opacity?: number
  }
): void {
  const packed = packObliqueZones(params.zones)
  uniforms.uObliqueZoneCount.value = packed.zoneCount

  for (let i = 0; i < MAX_OBLIQUE_ZONES; i++) {
    const off = i * 4
    uniforms.uObliqueZoneMeta.value[i]!.set(
      packed.meta[off]!,
      packed.meta[off + 1]!,
      packed.meta[off + 2]!,
      packed.meta[off + 3]!
    )
    uniforms.uObliqueZoneBounds.value[i]!.set(
      packed.bounds[off]!,
      packed.bounds[off + 1]!,
      packed.bounds[off + 2]!,
      packed.bounds[off + 3]!
    )
  }

  for (let i = 0; i < ZONE_VERT_PAIR_COUNT; i++) {
    const off = i * 4
    uniforms.uObliqueZoneVerts.value[i]!.set(
      packed.verts[off]!,
      packed.verts[off + 1]!,
      packed.verts[off + 2]!,
      packed.verts[off + 3]!
    )
  }

  const brightness = Number.isFinite(params.brightness) ? Math.max(0.05, Math.min(4, params.brightness as number)) : 1
  const contrast = Number.isFinite(params.contrast) ? Math.max(0.05, Math.min(4, params.contrast as number)) : 1
  const opacity = Number.isFinite(params.opacity) ? Math.max(0, Math.min(1, params.opacity as number)) : 1
  uniforms.uObliqueColorParams.value.set(brightness, contrast, opacity, 0)
}

const OBLIQUE_SHARED_GLSL = /* glsl */ `
uniform int uObliqueZoneCount;
uniform vec4 uObliqueZoneMeta[${MAX_OBLIQUE_ZONES}];
uniform vec4 uObliqueZoneBounds[${MAX_OBLIQUE_ZONES}];
uniform vec4 uObliqueZoneVerts[${ZONE_VERT_PAIR_COUNT}];
uniform vec4 uObliqueColorParams;
varying vec3 vObliqueWorldPos;

vec2 obGetVert(int zoneIdx, int vertIdx) {
  int halfIdx = vertIdx / 2;
  int pairIdx = zoneIdx * ${MAX_ZONE_VERTICES / 2} + halfIdx;
  vec4 packed = uObliqueZoneVerts[pairIdx];
  return (vertIdx - halfIdx * 2 == 0) ? packed.xy : packed.zw;
}

bool obPointInPoly(vec2 p, int zoneIdx, int count) {
  bool inside = false;
  vec2 prev = obGetVert(zoneIdx, count - 1);
  for (int i = 0; i < ${MAX_ZONE_VERTICES}; i++) {
    if (i >= count) break;
    vec2 curr = obGetVert(zoneIdx, i);
    bool cond = ((curr.y > p.y) != (prev.y > p.y));
    if (cond) {
      float denom = prev.y - curr.y;
      if (abs(denom) > 1e-8) {
        float xInt = (prev.x - curr.x) * (p.y - curr.y) / denom + curr.x;
        if (p.x < xInt) inside = !inside;
      }
    }
    prev = curr;
  }
  return inside;
}

float obDistToPolyEdge(vec2 p, int zoneIdx, int count) {
  float minDist = 1e9;
  vec2 prev = obGetVert(zoneIdx, count - 1);
  for (int i = 0; i < ${MAX_ZONE_VERTICES}; i++) {
    if (i >= count) break;
    vec2 curr = obGetVert(zoneIdx, i);
    vec2 e = curr - prev;
    float lenSq = dot(e, e);
    float t = lenSq > 1e-10 ? clamp(dot(p - prev, e) / lenSq, 0.0, 1.0) : 0.0;
    vec2 proj = prev + e * t;
    minDist = min(minDist, length(p - proj));
    prev = curr;
  }
  return minDist;
}
`

const VERTEX_PROJECT_REPLACEMENT = /* glsl */ `
vec4 obWorldPos = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  obWorldPos = batchingMatrix * obWorldPos;
#endif
#ifdef USE_INSTANCING
  obWorldPos = instanceMatrix * obWorldPos;
#endif
obWorldPos = modelMatrix * obWorldPos;

if (uObliqueZoneCount > 0) {
  vec2 obP = obWorldPos.xz;
  for (int zi = 0; zi < ${MAX_OBLIQUE_ZONES}; zi++) {
    if (zi >= uObliqueZoneCount) break;
    vec4 meta = uObliqueZoneMeta[zi];
    if (meta.x > 0.5) {
      float feather = max(0.0, meta.z);
      vec4 b = uObliqueZoneBounds[zi];
      if (obP.x >= b.x - feather && obP.x <= b.z + feather &&
          obP.y >= b.y - feather && obP.y <= b.w + feather) {
        int vc = int(meta.w + 0.5);
        if (vc >= 3) {
          float w = 0.0;
          if (obPointInPoly(obP, zi, vc)) {
            w = 1.0;
          } else if (feather > 1e-4) {
            float d = obDistToPolyEdge(obP, zi, vc);
            if (d < feather) {
              float t = clamp(1.0 - d / feather, 0.0, 1.0);
              w = t * t * (3.0 - 2.0 * t);
            }
          }
          if (w > 0.0) {
            obWorldPos.y = mix(obWorldPos.y, meta.y, w);
          }
        }
      }
    }
  }
}

vObliqueWorldPos = obWorldPos.xyz;
vec4 mvPosition = viewMatrix * obWorldPos;
gl_Position = projectionMatrix * mvPosition;
`

const FRAGMENT_CUTOUT_APPEND = /* glsl */ `
#include <clipping_planes_fragment>
if (uObliqueZoneCount > 0) {
  vec2 obFragP = vObliqueWorldPos.xz;
  for (int zi = 0; zi < ${MAX_OBLIQUE_ZONES}; zi++) {
    if (zi >= uObliqueZoneCount) break;
    vec4 meta = uObliqueZoneMeta[zi];
    if (meta.x < 0.5) {
      vec4 b = uObliqueZoneBounds[zi];
      if (obFragP.x >= b.x && obFragP.x <= b.z &&
          obFragP.y >= b.y && obFragP.y <= b.w) {
        int vc = int(meta.w + 0.5);
        if (vc >= 3 && obPointInPoly(obFragP, zi, vc)) {
          discard;
        }
      }
    }
  }
}
`

const FRAGMENT_COLOR_APPEND = /* glsl */ `
#include <opaque_fragment>
{
  float obBright = uObliqueColorParams.x;
  float obContrast = uObliqueColorParams.y;
  vec3 obCol = max(gl_FragColor.rgb * obBright, vec3(0.0));
  if (abs(obContrast - 1.0) > 0.001) {
    vec3 obSrgb = pow(max(obCol, vec3(0.0)), vec3(1.0 / 2.2));
    obSrgb = clamp((obSrgb - 0.5) * obContrast + 0.5, 0.0, 1.0);
    obCol = pow(obSrgb, vec3(2.2));
  }
  gl_FragColor.rgb = obCol;
}
`

const OBLIQUE_PATCH_KEY = '__obliqueShaderPatched'

export interface ObliqueMaterialStyle {
  opacity: number
  bypassToneMapping: boolean
  /** 若材质原本带透明通道（如 GeoTIFF NoData alpha），保持 transparent = true */
  preserveAlpha?: boolean
}

/**
 * 给倾斜摄影网格材质注入压平/挖洞与明暗对比度着色器（幂等，重复调用仅热更新标量属性）。
 */
export function patchObliqueMaterial(
  mat: THREE.Material,
  uniforms: ObliqueShaderUniforms,
  style: ObliqueMaterialStyle
): void {
  const ud = mat.userData as Record<string, unknown>

  // 记录材质原始透明态，避免 opacity 恢复 1 时把带透明黑边的 GeoTIFF 误关掉透明
  if (typeof ud.__obliqueOrigTransparent !== 'boolean') {
    ud.__obliqueOrigTransparent = mat.transparent
  }
  if (typeof ud.__obliqueOrigOpacity !== 'number') {
    ud.__obliqueOrigOpacity = mat.opacity
  }

  applyObliqueMaterialStyle(mat, style)

  if (ud[OBLIQUE_PATCH_KEY] === true && ud.__obliqueUniforms === uniforms) {
    return
  }

  ud[OBLIQUE_PATCH_KEY] = true
  ud.__obliqueUniforms = uniforms

  const prevOnBeforeCompile = mat.onBeforeCompile
  const prevCacheKey = typeof mat.customProgramCacheKey === 'function' ? mat.customProgramCacheKey.bind(mat) : null

  mat.onBeforeCompile = (shader, renderer) => {
    if (prevOnBeforeCompile) {
      prevOnBeforeCompile.call(mat, shader, renderer)
    }
    shader.uniforms.uObliqueZoneCount = uniforms.uObliqueZoneCount
    shader.uniforms.uObliqueZoneMeta = uniforms.uObliqueZoneMeta
    shader.uniforms.uObliqueZoneBounds = uniforms.uObliqueZoneBounds
    shader.uniforms.uObliqueZoneVerts = uniforms.uObliqueZoneVerts
    shader.uniforms.uObliqueColorParams = uniforms.uObliqueColorParams

    if (!shader.vertexShader.includes('vObliqueWorldPos')) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${OBLIQUE_SHARED_GLSL}`)
        .replace('#include <project_vertex>', VERTEX_PROJECT_REPLACEMENT)
    }

    if (!shader.fragmentShader.includes('vObliqueWorldPos')) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${OBLIQUE_SHARED_GLSL}`)
        .replace('#include <clipping_planes_fragment>', FRAGMENT_CUTOUT_APPEND)
        .replace('#include <opaque_fragment>', FRAGMENT_COLOR_APPEND)
    }
  }

  mat.customProgramCacheKey = () => {
    const base = prevCacheKey ? prevCacheKey() : ''
    return base ? `${base}|oblique-terrain-v1` : 'oblique-terrain-v1'
  }

  mat.needsUpdate = true
}

/** 仅热更新材质的透明/色调映射属性（不触发着色器重编译） */
export function applyObliqueMaterialStyle(mat: THREE.Material, style: ObliqueMaterialStyle): void {
  const ud = mat.userData as Record<string, unknown>
  const origTransparent = ud.__obliqueOrigTransparent === true
  const origOpacity = typeof ud.__obliqueOrigOpacity === 'number' ? ud.__obliqueOrigOpacity : 1

  const clampedOpacity = Math.max(0, Math.min(1, Number.isFinite(style.opacity) ? style.opacity : 1))
  const finalOpacity = origOpacity * clampedOpacity
  const nextTransparent = Boolean(style.preserveAlpha) || origTransparent || finalOpacity < 0.995
  const nextToneMapped = !style.bypassToneMapping

  mat.opacity = finalOpacity
  if (mat.transparent !== nextTransparent) {
    mat.transparent = nextTransparent
    mat.needsUpdate = true
  }
  if (mat.toneMapped !== nextToneMapped) {
    mat.toneMapped = nextToneMapped
    mat.needsUpdate = true
  }
  // 保持深度写入：透明黑边由 alphaTest 或 discard 处理，避免大地形半透明穿插闪烁
  if (!origTransparent && !style.preserveAlpha) {
    mat.depthWrite = finalOpacity >= 0.995
  }
}

const OBLIQUE_TEX_FILTERED_KEY = '__obliqueTexFiltered'

/**
 * 在倾斜摄影网格（3D Tiles / OBJ / GLB）首次上传 WebGL 前开启三线性 Mipmap 与各向异性过滤。
 * 大疆智图导出的 glTF sampler 默认关闭 Mipmap (LINEAR=9729) 且 anisotropy=1，
 * 补充过滤可显著消除中远距离与斜视路面时的纹理锯齿与拖糊。
 *
 * 注意：需在纹理首次渲染上传 GPU 前调用，避免 WebGL2 texStorage2D 单层不可变纹理冲突。
 */
export function enhanceObliqueObjectTextures(root: THREE.Object3D, maxAnisotropy = 16): void {
  const targetAniso = Math.max(1, Math.min(16, Number.isFinite(maxAnisotropy) ? Math.round(maxAnisotropy) : 16))
  const seen = new Set<THREE.Texture>()

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
    for (const mat of mats) {
      if (!mat) continue
      for (const val of Object.values(mat)) {
        if (!(val instanceof THREE.Texture) || seen.has(val)) continue
        seen.add(val)

        const texUd = (val.userData ?? (val.userData = {})) as Record<string, unknown>
        if (texUd[OBLIQUE_TEX_FILTERED_KEY] === true) {
          if (val.anisotropy < targetAniso) {
            val.anisotropy = targetAniso
          }
          continue
        }
        texUd[OBLIQUE_TEX_FILTERED_KEY] = true

        let changed = false
        if (!('isCompressedTexture' in val && (val as { isCompressedTexture?: boolean }).isCompressedTexture)) {
          if (val.minFilter === THREE.LinearFilter || val.minFilter === THREE.NearestFilter) {
            val.minFilter = THREE.LinearMipmapLinearFilter
            val.generateMipmaps = true
            changed = true
          }
        }
        if (val.anisotropy < targetAniso) {
          val.anisotropy = targetAniso
          changed = true
        }
        if (changed) {
          val.needsUpdate = true
        }
      }
    }
  })
}

/** 递归给整个倾斜摄影子树（Tile / Mesh / Group）挂载着色器、豁免 GTAO 并应用画面参数 */
export function applyObliqueObjectStyle(
  root: THREE.Object3D,
  uniforms: ObliqueShaderUniforms,
  style: ObliqueMaterialStyle
): void {
  root.userData.skipAO = true
  root.traverse((obj) => {
    obj.userData.skipAO = true
    if (obj instanceof THREE.Mesh) {
      // 倾斜摄影接收阴影但不投射硬阴影，避免覆盖大片模型并提升性能
      obj.castShadow = false
      obj.receiveShadow = true
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
      for (const m of mats) {
        if (m) patchObliqueMaterial(m, uniforms, style)
      }
    }
  })
}

/** 释放子树下所有几何体、材质及纹理资源，防止显存泄漏 */
export function disposeObjectSubtree(root: THREE.Object3D): void {
  const disposedGeos = new Set<THREE.BufferGeometry>()
  const disposedMats = new Set<THREE.Material>()
  const disposedTexs = new Set<THREE.Texture>()

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
      const geo = obj.geometry
      if (geo && !disposedGeos.has(geo)) {
        disposedGeos.add(geo)
        geo.dispose()
      }
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
      for (const mat of mats) {
        if (!mat || disposedMats.has(mat)) continue
        disposedMats.add(mat)
        for (const val of Object.values(mat)) {
          if (val instanceof THREE.Texture && !disposedTexs.has(val)) {
            disposedTexs.add(val)
            val.dispose()
          }
        }
        mat.dispose()
      }
    }
  })
}
