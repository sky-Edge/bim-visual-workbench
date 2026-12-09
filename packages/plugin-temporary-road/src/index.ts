/**
 * @bimvz/plugin-temporary-road —— 施工便道快速生成。
 *
 * 三种输入，一条链路，最终沿闭合走线铺 temporaryRoad 并入现有模型：
 *   1. 划线 / 坐标点：parseCoordinates 解析点列 → closeRing 闭合
 *   2. CAD 图纸：readDrawing（复用 plugin-dwg）→ ringsFromDrawing 提取走线环
 *   3. 走线环 → planRoad（纯函数规划）→ buildRoad / buildRoads（写场景，可撤销）
 *
 * 同时提供宿主插件三件套（manifest + activate），命令会在「插件管理」面板里以按钮出现。
 */

import type { PluginContext, PluginInstance, PluginManifest } from '@bimvz/ext-host'
import { buildRoad } from './road.js'

/* ---------------- 功能库导出（纯函数 + SceneApi 入口） ---------------- */

export {
  cleanPolygon,
  cleanPolyline,
  normalizePolygonOrientation,
  polygonHasSelfIntersection,
  polygonSignedArea,
  triangulatePolygonXZ,
  extrudeRoadPolygon,
  extrudeRoadRibbon,
  type TriangulationResult,
  type ExtrudeRoadPolygonOptions,
  type ExtrudedRoadPolygon,
  type ExtrudeRoadRibbonOptions,
  type ExtrudedRoadRibbon,
} from './geometry.js'

export {
  closeRing,
  signedArea,
  ringSegments,
  planRoad,
  ringPerimeter,
  type Ring2D,
  type RoadSegment,
  type RoadSegmentPlan,
  type PlanRoadOptions,
} from './ring.js'

export {
  parseCoordinates,
  type CoordLayout,
  type ParseCoordinatesOptions,
  type CoordinatesResult,
} from './coords.js'

export {
  buildRoad,
  buildRoadPath,
  buildRoads,
  type RoadBuildMode,
  type BuildRoadOptions,
  type BuildRoadResult,
  type BuildRoadsOptions,
  type BuildRoadsResult,
  type RoadRingInput,
} from './road.js'

export {
  ringsFromDrawing,
  buildRoadFromDrawing,
  type DrawingRing,
  type RingsFromDrawingOptions,
  type BuildRoadFromDrawingOptions,
} from './cad.js'

/* ---------------- 宿主插件三件套 ---------------- */

export const manifest: PluginManifest = {
  id: 'com.bimvz.temporaryroad',
  name: '施工便道快速生成',
  version: '1.0.0',
  apiVersion: '1.0',
  description: '划线或坐标点连成闭环，或导入 CAD 图纸提取走线，沿环铺设施工便道并入现有模型',
  author: 'bimvz',
  capabilities: ['scene:read', 'scene:write'],
  entry: 'index.js',
  contributes: {
    commands: [
      { id: 'road.rectangle', title: '铺矩形便道环（示例）' },
      { id: 'road.loop', title: '铺环形便道（示例）' },
    ],
  },
}

export function activate(ctx: PluginContext): PluginInstance {
  const api = ctx.api

  return {
    commands: {
      'road.rectangle': () => {
        const r = buildRoad(
          api,
          [
            [0, 0],
            [40, 0],
            [40, 20],
            [0, 20],
          ],
          { width: 4, thickness: 0.3, baseY: 0, name: '便道' },
        )
        return `已铺 ${r.segmentCount} 段矩形便道，总长 ${r.totalLength.toFixed(1)} m，Ctrl+Z 可撤销`
      },
      'road.loop': () => {
        const pts: [number, number][] = []
        const R = 20
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2
          pts.push([R * Math.cos(a), R * Math.sin(a)])
        }
        const r = buildRoad(api, pts, { width: 4, thickness: 0.3, baseY: 0, name: '便道' })
        return `已铺 ${r.segmentCount} 段环形便道，总长 ${r.totalLength.toFixed(1)} m，Ctrl+Z 可撤销`
      },
    },
  }
}
