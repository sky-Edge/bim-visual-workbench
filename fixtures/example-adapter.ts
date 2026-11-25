/**
 * A 线 → B 线 的接入示例。这不是可运行的应用，是一份能编译的样板：
 * 把 ViewportSurface 的两个回调接到 sceneApi 上，B 线照抄即可。
 *
 * 放在 fixtures 里的原因：它同时 import 两条线的包，
 * 谁改契约改坏了，这里会第一个编译不过。
 */

import type { ObjectId, SceneApi } from '@bimvz/core-types'
import type { GeometryData, ViewportFrame } from '@bimvz/viewport'

/** ViewportSurface 构造参数里跟数据有关的那两项 */
export interface ViewportBridge {
  getFrame: (width: number, height: number) => ViewportFrame
  getGeometry: (key: string) => GeometryData | null
}

/**
 * 把 sceneApi 包成视口要的两个回调。
 *
 * - getFrame 每帧调一次：内部只是遍历对象 + 算矩阵，几何有缓存，不重算
 * - getGeometry 按 objectId 取形状；参数不合法时返回 null，视口画红线框占位
 */
export function createViewportBridge(api: SceneApi): ViewportBridge {
  return {
    getFrame: (width: number, height: number): ViewportFrame => {
      const frame = api.buildFrameState({ width, height, quality: 'preview' })
      // ViewportFrame 在 RenderFrameState 之上多一张材质表：
      // 渲染端要按 materialKey 拿到 baseColor / roughness / metalness
      return {
        ...frame,
        materials: Object.fromEntries(api.listMaterials().map((m) => [m.id, m])),
      }
    },

    getGeometry: (key: string) => {
      // 几何键就是对象 ID，见 buildFrameState 里 geometryKey 的赋值
      return api.getGeometry(key as ObjectId)
    },
  }
}

/** 出图时用同一份组装逻辑，只换画质档和背景 */
export function buildCaptureFrame(
  api: SceneApi,
  width: number,
  height: number,
  opts: { transparent?: boolean; cameraObjectId?: ObjectId } = {},
): ViewportFrame {
  const frame = api.buildFrameState({
    width,
    height,
    quality: 'final',
    transparentBackground: opts.transparent ?? false,
    ...(opts.cameraObjectId ? { cameraObjectId: opts.cameraObjectId } : {}),
  })
  return {
    ...frame,
    materials: Object.fromEntries(api.listMaterials().map((m) => [m.id, m])),
  }
}
