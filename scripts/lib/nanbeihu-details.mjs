/**
 * 南北湖大道三标段精细深化子构件库
 * 包含：
 *   - 锐利折痕法线扫掠构造器（含端面封口，消除箱梁/护栏糊边与空心端头）
 *   - 桥面/路面真实 3D 交通标线（实线、虚线、双黄线、斑马线、停止线）与护栏顶部钢管栏杆
 *   - 高铁 25kV 接触网三维承力索/接触线/吊弦/绝缘子 + 精细流线 CR400 复兴号动车组
 *   - 精细城市建筑（3D 玻璃窗带、竖向窗梃、石材勒脚、坡屋顶采光天窗、屋顶机房）
 *   - 多枝干层次行道乔木 + 写实立体车流（轿车/SUV/公交车/货车）+ 内河航道驳船
 */

import * as THREE from '../../packages/viewport/node_modules/three/build/three.module.js'

const round3 = (n) => Math.round(n * 1000) / 1000
const round4 = (n) => Math.round(n * 10000) / 10000

const _vTmp = new THREE.Vector3()
const _nTmp = new THREE.Vector3()
const _nMat = new THREE.Matrix3()

export class GeoBucket {
  constructor() {
    this.positions = []
    this.normals = []
    this.uvs = []
    this.indices = []
    this.vertexCount = 0
  }

  get empty() {
    return this.indices.length === 0
  }

  addGeometry(geo, matrix = null) {
    if (!geo) return
    const posAttr = geo.getAttribute('position')
    if (!posAttr || posAttr.count === 0) return

    let normAttr = geo.getAttribute('normal')
    if (!normAttr || normAttr.count !== posAttr.count) {
      geo.computeVertexNormals()
      normAttr = geo.getAttribute('normal')
    }
    const uvAttr = geo.getAttribute('uv')
    const idxAttr = geo.getIndex()

    const baseVertex = this.vertexCount
    const count = posAttr.count

    let hasMat = false
    let flipWinding = false
    if (matrix) {
      hasMat = true
      _nMat.getNormalMatrix(matrix)
      if (matrix.determinant() < 0) flipWinding = true
    }

    for (let i = 0; i < count; i++) {
      _vTmp.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i))
      if (hasMat) _vTmp.applyMatrix4(matrix)
      const px = Number.isFinite(_vTmp.x) ? _vTmp.x : 0
      const py = Number.isFinite(_vTmp.y) ? _vTmp.y : 0
      const pz = Number.isFinite(_vTmp.z) ? _vTmp.z : 0
      this.positions.push(px, py, pz)

