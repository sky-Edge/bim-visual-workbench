/**
 * 十二种基础体。每个都是纯函数：给参数，出 GeometryData。
 * 原点统一在底面中心，向 +Y 生长。
 */

import { SceneError, type GeometryData } from '@bimvz/core-types'
import { GeoBuilder } from './builder.js'

function pos(name: string, v: number, allowZero = false): number {
  if (!Number.isFinite(v)) throw new SceneError('E_INVALID_ARGUMENT', `${name} must be finite`, { name, v })
  if (allowZero ? v < 0 : v <= 0) {
    throw new SceneError('E_INVALID_ARGUMENT', `${name} must be positive`, { name, v })
  }
  return v
}

const seg = (n: number, fallback = 16): number => {
  if (!Number.isFinite(n)) return fallback
  return Math.max(3, Math.min(128, Math.round(n)))
}

export interface BoxParams {
  width: number
  height: number
  depth: number
}
export function makeBox(p: BoxParams): GeometryData {
  return new GeoBuilder().box(pos('width', p.width), pos('height', p.height), pos('depth', p.depth)).build()
}

export interface CylinderParams {
  radius: number
  height: number
  segments?: number
  /** 顶面半径，做圆台用；缺省等于 radius */
  radiusTop?: number
}
export function makeCylinder(p: CylinderParams): GeometryData {
  const r = pos('radius', p.radius)
  const rt = p.radiusTop === undefined ? r : pos('radiusTop', p.radiusTop, true)
  return new GeoBuilder().cylinder(r, pos('height', p.height), seg(p.segments ?? 16), 0, 0, 0, rt).build()
}

export interface ConeParams {
  radius: number
  height: number
  segments?: number
}
export function makeCone(p: ConeParams): GeometryData {
  return new GeoBuilder().cone(pos('radius', p.radius), pos('height', p.height), seg(p.segments ?? 16)).build()
}

export interface SphereParams {
  radius: number
  segments?: number
}
export function makeSphere(p: SphereParams): GeometryData {
  return new GeoBuilder().sphere(pos('radius', p.radius), seg(p.segments ?? 16)).build()
}

export interface CapsuleParams {
  radius: number
  height: number
  segments?: number
}
export function makeCapsule(p: CapsuleParams): GeometryData {
  const r = pos('radius', p.radius)
  const h = pos('height', p.height)
  if (h < r * 2) throw new SceneError('E_INVALID_ARGUMENT', 'height must be >= 2*radius', { h, r })
  return new GeoBuilder().capsule(r, h, seg(p.segments ?? 12)).build()
}

export interface TorusParams {
  radius: number
  tube: number
  segments?: number
  ringSegments?: number
}
export function makeTorus(p: TorusParams): GeometryData {
  return new GeoBuilder()
    .torus(pos('radius', p.radius), pos('tube', p.tube), seg(p.segments ?? 16), seg(p.ringSegments ?? 8))
    .build()
}

export interface PlaneParams {
  width: number
  depth: number
}
export function makePlane(p: PlaneParams): GeometryData {
  return new GeoBuilder().plane(pos('width', p.width), pos('depth', p.depth)).build()
}

export interface DiscParams {
  radius: number
  segments?: number
}
export function makeDisc(p: DiscParams): GeometryData {
  return new GeoBuilder().disc(pos('radius', p.radius), seg(p.segments ?? 24)).build()
}

export interface WedgeParams {
  width: number
  height: number
  depth: number
}
export function makeWedge(p: WedgeParams): GeometryData {
  return new GeoBuilder().wedge(pos('width', p.width), pos('height', p.height), pos('depth', p.depth)).build()
}

export interface PyramidParams {
  width: number
  height: number
  depth: number
}
export function makePyramid(p: PyramidParams): GeometryData {
  return new GeoBuilder().pyramid(pos('width', p.width), pos('height', p.height), pos('depth', p.depth)).build()
}

export interface PrismParams {
  /** 截面多边形（XZ 平面，逆时针），单位米 */
  points: [number, number][]
  height: number
}
export function makePrism(p: PrismParams): GeometryData {
  if (!Array.isArray(p.points) || p.points.length < 3) {
    throw new SceneError('E_INVALID_ARGUMENT', 'points needs at least 3 vertices', { count: p.points?.length ?? 0 })
  }
  return new GeoBuilder().prism(p.points, pos('height', p.height)).build()
}

export interface TubeParams {
  radius: number
  innerRadius: number
  height: number
  segments?: number
}
export function makeTube(p: TubeParams): GeometryData {
  const r = pos('radius', p.radius)
  const ri = pos('innerRadius', p.innerRadius, true)
  if (ri >= r) throw new SceneError('E_INVALID_ARGUMENT', 'innerRadius must be smaller than radius', { r, ri })
  return new GeoBuilder().tube(r, ri, pos('height', p.height), seg(p.segments ?? 20)).build()
}
