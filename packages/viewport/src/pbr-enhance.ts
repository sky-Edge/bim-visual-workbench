/**
 * AAA 级物理材质着色器增强（基于 Three.js MeshPhysicalMaterial onBeforeCompile 注入）：
 *
 * 1. 世界坐标三平面 PBR 采样（Triplanar Albedo + Whiteout Normal + Roughness）：
 *    彻底解决 776m 放样桥梁主梁/铺装/护栏/道砟的 UV 拉伸与重复拼缝，全桥任意缩放都有 1:1 真实米级质感。
 * 2. 大尺度世界空间自然风化 & 结构背阴微遮蔽（Macro Weathering + Soffit AO）：
 *    给大面积混凝土与沥青叠加柔和的日晒色变、竖向雨痕、梁底自然压暗与微粗糙度扰动，告别“平板灰模感”。
 * 3. 双层反向流动实时水体（Animated Dual-Normal Water）：
 *    两层不同频段与方向的无缝波纹法线实时叠加 + 菲涅尔天光反射 + 深水青碧透射层次。
 */

import * as THREE from 'three'
import type { MaterialAAAProfile } from './textures'

export type MaterialEnhanceMode = 'none' | 'triplanar' | 'water'

export interface SharedAAAShaderUniforms {
  uTime: { value: number }
  uEnhanceStrength: { value: number }
}

export interface MaterialEnhanceParams {
  mode: MaterialEnhanceMode
  worldTileMeters: number
  weatherStrength: number
  normalStrength: number
  isAsphalt: boolean
}

const WORLD_NOISE_GLSL = /* glsl */ `
float bvHash31(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

float bvNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(bvHash31(i + vec3(0,0,0)), bvHash31(i + vec3(1,0,0)), f.x),
      mix(bvHash31(i + vec3(0,1,0)), bvHash31(i + vec3(1,1,0)), f.x),
      f.y
    ),
    mix(
      mix(bvHash31(i + vec3(0,0,1)), bvHash31(i + vec3(1,0,1)), f.x),
      mix(bvHash31(i + vec3(0,1,1)), bvHash31(i + vec3(1,1,1)), f.x),
      f.y
    ),
    f.z
  );
}

vec3 bvTriWeights(vec3 wn) {
  vec3 w = pow(abs(normalize(wn)), vec3(6.0));
  return w / max(w.x + w.y + w.z, 1e-4);
}
`

export function resolveEnhanceParams(
  preset: string | null,
  profile: MaterialAAAProfile | null
): MaterialEnhanceParams {
  if (!preset || !profile) {
    return {
      mode: 'none',
      worldTileMeters: 4,
      weatherStrength: 0,
      normalStrength: 1,
      isAsphalt: false,
    }
  }
  if (profile.isWater) {
    return {
      mode: 'water',
      worldTileMeters: profile.worldTileMeters,
      weatherStrength: profile.weatherStrength,
      normalStrength: profile.normalStrength,
      isAsphalt: false,
    }
  }
  if (profile.triplanar) {
    return {
      mode: 'triplanar',
      worldTileMeters: profile.worldTileMeters,
      weatherStrength: profile.weatherStrength,
      normalStrength: profile.normalStrength,
      isAsphalt: preset === 'asphalt',
    }
  }
  return {
    mode: 'none',
    worldTileMeters: profile.worldTileMeters,
    weatherStrength: profile.weatherStrength,
    normalStrength: profile.normalStrength,
    isAsphalt: false,
  }
}

/**
 * 给 MeshPhysicalMaterial 安装/更新 AAA 着色器增强。
 * 每种 mode 仅对应一个固定 customProgramCacheKey，全场景最多编译 3 份 GPU 着色器，零卡顿。
 */