      if (normAttr) {
        _nTmp.set(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i))
        if (hasMat) _nTmp.applyMatrix3(_nMat)
        const nl = _nTmp.length()
        if (nl > 1e-6) _nTmp.divideScalar(nl)
        else _nTmp.set(0, 1, 0)
        this.normals.push(_nTmp.x, _nTmp.y, _nTmp.z)
      } else {
        this.normals.push(0, 1, 0)
      }

      if (uvAttr && i < uvAttr.count) {
        const u = uvAttr.getX(i)
        const v = uvAttr.getY(i)
        this.uvs.push(Number.isFinite(u) ? u : 0, Number.isFinite(v) ? v : 0)
      } else {
        this.uvs.push(px * 0.1, pz * 0.1)
      }
    }

    if (idxAttr) {
      const arr = idxAttr.array
      for (let i = 0; i < arr.length; i += 3) {
        const a = baseVertex + arr[i]
        const b = baseVertex + arr[i + 1]
        const c = baseVertex + arr[i + 2]
        if (flipWinding) this.indices.push(a, c, b)
        else this.indices.push(a, b, c)
      }
    } else {
      for (let i = 0; i < count; i += 3) {
        const a = baseVertex + i
        const b = baseVertex + i + 1
        const c = baseVertex + i + 2
        if (flipWinding) this.indices.push(a, c, b)
        else this.indices.push(a, b, c)
      }
    }

    this.vertexCount += count
  }

  /** 将离散面片数组直接推入（用于锐利硬边扫掠，零平滑糊边） */
  addQuad(p0, p1, p2, p3, u0 = 0, v0 = 0, u1 = 1, v1 = 1) {
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2]
    const vx = p3[0] - p0[0], vy = p3[1] - p0[1], vz = p3[2] - p0[2]
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const nl = Math.hypot(nx, ny, nz)
    if (nl < 1e-8) return
    nx /= nl; ny /= nl; nz /= nl

    const b = this.vertexCount
    this.positions.push(
      p0[0], p0[1], p0[2],
      p1[0], p1[1], p1[2],
      p2[0], p2[1], p2[2],
      p3[0], p3[1], p3[2],
    )
    this.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz)
    this.uvs.push(u0, v0, u1, v0, u1, v1, u0, v1)
    this.indices.push(b, b + 1, b + 2, b, b + 2, b + 3)
    this.vertexCount += 4
  }

  addTriangle(p0, p1, p2, u0 = 0, v0 = 0, u1 = 1, v1 = 0, u2 = 0.5, v2 = 1) {
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2]
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2]
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const nl = Math.hypot(nx, ny, nz)
    if (nl < 1e-8) return
    nx /= nl; ny /= nl; nz /= nl

    const b = this.vertexCount
    this.positions.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2])
    this.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz)
    this.uvs.push(u0, v0, u1, v1, u2, v2)
    this.indices.push(b, b + 1, b + 2)
    this.vertexCount += 3
  }

  buildLocalized() {
    if (this.empty) return null
    let minX = Infinity, minY = Infinity, minZ = Infinity
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
    const pos = this.positions
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i], y = pos[i + 1], z = pos[i + 2]
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (z < minZ) minZ = z
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
      if (z > maxZ) maxZ = z
    }
    const cx = round3((minX + maxX) * 0.5)
    const cy = round3((minY + maxY) * 0.5)
    const cz = round3((minZ + maxZ) * 0.5)

    const outPos = new Array(pos.length)
    const outNorm = new Array(this.normals.length)
    const outUvs = new Array(this.uvs.length)

    let bMinX = Infinity, bMinY = Infinity, bMinZ = Infinity
    let bMaxX = -Infinity, bMaxY = -Infinity, bMaxZ = -Infinity

    for (let i = 0; i < pos.length; i += 3) {
      const lx = round3(pos[i] - cx)
      const ly = round3(pos[i + 1] - cy)
      const lz = round3(pos[i + 2] - cz)
      outPos[i] = lx
      outPos[i + 1] = ly
      outPos[i + 2] = lz
      const fx = Math.fround(lx)
      const fy = Math.fround(ly)
      const fz = Math.fround(lz)
      if (fx < bMinX) bMinX = fx
      if (fy < bMinY) bMinY = fy
      if (fz < bMinZ) bMinZ = fz
      if (fx > bMaxX) bMaxX = fx
      if (fy > bMaxY) bMaxY = fy
      if (fz > bMaxZ) bMaxZ = fz

      outNorm[i] = round4(this.normals[i])
      outNorm[i + 1] = round4(this.normals[i + 1])
      outNorm[i + 2] = round4(this.normals[i + 2])
    }
    for (let i = 0; i < this.uvs.length; i++) {
      outUvs[i] = round3(this.uvs[i])
    }

    return {
      position: [cx, cy, cz],
      serialized: {
        positions: outPos,
        indices: this.indices,
        normals: outNorm,
        uvs: outUvs,
        bounds: {
          min: [bMinX, bMinY, bMinZ],
          max: [bMaxX, bMaxY, bMaxZ],
        },
      },
    }
  }
}

export function makeMat4(pos = [0, 0, 0], rotEuler = [0, 0, 0], scale = [1, 1, 1]) {
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotEuler[0], rotEuler[1], rotEuler[2], 'XYZ'))
  m.compose(
    new THREE.Vector3(pos[0], pos[1], pos[2]),
    q,
    new THREE.Vector3(scale[0], scale[1], scale[2]),
  )
  return m
}

export function makeMat4Quat(pos, quat, scale = [1, 1, 1]) {
  const m = new THREE.Matrix4()
  m.compose(
    new THREE.Vector3(pos[0], pos[1], pos[2]),
    quat,
    new THREE.Vector3(scale[0], scale[1], scale[2]),
  )
  return m
}

export function makeParentMat(px, py, pz, rotY) {
  return makeMat4([px, py, pz], [0, rotY, 0], [1, 1, 1])
}

// ============================================================================
// 锐利折痕法线扫掠 + 端面自动封口（建筑/桥梁棱角分明，彻底消除糊边与空心）
// ============================================================================

/**
 * 将由 rings[i][j] = [x, y, z, u] 组成的扫掠面以锐利分面法线写入 bucket，
 * 当 closed = true 且 capEnds = true 时，自动封闭起止端面！
 */
