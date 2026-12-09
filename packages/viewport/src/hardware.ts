/**
 * 硬件性能与显卡能力自动探测（纯函数分级 + WebGL 运行时探测）：
 * 让低配办公本、集显笔记本、虚拟机/软件渲染环境首次打开即可自动匹配顺滑画质，
 * 避免强行开 4K 阴影 + GTAO + 4×MSAA 导致白屏卡顿或显存爆掉。
 */

import type * as THREE from 'three'
import type { RenderQualityPreset } from './postprocess'

export type HardwareTier = 'low' | 'mid' | 'high'

export interface HardwareProbeInfo {
  rendererString: string
  isWebGL2: boolean
  maxTextureSize: number
  hardwareConcurrency?: number
  deviceMemoryGb?: number
}

export interface HardwareAssessment {
  tier: HardwareTier
  recommendedQuality: RenderQualityPreset
  maxDpr: number
  textureSize: 512 | 1024
  rendererName: string
  reason: string
}

const SOFTWARE_GPU_RE = /swiftshader|llvmpipe|softpipe|microsoft basic render|mesa.*software|vmware|virtualbox|parallels|lavapipe/i
const LEGACY_LOW_GPU_RE =
  /intel.*hd\s*graphics\s*(?:2\d{3}|3\d{3}|4\d{3}|5\d{2,3})\b|intel.*uhd\s*graphics\s*6[01]\d\b|geforce\s*(?:gt\s*[2-7]\d{2}|[6-8]\d0m?)\b|radeon\s*r[2-5]\b/i
const HIGH_DEDICATED_GPU_RE =
  /rtx\s*[2-9]\d{3}|rtx\s*a\d+|gtx\s*(16|10[6-8]|9[7-8])\d|radeon\s*rx\s*(5[6-9]\d\d|[6-9]\d{3})|apple\s*m[1-9]|intel.*arc\s*a[5-9]|quadro\s*(rtx|p[4-6]|t[1-2])/i
const INTEGRATED_OR_ENTRY_GPU_RE =
  /intel.*(hd|uhd|iris|graphics)|radeon\(tm\)\s*graphics|vega\s*[3-8]|geforce\s*(mx|gt\s*\d+|9[1-4]0|8[1-4]0|7[1-5]0)|radeon\s*(r[2-7]|5\d\d\b)/i

/** 纯函数硬件分级（方便单测直接覆盖各类低配/核显/独显配置） */
export function classifyHardwareTier(info: HardwareProbeInfo): HardwareAssessment {
  const name = (info.rendererString || 'Unknown GPU').trim()
  const cores = info.hardwareConcurrency ?? 0
  const mem = info.deviceMemoryGb ?? 0

  if (
    !info.isWebGL2 ||
    info.maxTextureSize < 4096 ||
    SOFTWARE_GPU_RE.test(name) ||
    LEGACY_LOW_GPU_RE.test(name) ||
    (cores > 0 && cores <= 2) ||
    (mem > 0 && mem <= 4)
  ) {
    return {
      tier: 'low',
      recommendedQuality: 'fast',
      maxDpr: 1.0,
      textureSize: 512,
      rendererName: name,
      reason: SOFTWARE_GPU_RE.test(name)
        ? '检测到软件渲染/基础显卡，已自动启用「流畅」模式保障秒开与顺滑操作'
        : '检测到低配/老旧显卡或小内存环境，已自动启用「流畅」模式降低显存与 CPU 占用',
    }
  }

  if (HIGH_DEDICATED_GPU_RE.test(name)) {
    return {
      tier: 'high',
      recommendedQuality: 'cinematic',
      maxDpr: 1.5,
      textureSize: 512,
      rendererName: name,
      reason: '检测到高性能独立显卡，已默认开启「AAA 影视」全特效渲染',
    }
  }

  if (INTEGRATED_OR_ENTRY_GPU_RE.test(name) || (cores > 0 && cores <= 4)) {
    return {
      tier: 'mid',
      recommendedQuality: 'high',
      maxDpr: 1.25,
      textureSize: 512,
      rendererName: name,
      reason: '检测到核显/入门显卡，已自动匹配「高画质」均衡档（保留 HDR 光影反射与三平面材质，跳过重负载 GTAO）',
    }
  }

  // 未命中的常规桌面显卡默认高画质起步（用户随时可在外观微调切到 AAA 影视或流畅）
  return {
    tier: 'mid',
    recommendedQuality: 'high',
    maxDpr: 1.25,
    textureSize: 512,
    rendererName: name,
    reason: '已自动匹配「高画质」均衡档，可在右上「外观微调」中随时切换 AAA 影视或流畅档',
  }
}

/** 从活跃 WebGLRenderer 探测真实显卡与主机配置 */
export function probeWebGLHardware(renderer: THREE.WebGLRenderer): HardwareAssessment {
  let rendererString = ''
  try {
    const gl = renderer.getContext()
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    if (ext) {
      rendererString = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '')
    }
    if (!rendererString) {
      rendererString = String(gl.getParameter(gl.RENDERER) ?? '')
    }
  } catch {
    rendererString = ''
  }

  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : undefined
  return classifyHardwareTier({
    rendererString,
    isWebGL2: renderer.capabilities.isWebGL2,
    maxTextureSize: renderer.capabilities.maxTextureSize,
    hardwareConcurrency: nav?.hardwareConcurrency,
    deviceMemoryGb: nav?.deviceMemory,
  })
}