export function syncAAAMaterialShader(
  mat: THREE.MeshPhysicalMaterial,
  params: MaterialEnhanceParams,
  shared: SharedAAAShaderUniforms
): void {
  const u = mat.userData
  if (!u.bvUniforms) {
    u.bvUniforms = {
      uBvInvScale: { value: 1 / Math.max(0.2, params.worldTileMeters) },
      uBvWeather: { value: params.weatherStrength },
      uBvNormStrength: { value: params.normalStrength },
      uBvAsphalt: { value: params.isAsphalt ? 1.0 : 0.0 },
    }
  } else {
    u.bvUniforms.uBvInvScale.value = 1 / Math.max(0.2, params.worldTileMeters)
    u.bvUniforms.uBvWeather.value = params.weatherStrength
    u.bvUniforms.uBvNormStrength.value = params.normalStrength
    u.bvUniforms.uBvAsphalt.value = params.isAsphalt ? 1.0 : 0.0
  }

  if (u.bvEnhanceMode === params.mode) return
  u.bvEnhanceMode = params.mode

  if (params.mode === 'none') {
    mat.customProgramCacheKey = () => 'bv-aaa-std-v1'
    mat.onBeforeCompile = () => {}
    mat.needsUpdate = true
    return
  }

  const mode = params.mode
  mat.customProgramCacheKey = () => `bv-aaa-${mode}-v1`
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uBvTime = shared.uTime
    shader.uniforms.uBvEnhance = shared.uEnhanceStrength
    shader.uniforms.uBvInvScale = u.bvUniforms.uBvInvScale
    shader.uniforms.uBvWeather = u.bvUniforms.uBvWeather
    shader.uniforms.uBvNormStrength = u.bvUniforms.uBvNormStrength
    shader.uniforms.uBvAsphalt = u.bvUniforms.uBvAsphalt

    // 1. 顶点着色器输出精确世界坐标与世界法线（兼容任意无切线/非均匀缩放模型）
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec3 vBvWorldPos;
        varying vec3 vBvWorldNormal;
        `
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `
        #include <worldpos_vertex>
        vec4 bvWp = modelMatrix * vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          bvWp = modelMatrix * instanceMatrix * vec4( transformed, 1.0 );
        #endif
        vBvWorldPos = bvWp.xyz;
        mat3 bvNormMat = mat3( modelMatrix );
        #ifdef USE_INSTANCING
          bvNormMat = bvNormMat * mat3( instanceMatrix );
        #endif
        vBvWorldNormal = normalize( bvNormMat * objectNormal );
        `
      )

    // 2. 片元着色器声明世界噪声与三平面工具
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      /* glsl */ `
      #include <common>
      varying vec3 vBvWorldPos;
      varying vec3 vBvWorldNormal;
      uniform float uBvTime;
      uniform float uBvEnhance;
      uniform float uBvInvScale;
      uniform float uBvWeather;
      uniform float uBvNormStrength;
      uniform float uBvAsphalt;
      ${WORLD_NOISE_GLSL}
      `
    )

    if (mode === 'triplanar') {
      // 2A. 世界三平面 Albedo + 大尺度自然风化/雨痕/梁底微遮蔽
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        /* glsl */ `
        #ifdef USE_MAP
          vec3 bvW = bvTriWeights( vBvWorldNormal );
          vec3 bvP = vBvWorldPos * uBvInvScale;
          vec4 bvCx = texture2D( map, bvP.zy );
          vec4 bvCy = texture2D( map, bvP.xz );
          vec4 bvCz = texture2D( map, bvP.xy );
          vec4 sampledDiffuseColor = bvCx * bvW.x + bvCy * bvW.y + bvCz * bvW.z;
          // 远距与大跨段宏观自然色差（两层世界噪波打散大面积重复感）
          float bvN1 = bvNoise3( vBvWorldPos * 0.045 );
          float bvN2 = bvNoise3( vBvWorldPos * 0.22 + vec3( 7.3, 1.9, 4.1 ) );
          float bvMacro = ( bvN1 * 0.65 + bvN2 * 0.35 ) - 0.5;
          // 竖向结构面极淡雨淋纹理
          float bvSide = 1.0 - abs( normalize( vBvWorldNormal ).y );
          float bvStreak = ( bvNoise3( vec3( vBvWorldPos.x * 0.55, vBvWorldPos.y * 0.09, vBvWorldPos.z * 0.55 ) ) - 0.5 ) * bvSide;
          // 桥底/悬挑下表面柔和背阴压暗（增强 3D 立体纵深）
          float bvSoffit = smoothstep( -0.1, -0.85, normalize( vBvWorldNormal ).y );
          float bvTone = 1.0 + ( bvMacro * 0.22 + bvStreak * 0.14 ) * uBvWeather * uBvEnhance - bvSoffit * 0.14 * uBvEnhance;
          sampledDiffuseColor.rgb *= clamp( bvTone, 0.72, 1.18 );
          diffuseColor *= sampledDiffuseColor;
        #endif
        `
      )

      // 2B. 世界三平面 RoughnessMap + 宏观干湿/磨损粗糙度层次
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        float roughnessFactor = roughness;
        #ifdef USE_ROUGHNESSMAP
          vec3 bvRW = bvTriWeights( vBvWorldNormal );
          vec3 bvRP = vBvWorldPos * uBvInvScale;
          float bvR =
            texture2D( roughnessMap, bvRP.zy ).g * bvRW.x +
            texture2D( roughnessMap, bvRP.xz ).g * bvRW.y +
            texture2D( roughnessMap, bvRP.xy ).g * bvRW.z;
          float bvRMacro = ( bvNoise3( vBvWorldPos * 0.065 + vec3( 13.1, 2.7, 5.4 ) ) - 0.5 ) * 0.24 * uBvWeather * uBvEnhance;
          // 沥青路面带自然微湿/抛光斑块，斜光下呈现 AAA 级路面高光质感
          if ( uBvAsphalt > 0.5 ) {
            float bvSheenPatch = smoothstep( 0.58, 0.82, bvNoise3( vBvWorldPos * 0.035 + vec3( 2.1, 0.0, 8.7 ) ) );
            bvRMacro -= bvSheenPatch * 0.22 * uBvEnhance;
          }
          roughnessFactor = clamp( roughnessFactor * bvR + bvRMacro, 0.08, 0.98 );
        #endif
        `
      )

      // 2C. 世界三平面 Whiteout 法线扰动（无切线依赖，自动转视图空间）
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        #ifdef USE_NORMALMAP
          vec3 bvNW = bvTriWeights( vBvWorldNormal );
          vec3 bvNP = vBvWorldPos * uBvInvScale;
          vec3 bvNx = texture2D( normalMap, bvNP.zy ).xyz * 2.0 - 1.0;
          vec3 bvNy = texture2D( normalMap, bvNP.xz ).xyz * 2.0 - 1.0;
          vec3 bvNz = texture2D( normalMap, bvNP.xy ).xyz * 2.0 - 1.0;
          float bvNs = uBvNormStrength * ( 0.45 + 0.55 * uBvEnhance );
          bvNx.xy *= bvNs;
          bvNy.xy *= bvNs;
          bvNz.xy *= bvNs;

          vec3 bvGeoWN = normalize( vBvWorldNormal );
          vec3 bvSign = vec3(
            bvGeoWN.x < 0.0 ? -1.0 : 1.0,
            bvGeoWN.y < 0.0 ? -1.0 : 1.0,
            bvGeoWN.z < 0.0 ? -1.0 : 1.0
          );
          // Whiteout 世界三平面法线映射
          vec3 bvWorldNx = vec3( bvNx.z * bvSign.x, bvNx.y, bvNx.x );
          vec3 bvWorldNy = vec3( bvNy.x, bvNy.z * bvSign.y, bvNy.y );
          vec3 bvWorldNz = vec3( bvNz.x, bvNz.y, bvNz.z * bvSign.z );
          vec3 bvBlendedWN = normalize( bvWorldNx * bvNW.x + bvWorldNy * bvNW.y + bvWorldNz * bvNW.z );
          vec3 bvViewN = normalize( ( viewMatrix * vec4( bvBlendedWN, 0.0 ) ).xyz );
          normal = normalize( bvViewN * faceDirection );
        #endif
        `
      )
    } else if (mode === 'water') {
      // 3. AAA 双层反向流动水体：双频段波纹法线 + 菲涅尔天空镜面 + 深度青碧色散
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
          vec3 bvViewDirW = normalize( cameraPosition - vBvWorldPos );
          float bvFresnel = pow( 1.0 - clamp( dot( bvViewDirW, normalize( vBvWorldNormal ) ), 0.0, 1.0 ), 3.4 );
          float bvFlow = bvNoise3( vec3( vBvWorldPos.x * 0.045 + uBvTime * 0.06, 0.0, vBvWorldPos.z * 0.045 - uBvTime * 0.04 ) );
          vec3 bvDeepCol = diffuseColor.rgb * vec3( 0.52, 0.72, 0.78 );
          vec3 bvShallowCol = diffuseColor.rgb * vec3( 1.08, 1.24, 1.18 );
          diffuseColor.rgb = mix( bvDeepCol, bvShallowCol, clamp( bvFlow * 0.55 + bvFresnel * 0.65, 0.0, 1.0 ) );
          diffuseColor.a = clamp( mix( diffuseColor.a, 0.96, bvFresnel * 0.78 ), 0.52, 0.98 );
          `
        )
        .replace(
          '#include <roughnessmap_fragment>',
          /* glsl */ `
          float roughnessFactor = clamp( roughness * 0.42, 0.04, 0.16 );
          `
        )
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `
          #ifdef USE_NORMALMAP
            vec2 bvWuv1 = vBvWorldPos.xz * ( uBvInvScale * 0.85 ) + vec2( uBvTime * 0.024, uBvTime * 0.015 );
            vec2 bvWuv2 = vBvWorldPos.xz * ( uBvInvScale * 1.92 ) + vec2( -uBvTime * 0.019, uBvTime * 0.029 );
            vec3 bvW1 = texture2D( normalMap, bvWuv1 ).xyz * 2.0 - 1.0;
            vec3 bvW2 = texture2D( normalMap, bvWuv2 ).xyz * 2.0 - 1.0;
            vec3 bvWComb = normalize( vec3( ( bvW1.xy + bvW2.xy * 0.75 ) * uBvNormStrength * 0.62, bvW1.z * bvW2.z ) );
            vec3 bvWaterWN = normalize( vec3( bvWComb.x, max( 0.35, bvWComb.z ), bvWComb.y ) );
            normal = normalize( ( viewMatrix * vec4( bvWaterWN, 0.0 ) ).xyz * faceDirection );
          #endif
          `
        )
    }
  }
  mat.needsUpdate = true
}