export function addSweptRingsSharp(bucket, rings, cumLens, closed = false, capEnds = true, vScale = 0.05) {
  const nPts = rings.length
  if (nPts < 2) return
  const nProf = rings[0].length
  const segs = closed ? nProf : nProf - 1

  for (let i = 0; i < nPts - 1; i++) {
    const r0 = rings[i]
    const r1 = rings[i + 1]
    const v0 = cumLens[i] * vScale
    const v1 = cumLens[i + 1] * vScale
    for (let j = 0; j < segs; j++) {
      const jn = (j + 1) % nProf
      const p0 = r0[j]
      const p1 = r0[jn]
      const p2 = r1[jn]
      const p3 = r1[j]
      bucket.addQuad(p0, p1, p2, p3, p0[3], v0, p1[3], v1)
    }
  }

  // Ear clipping is required for concave profiles. A centroid fan can extend
  // outside the section and produce overlapping triangles at steel troughs.
  if (closed && capEnds && nProf >= 3) {
    for (const endIdx of [0, nPts - 1]) {
      const r = rings[endIdx]
      const normal = new THREE.Vector3()
      for (let j = 0; j < nProf; j++) {
        const a = r[j], b = r[(j + 1) % nProf]
        normal.x += (a[1] - b[1]) * (a[2] + b[2])
        normal.y += (a[2] - b[2]) * (a[0] + b[0])
        normal.z += (a[0] - b[0]) * (a[1] + b[1])
      }
      if (normal.lengthSq() < 1e-18) throw new Error('Degenerate swept end profile')
      normal.normalize()
      const origin = new THREE.Vector3(...r[0].slice(0, 3))
      const u = new THREE.Vector3(...r[1].slice(0, 3)).sub(origin).normalize()
      const v = new THREE.Vector3().crossVectors(normal, u).normalize()
      const points = r.map(p => {
        const q = new THREE.Vector3(...p.slice(0, 3)).sub(origin)
        return new THREE.Vector2(q.dot(u), q.dot(v))
      })
      const triangles = THREE.ShapeUtils.triangulateShape(points, [])
      if (!triangles.length) throw new Error('Failed to triangulate swept end profile')
      for (const [a, b, c] of triangles) {
        const ab = new THREE.Vector3(...r[b].slice(0, 3)).sub(new THREE.Vector3(...r[a].slice(0, 3)))
        const ac = new THREE.Vector3(...r[c].slice(0, 3)).sub(new THREE.Vector3(...r[a].slice(0, 3)))
        const forward = ab.cross(ac).dot(normal) > 0
        if (forward === (endIdx !== 0)) bucket.addTriangle(r[a], r[b], r[c])
        else bucket.addTriangle(r[a], r[c], r[b])
      }
    }
  }
}

/** 将路径首尾向内微缩（默认 3cm），彻底消除相邻跨同面端头 Z-fighting */
export function trimSpanEnds(pts, trimStart = 0.03, trimEnd = 0.03) {
  if (!pts || pts.length < 2) return pts
  const out = pts.map((pt) => ({
    ...pt,
    p: [...pt.p],
  }))
  const interpPt = (a, b, t) => ({
    ...a,
    s: a.s !== undefined && b.s !== undefined ? a.s + (b.s - a.s) * t : a.s,
    p: [
      a.p[0] + (b.p[0] - a.p[0]) * t,
      a.p[1] + (b.p[1] - a.p[1]) * t,
      a.p[2] + (b.p[2] - a.p[2]) * t,
    ],
    lw: a.lw !== undefined && b.lw !== undefined ? a.lw + (b.lw - a.lw) * t : a.lw,
    rw: a.rw !== undefined && b.rw !== undefined ? a.rw + (b.rw - a.rw) * t : a.rw,
    w: a.w !== undefined && b.w !== undefined ? a.w + (b.w - a.w) * t : a.w,
  })
  if (trimStart > 0) {
    const a = out[0], b = out[1]
    const segL = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2])
    if (segL > trimStart * 2.5) out[0] = interpPt(a, b, trimStart / segL)
  }
  if (trimEnd > 0) {
    const n = out.length
    const a = out[n - 1], b = out[n - 2]
    const segL = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2])
    if (segL > trimEnd * 2.5) out[n - 1] = interpPt(a, b, trimEnd / segL)
  }
  return out
}

export function evalAsymLat(pt, pu) {
  const lw = pt.lw !== undefined ? pt.lw : (pt.w || 9.0) * 0.5
  const rw = pt.rw !== undefined ? pt.rw : (pt.w || 9.0) * 0.5
  return pu < 0 ? pu * 2.0 * lw : pu * 2.0 * rw
}

export function sweepRibbonToBucket(bucket, pts, profile, scaleByWidth = true, vScale = 0.04, closed = false, capEnds = false) {
  const nPts = pts.length
  if (nPts < 2) return
  const rings = new Array(nPts)
  const cumLens = new Array(nPts)
  let cum = 0
  for (let i = 0; i < nPts; i++) {
    const pt = pts[i]
    if (i > 0) {
      const prev = pts[i - 1].p
      cum += Math.hypot(pt.p[0] - prev[0], pt.p[1] - prev[1], pt.p[2] - prev[2])
    }
    cumLens[i] = cum
    const rx = Math.cos(pt.az)
    const rz = Math.sin(pt.az)
    const ring = new Array(profile.length)
    for (let j = 0; j < profile.length; j++) {
      const [pu, pdy, uTex] = profile[j]
      const lat = scaleByWidth ? evalAsymLat(pt, pu) : pu
      ring[j] = [
        pt.p[0] + rx * lat,
        pt.p[1] + pdy,
        pt.p[2] + rz * lat,
        uTex !== undefined ? uTex : j / Math.max(1, profile.length - 1),
      ]
    }
    rings[i] = ring
  }
  addSweptRingsSharp(bucket, rings, cumLens, closed, capEnds, vScale)
}

// ============================================================================
// 桥面与地面 3D 交通标线 + 护栏顶镀锌钢管扶手
// ============================================================================

/** 沿路径按固定横向偏移画一条 3D 标线带（实线或虚线） */
export function addRoadStripeAlong(bucket, pts, latOffsetFn, halfW = 0.09, yOff = 0.068, dashed = false, dashLen = 6.0, gapLen = 9.0) {
  if (!pts || pts.length < 2) return
  const period = dashLen + gapLen
  let cum = 0
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1]
    const segL = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2])
    if (segL < 0.05) continue
    const latA = typeof latOffsetFn === 'function' ? latOffsetFn(a) : latOffsetFn
    const latB = typeof latOffsetFn === 'function' ? latOffsetFn(b) : latOffsetFn
    if (latA === null || latB === null) { cum += segL; continue }

    const emitSeg = (t0, t1) => {
      const sA = t0, sB = t1
      const ax = a.p[0] + (b.p[0] - a.p[0]) * sA
      const ay = a.p[1] + (b.p[1] - a.p[1]) * sA + yOff
      const azp = a.p[2] + (b.p[2] - a.p[2]) * sA
      const bx = a.p[0] + (b.p[0] - a.p[0]) * sB
      const by = a.p[1] + (b.p[1] - a.p[1]) * sB + yOff
      const bzp = a.p[2] + (b.p[2] - a.p[2]) * sB

      const rxA = Math.cos(a.az), rzA = Math.sin(a.az)
      const rxB = Math.cos(b.az), rzB = Math.sin(b.az)
      const lA = latA + (latB - latA) * sA
      const lB = latA + (latB - latA) * sB

      const p0 = [ax + rxA * (lA - halfW), ay, azp + rzA * (lA - halfW)]
      const p1 = [ax + rxA * (lA + halfW), ay, azp + rzA * (lA + halfW)]
      const p2 = [bx + rxB * (lB + halfW), by, bzp + rzB * (lB + halfW)]
      const p3 = [bx + rxB * (lB - halfW), by, bzp + rzB * (lB - halfW)]
      bucket.addQuad(p0, p1, p2, p3)
    }

    if (!dashed) {
      emitSeg(0, 1)
    } else {
      // 按真实里程分段绘制虚线
      let dCur = 0
      while (dCur < segL - 1e-4) {
        const phase = (cum + dCur) % period
        if (phase < dashLen) {
          const run = Math.min(dashLen - phase, segL - dCur)
          if (run > 0.25) emitSeg(dCur / segL, (dCur + run) / segL)
          dCur += run
        } else {
          dCur += Math.min(period - phase, segL - dCur)
        }
      }
    }
    cum += segL
  }
}

/** 为一跨桥梁生成真实 3D 白色/黄色交通标线与护栏顶镀锌钢管扶手 */
export function addBridgeDeckDetails(bWhite, bYellow, bRailSteel, pts, isWide, isContext, isGroundBridge, options = {}) {
  if (!pts || pts.length < 2) return
  const yMark = 0.068
  const isCableStayed = Boolean(options.isCableStayed)
  const skipSideLeft = Boolean(options.skipSideLeft)
  const skipSideRight = Boolean(options.skipSideRight)
  const divergeGoreTail = Boolean(options.divergeGoreTail)
  const isDivergeFinal = Boolean(options.isDivergeFinal)

  // 1) 两侧路缘白色实线
  if (!isGroundBridge) {
    if (!skipSideLeft) addRoadStripeAlong(bWhite, pts, (p) => -(p.lw ?? p.w * 0.5) + 0.72, 0.09, yMark, false)
    if (!skipSideRight) addRoadStripeAlong(bWhite, pts, (p) => (p.rw ?? p.w * 0.5) - 0.72, 0.09, yMark, false)
  }

  if (isWide) {
    if (isGroundBridge) {
      // 地面桥梁延续 S3-3：中央绿篱外侧白实线 + 双向 6 车道虚线
      for (const side of [-1, 1]) {
        const medH = pts[0].w >= 46 ? 3.2 : 1.45
        addRoadStripeAlong(bWhite, pts, side * (medH + 0.35), 0.09, yMark, false)
        for (const k of [1, 2]) {
          addRoadStripeAlong(bWhite, pts, (p) => {
            const edge = side > 0 ? (p.rw ?? p.w * 0.5) : (p.lw ?? p.w * 0.5)
            const carOut = Math.max(medH + 3.0, edge - 6.35)
            return side * (medH + 0.35 + ((carOut - medH - 0.35) * k) / 3)
          }, 0.08, yMark, true, 6.0, 9.0)
        }
      }
    } else {
      // 高架双向六车道：中央双黄线（斜拉桥避开 ±1.75m 索区中分带）+ 两侧各 2 条白色虚线
      const medEdge = isCableStayed ? 1.92 : 0.58
      const innerStart = isCableStayed ? 2.15 : 0.85
      addRoadStripeAlong(bYellow, pts, -medEdge, 0.08, yMark, false)
      addRoadStripeAlong(bYellow, pts, medEdge, 0.08, yMark, false)

      for (const side of [-1, 1]) {
        for (const k of [1, 2]) {
          addRoadStripeAlong(bWhite, pts, (p) => {
            const edge = side > 0 ? (p.rw ?? p.w * 0.5) : (p.lw ?? p.w * 0.5)
            const outerSafe = Math.max(innerStart + 4.5, edge - 0.78)
            return side * (innerStart + ((outerSafe - innerStart) * k) / 3)
          }, 0.08, yMark, true, 6.0, 9.0)
        }
      }
    }
  } else if (divergeGoreTail) {
    // 2#匝道 -> C匝道分流加宽段：保持 2# 主干虚线，渐宽出 C 匝道虚线，并在鼻端前绘制分流导流 V 线
    addRoadStripeAlong(bWhite, pts, () => 0.0, 0.08, yMark, true, 5.0, 8.0)
    addRoadStripeAlong(bWhite, pts, (p) => ((p.rw ?? 4.25) >= 11.2 ? (p.rw - 4.25) : null), 0.08, yMark, true, 5.0, 8.0)
    if (isDivergeFinal) {
      const sApex = 152.0
      const sSplit = 175.0
      const gorePts = pts.filter((p) => p.s >= sApex - 2.6)
      if (gorePts.length >= 2) {
        const goreT = (p) => Math.max(0, Math.min(1, (p.s - sApex) / (sSplit - sApex)))
        addRoadStripeAlong(bWhite, gorePts, (p) => (p.s >= sApex ? 4.8 - 1.27 * goreT(p) : null), 0.11, yMark, false)
        addRoadStripeAlong(bWhite, gorePts, (p) => (p.s >= sApex ? 4.8 + 1.67 * goreT(p) : null), 0.11, yMark, false)
      }
    }
  } else {
    // 匝道 / Y·Z 单幅高架：双车道/三车道虚线
    const avgW = (pts[0].w + pts[pts.length - 1].w) * 0.5
    const nLanes = avgW >= 12.5 ? 3 : 2
    for (let k = 1; k < nLanes; k++) {
      addRoadStripeAlong(bWhite, pts, (p) => {
        const lw = p.lw ?? p.w * 0.5
        const rw = p.rw ?? p.w * 0.5
        const x0 = -lw + 0.85
        const x1 = rw - 0.85
        return x0 + ((x1 - x0) * k) / nLanes
      }, 0.08, yMark, true, 5.0, 8.0)
    }
  }

  // 2) 外侧防撞护栏顶部镀锌防溅钢管扶手（φ76mm 横管 + 每 3.8m 竖向立柱）
  if (!isContext && !isGroundBridge) {
    const postGeo = new THREE.BoxGeometry(0.06, 0.24, 0.06)
    for (const side of [-1, 1]) {
      if ((side < 0 && skipSideLeft) || (side > 0 && skipSideRight)) continue
      const rPts = pts.map((p) => {
        const edge = side > 0 ? (p.rw ?? p.w * 0.5) : (p.lw ?? p.w * 0.5)
        const off = side * (edge - 0.25)
        return { p: [p.p[0] + Math.cos(p.az) * off, p.p[1] + 1.18, p.p[2] + Math.sin(p.az) * off], az: p.az, w: 0.1 }
      })
      sweepRibbonToBucket(bRailSteel, rPts, [
        [-0.04, -0.04, 0], [0.04, -0.04, 0.25], [0.04, 0.04, 0.5], [-0.04, 0.04, 0.75],
      ], false, 0.2, true, false)

      let acc = 0
      for (let i = 0; i < rPts.length; i++) {
        if (i > 0) {
          const prev = rPts[i - 1].p
          acc += Math.hypot(rPts[i].p[0] - prev[0], rPts[i].p[2] - prev[2])
        }
        if (i === 0 || i === rPts.length - 1 || acc >= 3.8) {
          acc = 0
          const rp = rPts[i]
          bRailSteel.addGeometry(postGeo, makeMat4([rp.p[0], rp.p[1] - 0.12, rp.p[2]], [0, -rp.az, 0]))
        }
      }
    }
  }
}

// ============================================================================
// 精细 4 编组 CR400BF 复兴号高速动车组（流线型车头 + 受电弓 + 空调导流罩）
// ============================================================================

export function addDetailedFuxingTrain(bBody, bStripe, bGlass, bBogie, bMetal, tMat) {
  const carLen = 20.4
  const gap = 0.35

  // 4 节流线客车车厢（梯形微收口屋顶 + 空调导流罩 + 连续观景窗带 + 中国红金腰带）
  const roofProf = new THREE.Shape()
  roofProf.moveTo(-1.62, 0.55)
  roofProf.lineTo(1.62, 0.55)
  roofProf.lineTo(1.65, 2.85)
  roofProf.quadraticCurveTo(1.55, 3.65, 1.05, 3.82)
  roofProf.lineTo(-1.05, 3.82)
  roofProf.quadraticCurveTo(-1.55, 3.65, -1.65, 2.85)
  roofProf.closePath()

  const carGeo = new THREE.ExtrudeGeometry(roofProf, { depth: carLen, bevelEnabled: false, curveSegments: 5 })
  carGeo.translate(0, 0, -carLen * 0.5)

  for (let c = 0; c < 4; c++) {
    const zOff = (c - 1.5) * (carLen + gap)
    bBody.addGeometry(carGeo, tMat.clone().multiply(makeMat4([0, 0, zOff])))
    // 顶部流线空调罩
    bBody.addGeometry(new THREE.BoxGeometry(1.75, 0.26, carLen * 0.45), tMat.clone().multiply(makeMat4([0, 3.92, zOff])))
    // 中国红/鎏金双色腰带
    bStripe.addGeometry(new THREE.BoxGeometry(3.32, 0.24, carLen + 0.04), tMat.clone().multiply(makeMat4([0, 1.62, zOff])))
    // 连续深黑观景车窗带
    bGlass.addGeometry(new THREE.BoxGeometry(3.33, 0.72, carLen - 1.0), tMat.clone().multiply(makeMat4([0, 2.38, zOff])))
    // 车厢间风挡与转向架裙板
    bBogie.addGeometry(new THREE.BoxGeometry(2.75, 0.58, carLen - 1.6), tMat.clone().multiply(makeMat4([0, 0.36, zOff])))
    if (c < 3) {
      bBogie.addGeometry(new THREE.BoxGeometry(2.85, 2.8, gap + 0.12), tMat.clone().multiply(makeMat4([0, 2.1, zOff + (carLen + gap) * 0.5])))
    }
    // 2# / 3# 车顶高压受电弓
    if (c === 1 || c === 2) {
      const pz = zOff + (c === 1 ? -4.5 : 4.5)
      bMetal.addGeometry(new THREE.BoxGeometry(1.4, 0.14, 1.8), tMat.clone().multiply(makeMat4([0, 3.92, pz])))
      bMetal.addGeometry(new THREE.BoxGeometry(0.12, 1.05, 0.12), tMat.clone().multiply(makeMat4([0, 4.42, pz - 0.3], [0.42, 0, 0])))
      bMetal.addGeometry(new THREE.BoxGeometry(0.12, 1.05, 0.12), tMat.clone().multiply(makeMat4([0, 4.88, pz + 0.15], [-0.52, 0, 0])))
      bMetal.addGeometry(new THREE.BoxGeometry(1.65, 0.08, 0.22), tMat.clone().multiply(makeMat4([0, 5.26, pz + 0.45])))
    }
  }

  // 两端多段收口海豚流线型车头（替代生硬圆锥）
  for (const sgn of [-1, 1]) {
    const zBase = sgn * (2 * (carLen + gap))
    const segs = [
      { dz: 0.0, w: 1.64, hTop: 3.82, hBot: 0.55 },
      { dz: 2.2, w: 1.54, hTop: 3.45, hBot: 0.52 },
      { dz: 4.8, w: 1.32, hTop: 2.55, hBot: 0.48 },
      { dz: 7.4, w: 0.92, hTop: 1.72, hBot: 0.48 },
      { dz: 9.4, w: 0.34, hTop: 1.18, hBot: 0.54 },
    ]
    const rings = segs.map((s) => {
      const z = zBase + sgn * s.dz
      const hw = s.w
      const ht = s.hTop
      const hb = s.hBot
      const hm = hb + (ht - hb) * 0.62
      return [
        [-hw, hb, z, 0],
        [hw, hb, z, 0.25],
        [hw, hm, z, 0.45],
        [hw * 0.68, ht, z, 0.55],
        [-hw * 0.68, ht, z, 0.75],
        [-hw, hm, z, 1.0],
      ]
    })
    const localBkt = new GeoBucket()
    addSweptRingsSharp(localBkt, sgn > 0 ? rings : rings.reverse(), segs.map((s) => s.dz), true, true, 0.1)
    const noseGeo = new THREE.BufferGeometry()
    noseGeo.setAttribute('position', new THREE.Float32BufferAttribute(localBkt.positions, 3))
    noseGeo.setAttribute('normal', new THREE.Float32BufferAttribute(localBkt.normals, 3))
    noseGeo.setAttribute('uv', new THREE.Float32BufferAttribute(localBkt.uvs, 2))
    noseGeo.setIndex(localBkt.indices)
    bBody.addGeometry(noseGeo, tMat)

    // 司机室流线前风挡玻璃
    bGlass.addGeometry(
      new THREE.BoxGeometry(2.35, 0.78, 2.6),
      tMat.clone().multiply(makeMat4([0, 2.72, zBase + sgn * 3.1], [sgn * 0.36, 0, 0])),
    )
    // 车头红色飘带
    bStripe.addGeometry(
      new THREE.BoxGeometry(2.75, 0.22, 6.2),
      tMat.clone().multiply(makeMat4([0, 1.38, zBase + sgn * 3.2], [sgn * 0.08, 0, 0])),
    )
  }
}

// ============================================================================
// 写实立体车辆（轿车 / SUV / 公交车 / 货车 — 赋予 4.06km 高架直观人因尺度）
// ============================================================================

export function addTrafficVehicles(buckets, data) {
  const { bCarWhite, bCarDark, bCarBlue, bCarRed, bGlass, bWheel, bHead, bTail } = buckets
  const routes = []

  const mainBridges = data.bridges.filter((b) => ['S4-4', 'S4-5', 'CRD-MAIN2', 'SUB2-K'].includes(b.id))
  const mainPts = []
  mainBridges.forEach((b) => b.spans.forEach((sp) => sp.pts.forEach((p) => mainPts.push(p))))
  if (mainPts.length > 20) {
    for (const laneOff of [-9.5, -5.5, 5.5, 9.5]) {
      const dir = laneOff > 0 ? 1 : -1
      const pts = (dir > 0 ? mainPts : [...mainPts].reverse()).map((pt) =>
        new THREE.Vector3(pt.p[0] + Math.cos(pt.az) * laneOff, pt.p[1] + 0.05, pt.p[2] + Math.sin(pt.az) * laneOff),
      )
      routes.push({ curve: new THREE.CatmullRomCurve3(pts), count: 16, allowBus: false })
    }
  }

  for (const brId of ['SUB2-Y', 'SUB2-Z']) {
    const br = data.bridges.find((b) => b.id === brId)
    if (!br) continue
    const bPts = []
    br.spans.forEach((sp) => sp.pts.forEach((p) => {
      const midOff = ((p.rw ?? 6) - (p.lw ?? 6)) * 0.5
      bPts.push(new THREE.Vector3(p.p[0] + Math.cos(p.az) * midOff, p.p[1] + 0.05, p.p[2] + Math.sin(p.az) * midOff))
    }))
    if (bPts.length > 6) {
      routes.push({ curve: new THREE.CatmullRomCurve3(brId === 'SUB2-Z' ? [...bPts].reverse() : bPts), count: 5, allowBus: false })
    }
  }

  data.bridges.filter((b) => b.category === 'ramp').forEach((br) => {
    const rPts = []
    br.spans.forEach((sp) => sp.pts.forEach((p) => rPts.push(new THREE.Vector3(p.p[0], p.p[1] + 0.05, p.p[2]))))
    if (rPts.length > 6) routes.push({ curve: new THREE.CatmullRomCurve3(rPts), count: 4, allowBus: false })
  })

  const gRoadPts = []
  data.roads.filter((r) => r.type === 'main_ground').forEach((r) => r.pts.forEach((p) => gRoadPts.push(p)))
  if (gRoadPts.length > 10) {
    for (const side of [-1, 1]) {
      const pts = (side > 0 ? gRoadPts : [...gRoadPts].reverse()).map((pt) => {
        const laneOff = side * ((pt.med || 6.0) * 0.5 + 4.4)
        return new THREE.Vector3(pt.p[0] + Math.cos(pt.az) * laneOff, pt.p[1] + 0.06, pt.p[2] + Math.sin(pt.az) * laneOff)
      })
      routes.push({ curve: new THREE.CatmullRomCurve3(pts), count: 8, allowBus: true })
    }
  }

  const paintBuckets = [bCarWhite, bCarDark, bCarBlue, bCarRed]
  const wGeoCar = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 8)
  wGeoCar.rotateZ(Math.PI / 2)
  const wGeoBus = new THREE.CylinderGeometry(0.45, 0.45, 0.30, 8)
  wGeoBus.rotateZ(Math.PI / 2)

  // 共享轿车流线车身几何
  const sedanProf = new THREE.Shape()
  sedanProf.moveTo(-2.22, 0.34)
  sedanProf.lineTo(2.24, 0.34)
  sedanProf.quadraticCurveTo(2.36, 0.48, 2.30, 0.78)
  sedanProf.lineTo(1.18, 0.96)
  sedanProf.lineTo(0.48, 1.48)
  sedanProf.lineTo(-0.92, 1.48)
  sedanProf.lineTo(-1.70, 1.02)
  sedanProf.lineTo(-2.24, 0.90)
  sedanProf.closePath()
  const sedanGeo = new THREE.ExtrudeGeometry(sedanProf, { depth: 1.76, bevelEnabled: false, curveSegments: 4 })
  sedanGeo.rotateY(-Math.PI / 2)
  sedanGeo.translate(0.88, 0, 0)

  const busBodyGeo = new THREE.BoxGeometry(2.45, 2.55, 9.6)
  const busWinGeo = new THREE.BoxGeometry(2.50, 1.05, 8.4)
  const sedanWinGeo = new THREE.BoxGeometry(1.80, 0.44, 1.92)

  let seed = 4091
  const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646 }
  let vehicleCount = 0

  routes.forEach((rt, rIdx) => {
    for (let i = 0; i < rt.count; i++) {
      const u = (i / rt.count + rand() * 0.04) % 0.96
      const p0 = rt.curve.getPointAt(u)
      const p1 = rt.curve.getPointAt(Math.min(0.995, u + 0.006))
      const yaw = Math.atan2(p1.x - p0.x, p1.z - p0.z)
      const vm = makeParentMat(p0.x, p0.y, p0.z, yaw)
      const isBus = rt.allowBus && i % 4 === 0
      const pBkt = isBus ? bCarBlue : paintBuckets[(rIdx * 5 + i * 3) % paintBuckets.length]

      if (isBus) {
        pBkt.addGeometry(busBodyGeo, vm.clone().multiply(makeMat4([0, 1.65, 0])))
        bGlass.addGeometry(busWinGeo, vm.clone().multiply(makeMat4([0, 2.05, 0.25])))
        for (const wz of [-3.0, 3.0]) {
          for (const wx of [-1.18, 1.18]) bWheel.addGeometry(wGeoBus, vm.clone().multiply(makeMat4([wx, 0.45, wz])))
        }
        bHead.addGeometry(new THREE.BoxGeometry(1.9, 0.22, 0.1), vm.clone().multiply(makeMat4([0, 0.85, 4.82])))
        bTail.addGeometry(new THREE.BoxGeometry(1.9, 0.22, 0.1), vm.clone().multiply(makeMat4([0, 0.95, -4.82])))
      } else {
        const isSuv = i % 3 === 1
        const sY = isSuv ? 1.18 : 1.0
        pBkt.addGeometry(sedanGeo, vm.clone().multiply(makeMat4([0, 0, 0], [0, 0, 0], [1, sY, 1])))
        bGlass.addGeometry(sedanWinGeo, vm.clone().multiply(makeMat4([0, 1.18 * sY, -0.22], [0, 0, 0], [1, sY, 1])))
        for (const wz of [-1.36, 1.36]) {
          for (const wx of [-0.88, 0.88]) bWheel.addGeometry(wGeoCar, vm.clone().multiply(makeMat4([wx, 0.34, wz])))
        }
        for (const lx of [-0.58, 0.58]) {
          bHead.addGeometry(new THREE.BoxGeometry(0.38, 0.13, 0.08), vm.clone().multiply(makeMat4([lx, 0.68, 2.34])))
        }
        bTail.addGeometry(new THREE.BoxGeometry(1.52, 0.12, 0.08), vm.clone().multiply(makeMat4([0, 0.78, -2.28])))
      }
      vehicleCount++
    }
  })
  return vehicleCount
}

// ============================================================================
// 内河航道货运驳船（放置于双桥港与南郊河 Ⅶ级航道水面）
// ============================================================================

export function addCanalBarges(bHull, bCabin, bCargo, waterways) {
  let count = 0
  for (const w of waterways || []) {
    if (w.width < 26) continue
    const dx = w.p1[0] - w.p0[0]
    const dz = w.p1[2] - w.p0[2]
    const len = Math.hypot(dx, dz)
    if (len < 60) continue
    const angle = Math.atan2(dx, dz)
    const ux = dx / len, uz = dz / len
    const bx = (w.p0[0] + w.p1[0]) * 0.5 + ux * 68
    const bz = (w.p0[2] + w.p1[2]) * 0.5 + uz * 68
    const bm = makeParentMat(bx, 2.22, bz, angle)

    // 26m 江南钢质内河货船
    bHull.addGeometry(new THREE.BoxGeometry(5.6, 1.45, 22.0), bm.clone().multiply(makeMat4([0, 0.55, 0])))
    // 尖船首
    bHull.addGeometry(new THREE.ConeGeometry(3.8, 4.6, 4), bm.clone().multiply(makeMat4([0, 0.55, 13.3], [Math.PI / 2, Math.PI / 4, 0], [1.0, 1.0, 0.38])))
    // 白色船尾驾驶室
    bCabin.addGeometry(new THREE.BoxGeometry(4.4, 2.4, 4.2), bm.clone().multiply(makeMat4([0, 2.45, -7.8])))
    // 货舱砂石料堆
    bCargo.addGeometry(new THREE.BoxGeometry(4.6, 1.1, 13.5), bm.clone().multiply(makeMat4([0, 1.45, 1.5])))
    count++
  }
  return count
}
