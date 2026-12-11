/**
 * 南北湖大道全线工程（三标段 4.06 km）高精度三维 BIM 建模脚本 -> .esscene
 *
 * 依据图纸：《建模图纸合集.pdf》（1,455页施工图）及全线三标段参数化建模数据（nanbeihu_bim_model.json）
 *   - 坐标居中：刚体平移至 (0, 0) 中心（X ∈ [-527, +527]m, Z ∈ [-2173, +2173]m），
 *     配置 7,000m × 7,000m 工程网格（gridSize=25, gridDivisions=280），全线完全位于网格与沙盘内！
 *   - 几何精化：
 *     1) 全线主梁/钢箱梁/钢混槽型梁/斜拉桥单箱三室主梁/护栏采用锐利折痕法线扫掠 + 端面封口（零糊边、零空心）
 *     2) 全线桥面真实 3D 交通标线（实线/虚线/双黄线）+ 护栏顶镀锌钢管扶手 + 小箱梁端/中横梁 + 钢箱梁节段肋
 *     3) 33#/34# 40m 转体斜拉桥主塔深度细化：16层索塔锚固钢齿块、128根斜拉索及阻尼器/导管、万吨级球铰8向撑脚、翼缘斜撑肋
 *     4) 7 类雕塑桥墩平滑曲线 + 墩底防撞裙座 + 精细盆式支座（垫石/下钢板/胶鼓/上滑板）+ 抗震挡块
 *     5) S3-3 地面主干路精确物理断面：花岗岩人行道 + 盲道 + 红褐非机动车道 + 侧绿化带 + 6车道标线 + 路口斑马线/停止线
 *     6) 六线高铁 CRTS 轨道板 + 桥面电缆槽与栏杆 + 25kV 接触网三维接触线/承力索/吊弦/绝缘子 + 流线型 CR400 复兴号动车 + 地铁隧道内轨
 *     7) 华伦桁架交安门架、鹅颈式 LED 路灯、3D 玻璃窗带与窗梃城市建筑、多枝干行道乔木、内河驳船与高架立体车流
 *
 * 输出：d:\app\bim开发\scenes\南北湖大道三标段全线模型.esscene
 */

import fs from 'node:fs'
import path from 'node:path'
import * as THREE from '../packages/viewport/node_modules/three/build/three.module.js'
import { applyYinzhuangDrawingCorrections } from './lib/nanbeihu-refine-drawings.mjs'
import {
  GeoBucket,
  makeMat4,
  makeMat4Quat,
  makeParentMat,
  trimSpanEnds,
  addSweptRingsSharp,
  sweepRibbonToBucket,
  addRoadStripeAlong,
  addBridgeDeckDetails,
  addDetailedFuxingTrain,
  addTrafficVehicles,
  addCanalBarges,
} from './lib/nanbeihu-details.mjs'

const round3 = (n) => Math.round(n * 1000) / 1000
const round4 = (n) => Math.round(n * 10000) / 10000

// 全线居中刚体平移量（将原 X∈[-493, 560], Z∈[-1293, 3053] 精确平移至以原点 (0,0) 为中心）
const SHIFT_X = -33.5
const SHIFT_Z = -880.0

function shiftPt(p) {
  if (!Array.isArray(p) || p.length < 3) return
  p[0] = round3(p[0] + SHIFT_X)
  p[2] = round3(p[2] + SHIFT_Z)
}

function recenterModelData(data) {
  for (const br of data.bridges || []) {
    for (const sp of br.spans || []) {
      for (const pt of sp.pts || []) shiftPt(pt.p)
    }
    for (const pr of br.piers || []) shiftPt(pr.p)
  }
  for (const pc of data.planned_context || []) {
    for (const pt of pc.pts || []) shiftPt(pt.p)
  }
  for (const rd of data.roads || []) {
    for (const pt of rd.pts || []) shiftPt(pt.p)
  }
  for (const cr of data.cross_roads || []) {
    shiftPt(cr.p0); shiftPt(cr.p1); shiftPt(cr.center)
  }
  for (const w of data.waterways || []) {
    shiftPt(w.p0); shiftPt(w.p1)
    for (const p of w.revetment_north || []) shiftPt(p)
    for (const p of w.revetment_south || []) shiftPt(p)
  }
  for (const sb of data.sound_barriers || []) {
    for (const it of sb.pts || []) {
      if (Array.isArray(it)) shiftPt(it)
      else shiftPt(it.p)
    }
  }
  for (const net of data.anti_throw_nets || []) {
    for (const pt of net.pts || []) shiftPt(pt.p)
  }
  for (const ej of data.expansion_joints || []) shiftPt(ej.p)
  for (const bs of data.bus_stops || []) shiftPt(bs.p)
  for (const rw of data.retaining_walls || []) {
    for (const pt of rw.pts || []) shiftPt(pt.p)
  }
  for (const gt of data.gantries || []) shiftPt(gt.p)
  for (const lt of data.streetlights || []) shiftPt(lt.p)
  for (const n of data.drainage?.nodes || []) shiftPt(n.p)
  for (const pp of data.drainage?.pipes || []) { shiftPt(pp.p0); shiftPt(pp.p1) }
  for (const bh of data.geology?.boreholes || []) shiftPt(bh.p)
  for (const cb of data.context_buildings || []) shiftPt(cb.p)
  for (const lm of data.landmarks || []) shiftPt(lm.p)
  for (const rl of data.railways || []) {
    for (const pt of rl.pts || []) shiftPt(pt.p)
  }
  for (const tn of data.tunnels || []) {
    for (const p of tn.pts || []) shiftPt(p)
  }
}

function ptSegDistXZ(px, pz, x0, z0, x1, z1) {
  const vx = x1 - x0
  const vz = z1 - z0
  const L2 = vx * vx + vz * vz
  const t = L2 < 1e-6 ? 0 : Math.max(0, Math.min(1, ((px - x0) * vx + (pz - z0) * vz) / L2))
  return { dist: Math.hypot(px - (x0 + t * vx), pz - (z0 + t * vz)), t }
}

function smoothBell(s, center, halfSpan) {
  const d = Math.abs(s - center) / Math.max(1e-3, halfSpan)
  if (d >= 1.0) return 0
  return 0.5 * (1.0 + Math.cos(Math.PI * d))
}

/**
 * 工程冲突消解与线位平顺协调（基于施工图净空与断面边界）：
 *  1) 33#/34# 斜拉桥转体基础处：地面主路向两侧顺畅鼓肚绕行（中分带 4m -> 21.5m），彻底消除转体承台/反力座占道
 *  2) 河道延长与规划横一路避让尹庄浜、东辅道北端避让驳岸、规划站南路顺接 Y/Z 线地面通道标高
 *  3) 门架/匝道墩柱严密避让地面机动车道与非机动车道（超宽门架自动跨过路面，双柱门架跨过 Y/Z 线）
 */
function harmonizeEngineeringData(data) {
  // 1) 河道适度延展至红线外侧，形成完整水系廊道
  for (const ww of data.waterways || []) {
    const dx = ww.p1[0] - ww.p0[0]
    const dz = ww.p1[2] - ww.p0[2]
    const len = Math.hypot(dx, dz)
    if (len > 10) {
      const ux = dx / len, uz = dz / len
      const ext = 90.0
      ww.p0[0] = round3(ww.p0[0] - ux * ext)
      ww.p0[2] = round3(ww.p0[2] - uz * ext)
      ww.p1[0] = round3(ww.p1[0] + ux * ext)
      ww.p1[2] = round3(ww.p1[2] + uz * ext)
    }
  }

  const wwYin = (data.waterways || []).find((w) => w.id === 'RIVER-YINZHUANG')

  // 2) 规划横一路向西截断于尹庄浜东岸护岸外 14m，避免直插河道水体
  if (wwYin) {
    for (const cr of data.cross_roads || []) {
      if (cr.kind === 'T_wk') {
        const vx = cr.p1[0] - cr.p0[0]
        const vz = cr.p1[2] - cr.p0[2]
        let maxOkT = 1.0
        for (let step = 0; step <= 80; step++) {
          const t = step / 80
          const px = cr.p0[0] + vx * t
          const pz = cr.p0[2] + vz * t
          const { dist } = ptSegDistXZ(px, pz, wwYin.p0[0], wwYin.p0[2], wwYin.p1[0], wwYin.p1[2])
          if (dist < wwYin.width * 0.5 + 15.5) {
            maxOkT = Math.max(0.25, (step - 1) / 80)
            break
          }
        }
        cr.p1[0] = round3(cr.p0[0] + vx * maxOkT)
        cr.p1[2] = round3(cr.p0[2] + vz * maxOkT)
      }
    }

    // 东辅道南段起点（S4-8 桥台南侧）略微退后 1.8m 至驳岸顶后，消除插入水面
    const ek2 = (data.roads || []).find((r) => r.id === 'ROAD-EK-2')
    if (ek2 && ek2.pts.length > 3) {
      ek2.pts = ek2.pts.filter((pt) => {
        if (pt.s > 590) return true
        return ptSegDistXZ(pt.p[0], pt.p[2], wwYin.p0[0], wwYin.p0[2], wwYin.p1[0], wwYin.p1[2]).dist >= wwYin.width * 0.5 + 1.5
      })
    }
  }

  // 2b) 西辅道 WK-1 / WK-2 端头尖刺退让于 S3-3 人行道/盲道/公交站外侧，避免斜刺入盲道与候车亭
  const wk1 = (data.roads || []).find((r) => r.id === 'ROAD-WK-1')
  if (wk1 && wk1.pts.length > 6) {
    wk1.pts = wk1.pts.filter((pt) => pt.s >= 518.0)
  }
  const wk2 = (data.roads || []).find((r) => r.id === 'ROAD-WK-2')
  if (wk2 && wk2.pts.length > 6) {
    wk2.pts = wk2.pts.filter((pt) => pt.s <= 972.0)
  }

  // 3) 规划站南路标高与 Y/Z 线桥下地面通道齐平（3.20m），消除平交口错台
  for (const cr of data.cross_roads || []) {
    if ((cr.sta_num || 0) >= 3800) {
      cr.p0[1] = 3.20
      cr.p1[1] = 3.20
      if (cr.center) cr.center[1] = 3.20
    }
  }

  // 4) 33#/34# 斜拉桥主塔处地面主干路中央隔离岛平顺加宽（med: 4.0m -> 21.5m, 半宽: 17.5m -> 26.25m）
  const sub2Gnd = (data.roads || []).find((r) => r.id === 'ROAD-SUB2-GND-K')
  if (sub2Gnd) {
    for (const pt of sub2Gnd.pts) {
      const f = Math.max(smoothBell(pt.s, 3289.72, 74.0), smoothBell(pt.s, 3489.72, 74.0))
      if (f > 0) {
        pt.med = round3(4.0 + 17.5 * f)
        const hw = round3(17.5 + 8.75 * f)
        pt.lw = hw
        pt.rw = hw
        pt.w = round3(hw * 2)
      }
    }
  }

  // 5) 门架桥墩立柱避让地面车行道（CRD-MAIN2-P24~P27, SUB2-K-31#, SUB2-Y-36#..43#, SUB2-Z-36#..43#）
  const crdMain2 = (data.bridges || []).find((b) => b.id === 'CRD-MAIN2')
  if (crdMain2) {
    for (const pr of crdMain2.piers) {
      if (pr.idx >= 24 && pr.idx <= 27 && pr.portal_cols) {
        const outX = pr.idx === 24 ? 21.2 : 19.4
        pr.portal_cols = [-outX, 0.0, outX]
        pr.cap_l = Math.max(pr.cap_l || 20.2, outX + 1.2)
        pr.cap_r = Math.max(pr.cap_r || 20.2, outX + 1.2)
      }
    }
  }
  const sub2K = (data.bridges || []).find((b) => b.id === 'SUB2-K')
  if (sub2K) {
    for (const pr of sub2K.piers) {
      if (pr.id === 'SUB2-K-31#' && pr.portal_cols) {
        pr.portal_cols = [-19.4, 0.0, 19.4]
        pr.cap_r = 20.6
      }
    }
  }
  const sub2Y = (data.bridges || []).find((b) => b.id === 'SUB2-Y')
  if (sub2Y) {
    for (const pr of sub2Y.piers) {
      if (pr.type === 'portal_3col' && pr.portal_cols && pr.portal_cols.length === 3 && pr.s < 3860) {
        // 取消落在 Y 线桥下机动车道中央的中柱，改为两柱跨路门架（内侧 -1.2m 站中分带 + 外侧 rw+1.2m 站路外）
        pr.portal_cols = [pr.portal_cols[0], pr.rw + 1.0]
        pr.cap_r = Math.max(pr.cap_r || pr.rw, pr.rw + 2.2)
      }
    }
  }
  const sub2Z = (data.bridges || []).find((b) => b.id === 'SUB2-Z')
  if (sub2Z) {
    for (const pr of sub2Z.piers) {
      if (pr.type === 'portal_3col' && pr.portal_cols && pr.portal_cols.length === 3 && pr.s < 3860) {
        pr.portal_cols = [-pr.lw - 1.0, pr.portal_cols[2]]
        pr.cap_l = Math.max(pr.cap_l || pr.lw, pr.lw + 2.2)
      }
    }
  }

  // 6) 匝道合流端与主线/主匝道无缝平齐（消除 S6-3-5 -> S6-3-3 及 CRD-R3 -> S4-5 端头错缝与外露支座）
  const r3 = (data.bridges || []).find((b) => b.id === 'S6-3-3')
  const r5 = (data.bridges || []).find((b) => b.id === 'S6-3-5')
  if (r3 && r5 && r3.spans?.[9] && r3.spans?.[10] && r5.spans?.length) {
    const sp9 = r3.spans[9]
    const sp10 = r3.spans[10]
    const sp5 = r5.spans[r5.spans.length - 1]
    const m0 = sp10.pts[0]
    const rx = Math.cos(m0.az)
    const rz = Math.sin(m0.az)
    const innerLat = sp9.pts[sp9.pts.length - 1].rw ?? 4.625
    const outerLat = m0.rw ?? 13.535
    const midLat = (innerLat + outerLat) * 0.5
    const halfW = (outerLat - innerLat) * 0.5
    const last = sp5.pts[sp5.pts.length - 1]
    last.p = [round3(m0.p[0] + rx * midLat), m0.p[1], round3(m0.p[2] + rz * midLat)]
    last.az = m0.az
    last.lw = round3(halfW)
    last.rw = round3(halfW)
    last.w = round3(halfW * 2)
    if (sp5.pts.length >= 2) {
      const prev = sp5.pts[sp5.pts.length - 2]
      const midHalf = round3((4.25 + halfW) * 0.5)
      prev.lw = midHalf
      prev.rw = midHalf
      prev.w = round3(midHalf * 2)
    }
  }
  const s45 = (data.bridges || []).find((b) => b.id === 'S4-5')
  const crdR3 = (data.bridges || []).find((b) => b.id === 'CRD-R3')
  if (s45 && crdR3 && s45.spans?.length && crdR3.spans?.length) {
    const mEnd = s45.spans[s45.spans.length - 1].pts.at(-1)
    const rEnd = crdR3.spans[crdR3.spans.length - 1].pts.at(-1)
    const rx = Math.cos(mEnd.az)
    const rz = Math.sin(mEnd.az)
    const mLw = mEnd.lw ?? mEnd.w * 0.5
    const rHalf = (rEnd.w ?? 9.0) * 0.5
    const offset = -(mLw - rHalf)
    rEnd.p = [round3(mEnd.p[0] + rx * offset), mEnd.p[1], round3(mEnd.p[2] + rz * offset)]
    rEnd.az = mEnd.az + Math.PI
  }

  // 6b) 2#匝道与C匝道分流加宽与分流鼻无缝衔接（S6-3-7 span[3..5] 2#K0+084.214~2#K0+175 -> S6-3-4 span[0]）
  const r2 = (data.bridges || []).find((b) => b.id === 'S6-3-7')
  const rC = (data.bridges || []).find((b) => b.id === 'S6-3-4')
  if (r2 && rC && r2.spans?.length >= 6 && rC.spans?.length) {
    const sStart = 84.214
    const sSplit = r2.spans[5].s1
    const splitPt = r2.spans[5].pts[r2.spans[5].pts.length - 1]
    const rx = Math.cos(splitPt.az)
    const rz = Math.sin(splitPt.az)
    const c0 = rC.spans[0].pts[0]
    const cLat = (c0.p[0] - splitPt.p[0]) * rx + (c0.p[2] - splitPt.p[2]) * rz
    const targetRw = round3(cLat + (c0.rw ?? 4.25))
    const smoothT = (s) => {
      const t = Math.max(0, Math.min(1, (s - sStart) / Math.max(1e-3, sSplit - sStart)))
      return t * t * (3 - 2 * t)
    }
    for (const si of [3, 4, 5]) {
      const sp = r2.spans[si]
      sp.girder_count = si === 3 ? 4 : (si === 4 ? 5 : 6)
      for (const pt of sp.pts) {
        pt.lw = 4.25
        pt.rw = round3(4.25 + (targetRw - 4.25) * smoothT(pt.s))
        pt.w = round3(pt.lw + pt.rw)
      }
    }
    for (const pr of r2.piers || []) {
      if (pr.s >= sStart && pr.s <= sSplit + 0.01) {
        const rw = round3(4.25 + (targetRw - 4.25) * smoothT(pr.s))
        pr.lw = 4.25
        pr.rw = rw
        pr.w = round3(4.25 + rw)
        pr.cap_l = 3.925
        pr.cap_r = pr.id === 'S6-3-7-P6' ? 7.08 : round3(Math.max(3.8, rw - 0.325))
      }
    }
    const dy0 = round3(splitPt.p[1] - c0.p[1])
    const cSpan0 = rC.spans[0]
    c0.p = [round3(splitPt.p[0] + rx * cLat), splitPt.p[1], round3(splitPt.p[2] + rz * cLat)]
    c0.az = splitPt.az
    for (let i = 1; i < cSpan0.pts.length; i++) {
      const pt = cSpan0.pts[i]
      const frac = Math.max(0, Math.min(1, (pt.s - cSpan0.s0) / Math.max(1e-3, cSpan0.s1 - cSpan0.s0)))
      pt.p[1] = round3(pt.p[1] + dy0 * (1 - frac))
    }
    if (rC.piers?.[0]) {
      const p0 = rC.piers[0]
      p0.p = [c0.p[0], round3(c0.p[1] - 1.98), c0.p[2]]
      p0.az = c0.az
      p0.z_deck = round3(c0.p[1])
      p0.cap_l = 2.80
      p0.cap_r = 3.925
    }
  }
}

// ============================================================================
// 1. 锐利折痕 + 端面封口的专业桥梁主梁扫掠构造器
// ============================================================================

function sweepSteelTroughToBucket(bucket, pts, frac01, edgeMargin, webHalfW, topY, maxBotY, haunchFn) {
  const nPts = pts.length
  if (nPts < 2) return
  const tf = webHalfW + 0.24
  const bf = webHalfW + 0.20
  const st = webHalfW + 0.12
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
    const rx = Math.cos(pt.az), rz = Math.sin(pt.az)
    const lw = pt.lw !== undefined ? pt.lw : (pt.w || 9.0) * 0.5
    const rw = pt.rw !== undefined ? pt.rw : (pt.w || 9.0) * 0.5
    const minC = -lw + edgeMargin
    const maxC = rw - edgeMargin
    const latC = minC + (maxC - minC) * frac01
    const tFrac = nPts > 1 ? i / (nPts - 1) : 0
    const dBot = maxBotY * haunchFn(tFrac)
    const webH = Math.abs(dBot - topY)
    const yStiffTop = topY - webH * 0.30
    const yStiffBot = topY - webH * 0.36

    const prof = [
      [latC - tf, topY, 0.00],
      [latC - tf, topY - 0.10, 0.04],
      [latC - webHalfW, topY - 0.10, 0.08],
      [latC - webHalfW, yStiffTop, 0.20],
      [latC - st, yStiffTop, 0.23],
      [latC - st, yStiffBot, 0.26],
      [latC - webHalfW, yStiffBot, 0.29],
      [latC - webHalfW, dBot + 0.12, 0.42],
      [latC - bf, dBot + 0.12, 0.45],
      [latC - bf, dBot, 0.48],
      [latC + bf, dBot, 0.52],
      [latC + bf, dBot + 0.12, 0.55],
      [latC + webHalfW, dBot + 0.12, 0.58],
      [latC + webHalfW, yStiffBot, 0.71],
      [latC + st, yStiffBot, 0.74],
      [latC + st, yStiffTop, 0.77],
      [latC + webHalfW, yStiffTop, 0.80],
      [latC + webHalfW, topY - 0.10, 0.92],
      [latC + tf, topY - 0.10, 0.96],
      [latC + tf, topY, 1.00],
    ]
    rings[i] = prof.map(([lat, dy, u]) => [pt.p[0] + rx * lat, pt.p[1] + dy, pt.p[2] + rz * lat, u])
  }
  addSweptRingsSharp(bucket, rings, cumLens, true, true, 0.08)
}

function sweepClosedSteelBoxToBucket(bucket, bStiff, pts, depthMid, depthPier, spanPosInLink) {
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
    const rx = Math.cos(pt.az), rz = Math.sin(pt.az)
    const t = nPts > 1 ? i / (nPts - 1) : 0
    let haunch = 0
    if (spanPosInLink === 0) haunch = Math.pow(t, 2.2)
    else if (spanPosInLink === 1) haunch = Math.pow(Math.abs(t - 0.5) * 2.0, 2.0)
    else haunch = Math.pow(1.0 - t, 2.2)

    const curD = depthMid + (depthPier - depthMid) * haunch
    const lw = pt.lw || 4.625
    const rw = pt.rw || 4.625
    const prof = [
      [-lw, -0.05, 0.00],
      [-lw, -0.28, 0.05],
      [-lw + 1.55, -0.78, 0.18],
      [-lw + 1.62, -curD + 0.35, 0.32],
      [-lw + 1.88, -curD, 0.38],
      [rw - 1.88, -curD, 0.62],
      [rw - 1.62, -curD + 0.35, 0.68],
      [rw - 1.55, -0.78, 0.82],
      [rw, -0.28, 0.95],
      [rw, -0.05, 1.00],
    ]
    rings[i] = prof.map(([lat, dy, u]) => [pt.p[0] + rx * lat, pt.p[1] + dy, pt.p[2] + rz * lat, u])

    // 每 ~12m 添加一道流线型外部节段环向焊缝加强带
    if (i > 0 && i < nPts - 1 && i % 4 === 0) {
      const wBot = (rw + lw) - 3.6
      bStiff.addGeometry(
        new THREE.BoxGeometry(wBot + 0.12, 0.14, 0.24),
        makeMat4([pt.p[0] + rx * ((rw - lw) * 0.5), pt.p[1] - curD - 0.04, pt.p[2] + rz * ((rw - lw) * 0.5)], [0, -pt.az, 0]),
      )
    }
  }
  addSweptRingsSharp(bucket, rings, cumLens, true, true, 0.06)
}

function sweepTwinSteelBoxToBucket(bucket, bStiff, pts, depth = 3.50, isTwin = true) {
  const nPts = pts.length
  if (nPts < 2) return

  if (!isTwin) {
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
      const rx = Math.cos(pt.az), rz = Math.sin(pt.az)
      const lw = pt.lw ?? pt.w * 0.5
      const rw = pt.rw ?? pt.w * 0.5
      const prof = [
        [-lw, -0.05, 0.00],
        [-lw, -0.30, 0.04],
        [-lw + 2.40, -0.95, 0.14],
        [-lw + 3.10, -depth, 0.25],
        [rw - 3.10, -depth, 0.75],
        [rw - 2.40, -0.95, 0.86],
        [rw, -0.30, 0.96],
        [rw, -0.05, 1.00],
      ]
      rings[i] = prof.map(([lat, dy, u]) => [pt.p[0] + rx * lat, pt.p[1] + dy, pt.p[2] + rz * lat, u])
      if (i > 0 && i < nPts - 1 && i % 4 === 0) {
        bStiff.addGeometry(
          new THREE.BoxGeometry(Math.max(2, lw + rw - 6.0), 0.14, 0.26),
          makeMat4([pt.p[0] + rx * ((rw - lw) * 0.5), pt.p[1] - depth - 0.04, pt.p[2] + rz * ((rw - lw) * 0.5)], [0, -pt.az, 0]),
        )
      }
    }
    addSweptRingsSharp(bucket, rings, cumLens, true, true, 0.06)
  } else {
    for (const half of [-1, 1]) {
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
        const rx = Math.cos(pt.az), rz = Math.sin(pt.az)
        const lw = pt.lw ?? pt.w * 0.5
        const rw = pt.rw ?? pt.w * 0.5
        const gap = 0.28
        const xMin = half < 0 ? -lw : gap
        const xMax = half < 0 ? -gap : rw
        const spanW = xMax - xMin
        const cant = Math.min(2.3, spanW * 0.18)
        const prof = [
          [xMin, -0.05, 0.00],
          [xMin, -0.28, 0.05],
          [xMin + cant, -0.88, 0.16],
          [xMin + cant + 0.5, -depth, 0.28],
          [xMax - cant - 0.5, -depth, 0.72],
          [xMax - cant, -0.88, 0.84],
          [xMax, -0.28, 0.95],
          [xMax, -0.05, 1.00],
        ]
        rings[i] = prof.map(([lat, dy, u]) => [pt.p[0] + rx * lat, pt.p[1] + dy, pt.p[2] + rz * lat, u])
      }
      addSweptRingsSharp(bucket, rings, cumLens, true, true, 0.06)
    }
  }
}

function sweepCableStayedBoxToBucket(bucket, pts, depthMid = 4.0, depthPier = 8.5, csRole = 'main') {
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
    const rx = Math.cos(pt.az), rz = Math.sin(pt.az)
    const t = nPts > 1 ? i / (nPts - 1) : 0
    let haunch = 0
    if (csRole === 'side_north') haunch = Math.pow(Math.max(0, (t - 0.12) / 0.88), 2.1)
    else if (csRole === 'side_south') haunch = Math.pow(Math.max(0, (0.88 - t) / 0.88), 2.1)
    else {
      const distMid = Math.abs(t - 0.5) * 2.0
      haunch = Math.pow(Math.max(0, (distMid - 0.14) / 0.86), 2.0)
    }
    const curD = depthMid + (depthPier - depthMid) * haunch
    const lw = pt.lw ?? 17.46
    const rw = pt.rw ?? 17.46
    const prof = [
      [-lw, -0.05, 0.00],
      [-lw, -0.38, 0.04],
      [-lw + 3.80, -1.05, 0.14],
      [-lw + 6.95, -curD, 0.30],
      [rw - 6.95, -curD, 0.70],
      [rw - 3.80, -1.05, 0.86],
      [rw, -0.38, 0.96],
      [rw, -0.05, 1.00],
    ]
    rings[i] = prof.map(([lat, dy, u]) => [pt.p[0] + rx * lat, pt.p[1] + dy, pt.p[2] + rz * lat, u])

    // S4-2-02 3.8m 悬臂翼缘板下预应力斜撑加劲肋（每 4.5m 一道，极大提升桥底仰视建筑韵律！）
    if (i > 0 && i < nPts - 1 && i % 2 === 0) {
      const ribMat = makeParentMat(pt.p[0], pt.p[1], pt.p[2], -pt.az)
      for (const sgn of [-1, 1]) {
        const edge = sgn < 0 ? lw : rw
        bucket.addGeometry(
          new THREE.BoxGeometry(3.4, 0.45, 0.28),
          ribMat.clone().multiply(makeMat4([sgn * (edge - 2.05), -0.82, 0], [0, 0, sgn * 0.22])),
        )
      }
    }
  }
  addSweptRingsSharp(bucket, rings, cumLens, true, true, 0.05)
}

function sweepRibToBucket(bucket, pts, frac01, edgeMargin, topHalfW, botHalfW, topY, botY) {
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
    const rx = Math.cos(pt.az), rz = Math.sin(pt.az)
    const lw = pt.lw !== undefined ? pt.lw : (pt.w || 9.0) * 0.5
    const rw = pt.rw !== undefined ? pt.rw : (pt.w || 9.0) * 0.5
    const minC = -lw + edgeMargin
    const maxC = rw - edgeMargin
    const latC = minC + (maxC - minC) * frac01
    const prof = [
      [latC - topHalfW, topY, 0.0],
      [latC - botHalfW, botY, 0.3],
      [latC + botHalfW, botY, 0.7],
      [latC + topHalfW, topY, 1.0],
    ]
    rings[i] = prof.map(([lat, dy, u]) => [pt.p[0] + rx * lat, pt.p[1] + dy, pt.p[2] + rz * lat, u])
  }
  addSweptRingsSharp(bucket, rings, cumLens, true, true, 0.06)
}

// Open-cell box beam: 200 mm webs and 180 mm bottom plate at midspan, as
// shown on ST1-1-2. The exact longitudinal variation remains a simplification.
function sweepAuxHollowBox(bucket, pts, centerOffset, depth) {
  const rings = [], distances = []
  let distance = 0
  for (let i = 0; i < pts.length; i++) {
    const pt = pts[i]
    if (i) distance += Math.hypot(pt.p[0]-pts[i-1].p[0],pt.p[1]-pts[i-1].p[1],pt.p[2]-pts[i-1].p[2])
    distances.push(distance)
    const rx = Math.cos(pt.az), rz = Math.sin(pt.az)
    const profile = [
      [-1.02,-0.36],[-0.82,-0.36],[-0.39,-depth+0.18],
      [0.39,-depth+0.18],[0.82,-0.36],[1.02,-0.36],
      [0.54,-depth],[-0.54,-depth],
    ]
    rings.push(profile.map(([x,y], j) => [pt.p[0]+rx*(centerOffset+x),pt.p[1]+y,pt.p[2]+rz*(centerOffset+x),j/8]))
  }
  addSweptRingsSharp(bucket, rings, distances, true, false, 0.06)
  // End diaphragms close the cell without filling its lengthwise interior.
  const first = rings[0], last = rings.at(-1)
  bucket.addQuad(first[1],first[2],first[3],first[4])
  bucket.addQuad(last[4],last[3],last[2],last[1])
}

// An array of hollow precast slabs for the existing Yinzhuang bridge.
// Individual web thicknesses and slab count remain preliminary pending the
// fabrication detail; the drawing identifies the deck as hollow slabs.
function sweepYinzhuangHollowSlabs(bucket, pts, depth) {
  const count = 40
  for (let cell = 0; cell < count; cell++) {
    const rings = [], distances = []
    let distance = 0
    for (let i=0; i<pts.length; i++) {
      const pt=pts[i]
      if(i) distance += Math.hypot(pt.p[0]-pts[i-1].p[0],pt.p[1]-pts[i-1].p[1],pt.p[2]-pts[i-1].p[2])
      distances.push(distance)
      const lw=pt.lw ?? pt.w*0.5, rw=pt.rw ?? pt.w*0.5
      const usable=lw+rw-0.8, width=usable/count-0.015
      const center=-lw+0.4+(cell+0.5)*usable/count
      const half=width*0.5, web=Math.min(0.12,width*0.2), rx=Math.cos(pt.az),rz=Math.sin(pt.az)
      const shape=[[-half,-0.36],[-half+web,-0.36],[-half+web,-depth+0.12],[half-web,-depth+0.12],[half-web,-0.36],[half,-0.36],[half,-depth],[-half,-depth]]
      rings.push(shape.map(([x,y],j)=>[pt.p[0]+rx*(center+x),pt.p[1]+y,pt.p[2]+rz*(center+x),j/8]))
    }
    addSweptRingsSharp(bucket,rings,distances,true,false,0.06)
    const first=rings[0],last=rings.at(-1)
    bucket.addQuad(first[1],first[2],first[3],first[4])
    bucket.addQuad(last[4],last[3],last[2],last[1])
  }
}

function slicePointsByStation(pts,start,end) {
  const at = s => {
    let i=0
    while(i<pts.length-2 && pts[i+1].s<s) i++
    const a=pts[i],b=pts[i+1],t=(s-a.s)/(b.s-a.s)
    return {...a,s,p:a.p.map((v,j)=>v+(b.p[j]-v)*t),az:a.az+(b.az-a.az)*t,
      lw:a.lw+(b.lw-a.lw)*t,rw:a.rw+(b.rw-a.rw)*t,w:a.w+(b.w-a.w)*t}
  }
  return [at(start),...pts.filter(p=>p.s>start && p.s<end),at(end)]
}

// ============================================================================
// 2. 高平滑度雕塑桥墩几何构造器（S4-4-7 / S4-5-4 / S4-5-7 / S6-3-2-6 / S4-2-02）
// ============================================================================

function createChamferedColGeo(colH, halfW = 0.96, halfD = 0.96, ch = 0.22) {
  const cs = new THREE.Shape()
  cs.moveTo(-halfW + ch, -halfD)
  cs.lineTo(halfW - ch, -halfD)
  cs.lineTo(halfW, -halfD + ch)
  cs.lineTo(halfW, halfD - ch)
  cs.lineTo(halfW - ch, halfD)
  cs.lineTo(-halfW + ch, halfD)
  cs.lineTo(-halfW, halfD - ch)
  cs.lineTo(-halfW, -halfD + ch)
  cs.closePath()
  const geo = new THREE.ExtrudeGeometry(cs, { depth: Math.max(1.2, colH) + 1.25, bevelEnabled: false, curveSegments: 6 })
  geo.rotateX(-Math.PI / 2)
  geo.translate(0, -1.25, 0)
  return geo
}

function createAsymCapBeamGeo(hTotal, capL, capR, seatHalf = 4.4, capCenterH = 2.60, capEdgeH = 1.60, depthZ = 2.60, seatCenterX = 0) {
  const yCapBotC = hTotal - capCenterH
  const yCapBotE = hTotal - capEdgeH
  const dropL = Math.min(0.35, capL * 0.018)
  const dropR = Math.min(0.35, capR * 0.018)
  const sL = Math.max(-capL + 0.8, seatCenterX - seatHalf)
  const sR = Math.min(capR - 0.8, seatCenterX + seatHalf)

  const capShape = new THREE.Shape()
  capShape.moveTo(-capL, hTotal - dropL)
  capShape.lineTo(0, hTotal)
  capShape.lineTo(capR, hTotal - dropR)
  capShape.lineTo(capR, yCapBotE + 0.16)
  capShape.quadraticCurveTo(capR, yCapBotE, capR - 0.24, yCapBotE)
  capShape.lineTo(sR, yCapBotC)
  capShape.lineTo(sL, yCapBotC)
  capShape.lineTo(-capL + 0.24, yCapBotE)
  capShape.quadraticCurveTo(-capL, yCapBotE, -capL, yCapBotE + 0.16)
  capShape.closePath()

  const capGeo = new THREE.ExtrudeGeometry(capShape, {
    depth: depthZ,
    bevelEnabled: true,
    bevelThickness: 0.10,
    bevelSize: 0.08,
    bevelSegments: 2,
    curveSegments: 8,
  })
  capGeo.translate(0, 0, -depthZ * 0.5)
  return { capGeo, yCapBotC, yCapBotE }
}

function createFlutedSinglePierGeometry(hTotal, capL, capR) {
  const { capGeo, yCapBotC } = createAsymCapBeamGeo(hTotal, capL, capR, 2.8, 2.55, 1.60, 2.55)
  const stemH = Math.max(2.0, yCapBotC + 0.25)
  const hw = 2.25, hd = 0.90, ch = 0.25
  const sh = new THREE.Shape()
  sh.moveTo(-hw + ch, -hd)
  sh.lineTo(-0.55, -hd); sh.lineTo(-0.35, -hd + 0.20); sh.lineTo(0.35, -hd + 0.20); sh.lineTo(0.55, -hd)
  sh.lineTo(hw - ch, -hd); sh.lineTo(hw, -hd + ch)
  sh.lineTo(hw, hd - ch); sh.lineTo(hw - ch, hd)
  sh.lineTo(0.55, hd); sh.lineTo(0.35, hd - 0.20); sh.lineTo(-0.35, hd - 0.20); sh.lineTo(-0.55, hd)
  sh.lineTo(-hw + ch, hd); sh.lineTo(-hw, hd - ch)
  sh.lineTo(-hw, -hd + ch); sh.closePath()
  const shaftGeo = new THREE.ExtrudeGeometry(sh, { depth: stemH + 1.25, bevelEnabled: false })
  shaftGeo.rotateX(-Math.PI / 2)
  shaftGeo.translate(0, -1.25, 0)
  return { capGeo, shaftGeo, yCapBotC }
}

function createMonolithYPierGeometry(hTotal, capL, capR, mainX = 0) {
  const { capGeo, yCapBotC, yCapBotE } = createAsymCapBeamGeo(hTotal, capL, capR, 4.4, 2.60, 1.65, 2.55, mainX)
  const stemHalfBot = 2.15
  const stemH = Math.max(2.2, yCapBotC + 0.28)
  const ySplit = stemH * 0.34
  const topArmOuter = 4.15
  const topArmInner = 2.25
  const vValleyY = stemH * 0.48

  const yShape = new THREE.Shape()
  yShape.moveTo(-stemHalfBot, -1.25)
  yShape.lineTo(stemHalfBot, -1.25)
  yShape.lineTo(stemHalfBot, ySplit)
  yShape.quadraticCurveTo(stemHalfBot + 0.18, ySplit + (stemH - ySplit) * 0.35, topArmOuter, stemH)
  yShape.lineTo(topArmInner, stemH)
  yShape.lineTo(0.28, vValleyY + 0.34)
  yShape.quadraticCurveTo(0, vValleyY, -0.28, vValleyY + 0.34)
  yShape.lineTo(-topArmInner, stemH)
  yShape.lineTo(-topArmOuter, stemH)
  yShape.quadraticCurveTo(-stemHalfBot - 0.18, ySplit + (stemH - ySplit) * 0.35, -stemHalfBot, ySplit)
  yShape.closePath()

  const yGeo = new THREE.ExtrudeGeometry(yShape, {
    depth: 1.85,
    bevelEnabled: true,
    bevelThickness: 0.12,
    bevelSize: 0.10,
    bevelSegments: 2,
    curveSegments: 8,
  })
  yGeo.translate(mainX, 0, -1.85 * 0.5)
  return { capGeo, yGeo, yCapBotC, yCapBotE }
}

function createHPierGeometry(hTotal, capL, capR) {
  const { capGeo, yCapBotC, yCapBotE } = createAsymCapBeamGeo(hTotal, capL, capR, 4.9, 2.75, 1.65, 2.65)
  const colH = Math.max(2.0, yCapBotC + 0.25)
  const colGeo = createChamferedColGeo(colH, 1.18, 0.98, 0.24)

  const archTopY = yCapBotC + 0.25
  const archBotY = Math.max(2.0, yCapBotC - 1.35)
  const archShape = new THREE.Shape()
  archShape.moveTo(-2.5, archTopY)
  archShape.lineTo(2.5, archTopY)
  archShape.lineTo(2.5, archBotY)
  archShape.quadraticCurveTo(0, archBotY + 0.85, -2.5, archBotY)
  archShape.closePath()
  const tieGeo = new THREE.ExtrudeGeometry(archShape, {
    depth: 1.92,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.06,
    bevelSegments: 2,
    curveSegments: 8,
  })
  tieGeo.translate(0, 0, -1.92 * 0.5)
  return { capGeo, colGeo, tieGeo, yCapBotC, yCapBotE }
}

function createRampHammerheadPierGeometry(hTotal, capW, halfCapL = capW * 0.5, halfCapR = capW * 0.5) {
  const capCenterH = 1.78
  const capTipH = 1.15
  const yCapBotCenter = hTotal - capCenterH
  const yCapBotTip = hTotal - capTipH
  const colHalfW = capW > 12.5 ? 1.25 : 1.08

  const capShape = new THREE.Shape()
  capShape.moveTo(-halfCapL, hTotal)
  capShape.lineTo(halfCapR, hTotal)
  capShape.lineTo(halfCapR - 0.18, yCapBotTip + 0.12)
  capShape.quadraticCurveTo(halfCapR - 0.22, yCapBotTip, halfCapR - 0.38, yCapBotTip)
  capShape.lineTo(colHalfW + 0.2, yCapBotCenter)
  capShape.lineTo(-colHalfW - 0.2, yCapBotCenter)
  capShape.lineTo(-halfCapL + 0.38, yCapBotTip)
  capShape.quadraticCurveTo(-halfCapL + 0.22, yCapBotTip, -halfCapL + 0.18, yCapBotTip + 0.12)
  capShape.closePath()

  const capGeo = new THREE.ExtrudeGeometry(capShape, {
    depth: 2.35,
    bevelEnabled: true,
    bevelThickness: 0.10,
    bevelSize: 0.08,
    bevelSegments: 2,
    curveSegments: 8,
  })
  capGeo.translate(0, 0, -2.35 * 0.5)
  const colH = Math.max(1.5, yCapBotCenter + 0.3)
  const colGeo = createChamferedColGeo(colH, colHalfW, 0.95, 0.25)
  return { capGeo, colGeo, colHalfW }
}

// ============================================================================
// 3. 场景文档构建主流程
// ============================================================================

function buildSceneDocument(data) {
  const now = Date.now()
  const doc = {
    formatVersion: '1.0',
    meta: {
      id: `scene-nanbeihu-${now.toString(36)}`,
      name: '南北湖大道全线工程 · 三标段精细三维 BIM 模型（4.06km）',
      projectName: '南北湖大道余新镇北段（公规院段+铁设院段）+ 嘉兴南站Ⅱ型枢纽进出站通道（子项目二）',
      createdAt: now,
      updatedAt: now,
      author: 'bimvz-nanbeihu-builder-v2',
    },
    settings: {
      unit: 'm',
      // 7,000m × 7,000m 工程网格（[-3500, +3500]），完全包覆已居中的 4.35km 全线模型（余量 > 1300m）！
      gridSize: 25,
      gridDivisions: 280,
      backgroundColor: [0.09, 0.12, 0.16],
      upAxis: 'y',
      defaultMaterialId: 'mat-concrete-girder',
      atmosphere: {
        id: 'clear',
        skyTop: [0.16, 0.34, 0.58],
        skyHorizon: [0.64, 0.76, 0.87],
        skyGround: [0.36, 0.37, 0.38],
        sunDir: [0.42, 0.72, 0.54],
        sunColor: [1.0, 0.96, 0.90],
        sunIntensity: 2.35,
        ambientIntensity: 0.44,
        fog: { color: [0.74, 0.81, 0.88], near: 2800, far: 10500 },
        exposure: 1.05,
        technical: false,
        renderMode: 'pbr',
      },
    },
    objects: {},
    rootIds: [],
    materials: {},
    cameras: {},
    lights: {},
    animations: {},
    layers: {},
    importedGeometries: {},
  }

  // --------------------------------------------------------------------------
  // 3A. 材质库（精准对接工作台 AAA 程序化 PBR 贴图路由）
  // --------------------------------------------------------------------------
  const addMat = (id, name, preset, baseColor, roughness, metalness, extra = {}) => {
    doc.materials[id] = {
      id,
      name,
      preset,
      baseColor,
      roughness,
      metalness,
      opacity: extra.opacity ?? 1,
      doubleSided: extra.doubleSided ?? false,
      textureScale: extra.textureScale ?? 4,
      ...(extra.emissive ? { emissive: extra.emissive, emissiveIntensity: extra.emissiveIntensity ?? 1 } : {}),
    }
  }

  // 路面、标线与 S3-3 慢行系统
  addMat('mat-asphalt-main', '主线高架沥青桥面铺装', 'asphalt', [0.22, 0.24, 0.27], 0.88, 0.03, { doubleSided: true, textureScale: 6 })
  addMat('mat-asphalt-ramp', '匝道与辅道沥青路面', 'asphalt', [0.25, 0.27, 0.30], 0.88, 0.03, { doubleSided: true, textureScale: 6 })
  addMat('mat-asphalt-context', '既有内环与相交市政道路沥青路面', 'asphalt', [0.30, 0.33, 0.36], 0.90, 0.02, { doubleSided: true, textureScale: 6 })
  addMat('mat-asphalt-ground', '地面主干路沥青路面', 'asphalt', [0.24, 0.26, 0.29], 0.88, 0.02, { doubleSided: true, textureScale: 6 })
  addMat('mat-marking-white', '热熔白色交通标线与斑马线', 'custom', [0.95, 0.96, 0.98], 0.52, 0.02, { doubleSided: true, textureScale: 0 })
  addMat('mat-marking-yellow', '热熔黄色双实线与盲道提示带', 'custom', [0.95, 0.72, 0.14], 0.50, 0.02, { doubleSided: true, textureScale: 0 })
  addMat('mat-bikelane-red', 'S3-3透水红褐非机动车道', 'custom', [0.55, 0.30, 0.25], 0.84, 0.02, { doubleSided: true, textureScale: 4 })
  addMat('mat-sidewalk-granite', 'S3-3花岗岩人行道铺装与路缘石', 'custom', [0.76, 0.78, 0.81], 0.78, 0.03, { doubleSided: true, textureScale: 3 })

  // 混凝土与钢结构主材
  addMat('mat-concrete-girder', 'C50清水混凝土主梁与桥面板', 'concrete', [0.80, 0.81, 0.83], 0.72, 0.03, { doubleSided: true, textureScale: 5 })
  addMat('mat-concrete-context', '既有内环混凝土箱梁与墩柱', 'concrete', [0.68, 0.70, 0.73], 0.78, 0.03, { doubleSided: true, textureScale: 5 })
  addMat('mat-concrete-pier', 'C40清水混凝土桥墩与斜拉桥主塔', 'concrete', [0.84, 0.85, 0.87], 0.68, 0.02, { textureScale: 4 })
  addMat('mat-concrete-barrier', 'C35混凝土防撞护栏与中分带', 'concrete', [0.87, 0.88, 0.90], 0.66, 0.03, { doubleSided: true, textureScale: 3 })
  addMat('mat-concrete-cap', 'C35钢筋混凝土承台与垫石', 'concrete', [0.58, 0.61, 0.65], 0.84, 0.04, { textureScale: 4 })
  addMat('mat-concrete-pile', 'C30钻孔灌注桩水下混凝土', 'concrete', [0.47, 0.50, 0.54], 0.88, 0.04, { textureScale: 4 })
  addMat('mat-concrete-wall', 'C30路基挡土墙与河道驳岸混凝土', 'concrete', [0.74, 0.76, 0.78], 0.78, 0.03, { doubleSided: true, textureScale: 4 })

  addMat('mat-steel-composite', 'ST3氟碳涂装钢混槽型梁钢材', 'steel', [0.36, 0.45, 0.54], 0.38, 0.62, { doubleSided: true, textureScale: 3 })
  addMat('mat-steel-box', '流线闭口正交异性钢箱梁钢材', 'steel', [0.48, 0.57, 0.66], 0.32, 0.68, { doubleSided: true, textureScale: 3 })
  addMat('mat-steel-stiffener', '钢横联端封板锚固齿块与加劲肋钢材', 'steel', [0.28, 0.35, 0.43], 0.40, 0.65, { textureScale: 2 })
  addMat('mat-steel-pole', '镀锌钢路灯杆护栏扶手与门架金属', 'steel', [0.70, 0.74, 0.78], 0.30, 0.78, { textureScale: 2 })
  addMat('mat-expansion-joint', '模数式伸缩缝型钢', 'steel', [0.16, 0.19, 0.23], 0.52, 0.60, { textureScale: 2 })

  addMat('mat-bearing-rubber', '盆式橡胶支座与车轮橡胶', 'custom', [0.12, 0.14, 0.17], 0.86, 0.10, { textureScale: 0 })
  addMat('mat-retrofit-accent', '利旧改造墩节点香槟金饰环', 'paint', [0.76, 0.56, 0.30], 0.44, 0.32, { textureScale: 0 })
  addMat('mat-gfrp-fender', 'GFRP水中墩防撞护舷', 'paint', [0.85, 0.62, 0.22], 0.48, 0.10, { textureScale: 0 })
  addMat('mat-drain-downspout', 'SF-11桥墩DN250排水立管', 'custom', [0.46, 0.51, 0.57], 0.50, 0.20, { textureScale: 0 })

  // 斜拉桥专属材质
  addMat('mat-stay-cable', '高强平行钢丝斜拉索白色HDPE护套', 'custom', [0.92, 0.94, 0.98], 0.30, 0.32, { emissive: [0.18, 0.34, 0.56], emissiveIntensity: 0.14, textureScale: 0 })
  addMat('mat-aviation-beacon', '斜拉桥塔顶红色航空障碍灯', 'custom', [1.0, 0.22, 0.18], 0.20, 0.10, { emissive: [1.0, 0.15, 0.08], emissiveIntensity: 2.6, textureScale: 0 })

  // 高铁路网、接触网、复兴号动车与盾构隧道
  addMat('mat-rail-box', '既有在建高铁简支箱梁混凝土', 'concrete', [0.78, 0.80, 0.83], 0.74, 0.04, { doubleSided: true, textureScale: 5 })
  addMat('mat-rail-planned', '规划高铁走廊半透明示意', 'glass', [0.56, 0.72, 0.86], 0.38, 0.12, { opacity: 0.46, doubleSided: true, textureScale: 0 })
  addMat('mat-rail-ballast', '高铁CRTS无砟轨道道床板', 'custom', [0.58, 0.61, 0.65], 0.88, 0.02, { doubleSided: true, textureScale: 3 })
  addMat('mat-rail-steel', '60kg/m重型钢轨与接触网钢门架', 'steel', [0.34, 0.40, 0.47], 0.32, 0.84, { textureScale: 2 })
  addMat('mat-catenary-wire', '25kV接触网铜合金承力索与接触线', 'steel', [0.52, 0.46, 0.38], 0.36, 0.78, { textureScale: 0 })
  addMat('mat-insulator-brown', '25kV棕红陶瓷悬式绝缘子', 'custom', [0.50, 0.22, 0.16], 0.28, 0.12, { textureScale: 0 })
  addMat('mat-train-body', 'CR400BF复兴号动车组珍珠白车体', 'custom', [0.94, 0.96, 0.99], 0.20, 0.34, { textureScale: 0 })
  addMat('mat-train-stripe', 'CR400BF复兴号中国红腰带', 'custom', [0.74, 0.11, 0.11], 0.28, 0.32, { textureScale: 0 })
  addMat('mat-train-glass', '动车组与车辆深色观景车窗玻璃', 'glass', [0.10, 0.16, 0.24], 0.12, 0.75, { opacity: 0.94, textureScale: 0 })
  addMat('mat-tunnel-lining', '枫南线盾构隧道管片衬砌', 'custom', [0.18, 0.68, 0.92], 0.40, 0.22, { opacity: 0.68, doubleSided: true, textureScale: 0 })
  addMat('mat-tunnel-ring', '盾构隧道环缝加强环', 'custom', [0.05, 0.38, 0.60], 0.52, 0.25, { textureScale: 0 })

  // 水系、驳船、声屏障、防抛网与交安设施
  addMat('mat-water', '沿线航道与河道水体（尹庄浜/双桥港/南郊河）', 'custom', [0.18, 0.38, 0.48], 0.14, 0.08, { opacity: 0.88, doubleSided: true, textureScale: 8 })
  addMat('mat-riverbed', '河道清淤泥沙河床', 'soil', [0.24, 0.27, 0.26], 0.96, 0.01, { doubleSided: true, textureScale: 8 })
  addMat('mat-barge-hull', '内河钢质驳船深蓝船体', 'steel', [0.18, 0.28, 0.40], 0.48, 0.55, { textureScale: 2 })
  addMat('mat-sound-glass', '折弧形声屏障透明亚克力隔声玻璃', 'glass', [0.68, 0.84, 0.95], 0.18, 0.20, { opacity: 0.58, doubleSided: true, textureScale: 0 })
  addMat('mat-sound-panel', '声屏障下部穿孔吸声金属板', 'steel', [0.46, 0.51, 0.57], 0.42, 0.55, { doubleSided: true, textureScale: 2 })
  addMat('mat-antithrow-net', 'SF-28桥梁防抛菱形钢板网', 'custom', [0.58, 0.64, 0.70], 0.48, 0.50, { opacity: 0.48, doubleSided: true, textureScale: 0 })
  addMat('mat-sign-green', '高速指路门架绿底交通标志板', 'custom', [0.05, 0.40, 0.22], 0.34, 0.12, { textureScale: 0 })
  addMat('mat-lamp-glow', 'LED路灯与候车亭暖白发光面', 'custom', [1.0, 0.95, 0.80], 0.20, 0.05, { emissive: [1.0, 0.82, 0.42], emissiveIntensity: 1.35, textureScale: 0 })
  addMat('mat-bus-frame', '智慧公交候车亭深灰金属框', 'steel', [0.16, 0.19, 0.23], 0.36, 0.70, { textureScale: 2 })
  addMat('mat-bus-wood', '候车亭菠萝格木座椅', 'timber', [0.54, 0.36, 0.22], 0.70, 0.04, { textureScale: 2 })
  addMat('mat-bus-screen', '候车亭55寸LCD电子站牌', 'custom', [0.76, 0.88, 0.99], 0.20, 0.10, { emissive: [0.45, 0.72, 0.98], emissiveIntensity: 0.75, textureScale: 0 })
  addMat('mat-gore-yellow', '高架分流鼻端警示黄防撞垫', 'custom', [0.90, 0.62, 0.14], 0.46, 0.08, { textureScale: 0 })
  addMat('mat-gore-black', '高架分流鼻端警示黑防撞垫', 'custom', [0.14, 0.17, 0.22], 0.65, 0.08, { textureScale: 0 })

  // 立体车流材质
  addMat('mat-car-white', '高架车流珍珠白车漆', 'custom', [0.92, 0.94, 0.96], 0.24, 0.48, { textureScale: 0 })
  addMat('mat-car-dark', '高架车流曜石灰车漆', 'custom', [0.20, 0.24, 0.30], 0.26, 0.55, { textureScale: 0 })
  addMat('mat-car-blue', '新能源公交与海蓝车漆', 'custom', [0.14, 0.38, 0.68], 0.26, 0.48, { textureScale: 0 })
  addMat('mat-car-red', '高架车流酒红车漆', 'custom', [0.62, 0.16, 0.16], 0.26, 0.48, { textureScale: 0 })
  addMat('mat-car-tail', '车辆LED红色尾灯带', 'custom', [0.95, 0.18, 0.18], 0.20, 0.10, { emissive: [0.95, 0.14, 0.14], emissiveIntensity: 1.6, textureScale: 0 })

  // 地下排水、规划示意、绿化与周边建筑
  addMat('mat-drain-pipe', '市政雨水排水管道（DN400~DN1350）', 'custom', [0.08, 0.64, 0.90], 0.36, 0.22, { emissive: [0.02, 0.36, 0.58], emissiveIntensity: 0.35, textureScale: 0 })
  addMat('mat-drain-manhole', '市政雨水检查井', 'custom', [0.22, 0.74, 0.96], 0.42, 0.18, { textureScale: 0 })
  addMat('mat-planned-ghost', '红线外远期规划匝道半透明示意玻璃', 'glass', [0.72, 0.83, 0.94], 0.26, 0.12, { opacity: 0.30, doubleSided: true, textureScale: 0 })

  addMat('mat-grass-slope', '道路中央与两侧绿化植草坪', 'custom', [0.30, 0.45, 0.31], 0.92, 0.01, { doubleSided: true, textureScale: 0 })
  addMat('mat-hedge', '中分带修剪灌木绿篱', 'custom', [0.26, 0.41, 0.28], 0.88, 0.01, { textureScale: 0 })
  addMat('mat-bark', '行道乔木树干与一级主枝', 'timber', [0.40, 0.33, 0.27], 0.94, 0.01, { textureScale: 0 })
  addMat('mat-foliage-deep', '常绿香樟深绿树冠', 'custom', [0.24, 0.36, 0.27], 0.86, 0.01, { textureScale: 0 })
  addMat('mat-foliage-mid', '行道乔木青绿树冠', 'custom', [0.34, 0.48, 0.35], 0.84, 0.01, { textureScale: 0 })
  addMat('mat-foliage-accent', '银杏金榄点景树冠', 'custom', [0.68, 0.63, 0.35], 0.82, 0.01, { textureScale: 0 })

  addMat('mat-bldg-res', '沿线现代住宅建筑暖石立面', 'custom', [0.85, 0.83, 0.78], 0.76, 0.04, { textureScale: 0 })
  addMat('mat-bldg-office', '沿线办公塔楼浅灰银立面', 'custom', [0.76, 0.80, 0.85], 0.56, 0.22, { textureScale: 0 })
  addMat('mat-bldg-site', '规划地块地标建筑素雅白体块', 'custom', [0.88, 0.90, 0.92], 0.72, 0.04, { textureScale: 0 })
  addMat('mat-bldg-ind', '工业园区轻钢厂房立面', 'custom', [0.79, 0.83, 0.87], 0.62, 0.18, { textureScale: 0 })
  addMat('mat-bldg-glass', '沿线建筑反光门窗与幕墙玻璃', 'glass', [0.26, 0.38, 0.50], 0.14, 0.52, { opacity: 0.94, textureScale: 0 })
  addMat('mat-bldg-trim', '建筑石材勒脚、窗梃与女儿墙', 'custom', [0.48, 0.54, 0.60], 0.48, 0.22, { textureScale: 0 })
  addMat('mat-bldg-roof', '轻钢厂房金属坡屋面', 'steel', [0.48, 0.54, 0.60], 0.44, 0.48, { textureScale: 2 })

  const strataMatIds = []
  for (let si = 0; si < (data.geology?.strata || []).length; si++) {
    const st = data.geology.strata[si]
    const c = new THREE.Color(st.color)
    const mid = `mat-strata-${si + 1}`
    const midTrans = `mat-strata-slab-${si + 1}`
    addMat(mid, `地质钻孔地层 ${st.code} ${st.name}`, 'custom', [round3(c.r), round3(c.g), round3(c.b)], 0.80, 0.02, { textureScale: 0 })
    addMat(midTrans, `地质剖面层 ${st.code} ${st.name}`, 'custom', [round3(c.r), round3(c.g), round3(c.b)], 0.90, 0.01, { opacity: 0.26, doubleSided: true, textureScale: 0 })
    strataMatIds.push({ solid: mid, slab: midTrans })
  }

  // --------------------------------------------------------------------------
  // 3B. 图层表（19 个专业工程图层）
  // --------------------------------------------------------------------------
  const addLayer = (id, name, order, visible = true) => {
    doc.layers[id] = { id, name, visible, locked: false, order }
  }
  addLayer('layer-sec1-main', '一标·公规院主线与互通枢纽', 1, true)
  addLayer('layer-sec1-ramp', '一标·枢纽互通匝道桥(A/B/C/D/1#/2#)', 2, true)
  addLayer('layer-sec2', '二标·铁设院主线2号桥与3#/4#匝道', 3, true)
  addLayer('layer-sec3-cable', '三标·子项目二跨高铁双塔转体斜拉桥', 4, true)
  addLayer('layer-sec3-yz', '三标·Y/Z线分叉高架桥', 5, true)
  addLayer('layer-ground-bridges', '地面桥梁(老桥顶升拼宽与辅道桥)', 6, true)
  addLayer('layer-pilecaps', '深基础承台系统', 7, true)
  addLayer('layer-piles', '深层钻孔灌注桩(65~95m)', 8, true)
  addLayer('layer-railways', '穿行高铁路网(六线高铁、25kV接触网与复兴号)', 9, true)
  addLayer('layer-tunnels', '规划枫南线双洞盾构隧道(Ø8.5m·-20m)', 10, true)
  addLayer('layer-roads', '地面道路、S3-3慢行系统、标线与挡墙', 11, true)
  addLayer('layer-waterways', '沿线航道水系、改河驳岸与内河驳船', 12, true)
  addLayer('layer-ancillary', '声屏障、防抛网、伸缩缝、华伦门架与路灯', 13, true)
  addLayer('layer-traffic', '高架与地面立体车流示意', 14, true)
  addLayer('layer-drainage', '地下雨水排水管网(185座检查井)', 15, false)
  addLayer('layer-boreholes', '工程地质详勘钻孔(83孔)', 16, false)
  addLayer('layer-strata', '工程地质七层剖面体块', 17, false)
  addLayer('layer-planned', '红线外规划匝道示意(E/F/G/H)', 18, true)
  addLayer('layer-context', '既有内环与沿线精细城市建筑绿化环境', 19, true)

  // --------------------------------------------------------------------------
  // 3C. 对象创建助手
  // --------------------------------------------------------------------------
  let objSeq = 0
  let geoSeq = 0

  const addObject = (spec) => {
    const id = spec.id || `${spec.kind}-${++objSeq}`
    const obj = {
      id,
      name: spec.name,
      kind: spec.kind,
      parentId: spec.parentId ?? null,
      children: [],
      transform: {
        position: spec.position ?? [0, 0, 0],
        rotation: spec.rotation ?? [0, 0, 0, 1],
        scale: spec.scale ?? [1, 1, 1],
      },
      visible: spec.visible ?? true,
      locked: false,
      tags: spec.tags ?? [],
      ...(spec.layerId ? { layerId: spec.layerId } : {}),
      ...(spec.materialId ? { materialId: spec.materialId } : {}),
      ...(spec.importedGeometryKey ? { importedGeometryKey: spec.importedGeometryKey } : {}),
      ...(spec.cameraId ? { cameraId: spec.cameraId } : {}),
      ...(spec.lightId ? { lightId: spec.lightId } : {}),
      ...(spec.userData ? { userData: spec.userData } : {}),
    }
    doc.objects[id] = obj
    if (obj.parentId === null) doc.rootIds.push(id)
    else doc.objects[obj.parentId].children.push(id)
    return id
  }

  const addBucketMesh = (name, parentId, layerId, materialId, tags, bucket, userData = undefined) => {
    if (!bucket || bucket.empty) return null
    const built = bucket.buildLocalized()
    if (!built) return null
    const geoKey = `geo-${++geoSeq}`
    doc.importedGeometries[geoKey] = built.serialized
    return addObject({
      name,
      kind: 'mesh',
      parentId,
      layerId,
      materialId,
      importedGeometryKey: geoKey,
      position: built.position,
      tags,
      userData,
    })
  }

  const rootProject = addObject({
    id: 'grp-nanbeihu-root',
    name: '南北湖大道全线工程 · 三标段精细三维模型（4.06km）',
    kind: 'group',
    parentId: null,
    tags: ['总装', '南北湖大道'],
  })

  const grpSec1 = addObject({ id: 'grp-sec1', name: '一标 · 公规院段（K0+000 ~ K2+051.7 · 枢纽互通与主线1号桥）', kind: 'group', parentId: rootProject, layerId: 'layer-sec1-main', tags: ['一标', '公规院段'] })
  const grpSec2 = addObject({ id: 'grp-sec2', name: '二标 · 铁设院段（K2+051.7 ~ K2+991.7 · 主线2号桥与3#/4#匝道）', kind: 'group', parentId: rootProject, layerId: 'layer-sec2', tags: ['二标', '铁设院段'] })
  const grpSec3 = addObject({ id: 'grp-sec3', name: '三标 · 子项目二（K2+991.7 ~ K4+055.2 · 跨高铁转体斜拉桥与Y/Z线）', kind: 'group', parentId: rootProject, layerId: 'layer-sec3-cable', tags: ['三标', '子项目二'] })
  const grpGroundBridges = addObject({ id: 'grp-ground-bridges', name: '沿线地面桥梁（尹庄浜/双桥港/南郊河老桥顶升拼宽）', kind: 'group', parentId: rootProject, layerId: 'layer-ground-bridges', tags: ['地面桥梁'] })
  const grpSubFound = addObject({ id: 'grp-subsurface-found', name: '全线深基础体系（承台与65~95m钻孔灌注桩）', kind: 'group', parentId: rootProject, layerId: 'layer-piles', tags: ['深基础', '桩基', '承台'] })
  const grpRailTunnel = addObject({ id: 'grp-rail-tunnel', name: '涉铁与轨交走廊（六线高铁 · 25kV接触网 · 复兴号 · 枫南线盾构）', kind: 'group', parentId: rootProject, layerId: 'layer-railways', tags: ['高铁', '地铁', '涉铁'] })
  const grpRoads = addObject({ id: 'grp-roads', name: '地面道路、S3-3慢行系统、交通标线与挡土墙工程', kind: 'group', parentId: rootProject, layerId: 'layer-roads', tags: ['道路', '挡墙'] })
  const grpWaterways = addObject({ id: 'grp-waterways', name: '沿线航道水系、S9改河驳岸与内河驳船', kind: 'group', parentId: rootProject, layerId: 'layer-waterways', tags: ['水系', '航道', '驳岸'] })
  const grpAncillary = addObject({ id: 'grp-ancillary', name: '桥面附属与交安照明工程（声屏障/防抛网/伸缩缝/华伦门架/公交站/路灯）', kind: 'group', parentId: rootProject, layerId: 'layer-ancillary', tags: ['附属工程', '声屏障', '路灯'] })
  const grpTraffic = addObject({ id: 'grp-traffic', name: '全线高架与地面立体车流', kind: 'group', parentId: rootProject, layerId: 'layer-traffic', tags: ['车流', '交通'] })
  const grpUndergroundUtil = addObject({ id: 'grp-underground-util', name: '地下雨水排水管网与工程地质勘察', kind: 'group', parentId: rootProject, layerId: 'layer-drainage', tags: ['排水', '地质'] })
  const grpContext = addObject({ id: 'grp-context', name: '既有衔接、远期规划与沿线城市建筑绿化环境', kind: 'group', parentId: rootProject, layerId: 'layer-context', tags: ['环境', '建筑', '绿化'] })

  const bridgeGroupMap = {}
  let totalSpans = 0
  let totalPiers = 0
  let totalPiles = 0

  // --------------------------------------------------------------------------
  // 3D. 全部 20 座桥梁精细建模（锐利折痕 + 封口 + 3D标线 + 栏杆 + 支座抗震挡块 + 墩底裙座）
  // --------------------------------------------------------------------------
  for (const br of data.bridges) {
    const isContext = br.category === 'context'
    const isYinzhuangReview = process.argv.includes('--review-yinzhuang') && (br.id === 'S4-8' || br.id === 'S4-9')
    const isYinzhuangOldReview = process.argv.includes('--review-yinzhuang') && (br.id === 'S4-6' || br.id === 'S4-7')
    const isSingleBranch = br.id === 'SUB2-Y' || br.id === 'SUB2-Z'
    const isWide = (br.category === 'mainline' && !isSingleBranch) || br.category === 'context'
    const isMainGroundBridge = br.id === 'S4-6' || br.id === 'S4-7' || br.id === 'CRD-NANJIAO-GND'

    let parentGrp = grpSec1
    let bridgeLayer = 'layer-sec1-main'
    if (isContext) {
      parentGrp = grpContext; bridgeLayer = 'layer-context'
    } else if (br.category === 'ground_bridge') {
      parentGrp = grpGroundBridges; bridgeLayer = 'layer-ground-bridges'
    } else if (br.section === 'sec3') {
      parentGrp = grpSec3; bridgeLayer = br.id === 'SUB2-K' ? 'layer-sec3-cable' : 'layer-sec3-yz'
    } else if (br.section === 'sec2') {
      parentGrp = grpSec2; bridgeLayer = 'layer-sec2'
    } else if (br.category === 'ramp') {
      parentGrp = grpSec1; bridgeLayer = 'layer-sec1-ramp'
    }

    const brGrp = addObject({
      id: `grp-bridge-${br.id}`,
      name: `${br.code} ${br.name}（${br.length}m · ${br.spans.length}跨）`,
      kind: 'group',
      parentId: parentGrp,
      layerId: bridgeLayer,
      tags: ['桥梁', br.section || 'sec1', br.category, br.id],
    })
    bridgeGroupMap[br.id] = brGrp

    const bDeck = new GeoBucket()
    const bMarkWhite = new GeoBucket()
    const bMarkYellow = new GeoBucket()
    const bConcreteBox = new GeoBucket()
    const bSteelComposite = new GeoBucket()
    const bSteelBox = new GeoBucket()
    const bSteelStiff = new GeoBucket()
    const bBarrier = new GeoBucket()
    const bBarrierRail = new GeoBucket()
    const bGoreY = new GeoBucket()
    const bGoreB = new GeoBucket()

    const bPier = new GeoBucket()
    const bRetrofit = new GeoBucket()
    const bBearingPed = new GeoBucket()
    const bBearingSteel = new GeoBucket()
    const bBearingRub = new GeoBucket()
    const bDrainPipe = new GeoBucket()
    const bFender = new GeoBucket()

    const bGbSw = new GeoBucket()
    const bGbBike = new GeoBucket()
    const bGbHedge = new GeoBucket()

    const bPileCap = new GeoBucket()
    const bPileShaft = new GeoBucket()

    // 若为 K 线转体斜拉桥，预先整理连续变高索区曲线点集用于索端曲线精确定位
    const csCurvePts = []
    if (br.id === 'SUB2-K') {
      for (const sp of br.spans) {
        if (sp.type === 'cable_stayed') {
          for (const pt of sp.pts) csCurvePts.push(pt)
        }
      }
    }
    const evalSub2CsAtS = (sTarget) => {
      if (csCurvePts.length < 2) return null
      if (sTarget <= csCurvePts[0].s) return csCurvePts[0]
      const last = csCurvePts[csCurvePts.length - 1]
      if (sTarget >= last.s) return last
      for (let i = 0; i < csCurvePts.length - 1; i++) {
        const a = csCurvePts[i], b = csCurvePts[i + 1]
        if (sTarget >= a.s - 1e-4 && sTarget <= b.s + 1e-4) {
          const t = Math.abs(b.s - a.s) < 1e-5 ? 0 : (sTarget - a.s) / (b.s - a.s)
          return {
            s: sTarget,
            az: a.az + (b.az - a.az) * t,
            p: [a.p[0] + (b.p[0] - a.p[0]) * t, a.p[1] + (b.p[1] - a.p[1]) * t, a.p[2] + (b.p[2] - a.p[2]) * t],
          }
        }
      }
      return last
    }

    let steelBoxIdx = 0

    const trimEdgePts = (arr, distCut, fromEnd) => {
      if (!arr || arr.length < 2) return arr
      let acc = 0
      if (fromEnd) {
        let cutIdx = arr.length - 1
        for (let i = arr.length - 1; i > 0; i--) {
          acc += Math.hypot(arr[i].p[0] - arr[i - 1].p[0], arr[i].p[2] - arr[i - 1].p[2])
          cutIdx = i - 1
          if (acc >= distCut) break
        }
        return cutIdx >= 1 ? arr.slice(0, cutIdx + 1) : []
      }
      let cutIdx = 0
      for (let i = 0; i < arr.length - 1; i++) {
        acc += Math.hypot(arr[i + 1].p[0] - arr[i].p[0], arr[i + 1].p[2] - arr[i].p[2])
        cutIdx = i + 1
        if (acc >= distCut) break
      }
      return cutIdx < arr.length - 1 ? arr.slice(cutIdx) : []
    }

    // 1) 逐跨上部结构
    br.spans.forEach((sp, sIdx) => {
      const rawPts = sp.pts
      if (!rawPts || rawPts.length < 2) return
      totalSpans++
      // 首尾各微缩 3cm，彻底消除相邻跨同面端头 Z-fighting（合流鼻端保持 0 缩进无缝拼接）
      const isLastSpan = sIdx === br.spans.length - 1
      const isFirstSpan = sIdx === 0
      const seamlessHead = process.argv.includes('--refine-full-line') && isFirstSpan && ['S6-3-7', 'CRD-R4', 'SUB2-Y', 'SUB2-Z'].includes(br.id)
      const seamlessTail = process.argv.includes('--refine-full-line') && isLastSpan && ['S6-3-5', 'S6-3-6', 'CRD-R3'].includes(br.id)
      const pts = trimSpanEnds(rawPts, seamlessHead ? 0 : 0.03, seamlessTail ? 0 : 0.03)
      // Structural beam ends keep their clearance. Asphalt is continuous at
      // ordinary span boundaries; retain a recess at known expansion devices.
      const knownJointAt = pt => (data.expansion_joints || []).some(j =>
        Math.hypot(j.p[0] - pt.p[0], j.p[2] - pt.p[2]) < 0.15 && Math.abs(j.p[1] - pt.p[1]) < 0.3)
      const surfacePts = process.argv.includes('--refine-full-line') && !isContext
        ? trimSpanEnds(rawPts, knownJointAt(rawPts[0]) ? 0.03 : 0, knownJointAt(rawPts.at(-1)) ? 0.03 : 0)
        : pts

      const d = sp.depth
      const isSteel = sp.type === 'steel'
      const isSteelBox = sp.type === 'steel_box'
      const isSteelBoxTwin = sp.type === 'steel_box_twin'
      const isCableStayed = sp.type === 'cable_stayed'
      const isHollow = sp.type === 'hollow'
      const avgW = (pts[0].w + pts[pts.length - 1].w) * 0.5

      // 识别匝道合分流三角鼻端（抑制内侧重叠护栏）
      let skipLeftTail = 0, skipRightTail = 0, skipLeftHead = 0, skipRightHead = 0
      if (br.id === 'S4-4' && sIdx === 7) skipRightTail = 12.0
      if (br.id === 'S6-3-6' && isLastSpan) skipLeftTail = 12.0
      if (br.id === 'S4-4' && sIdx === 9) skipLeftTail = 12.0
      if (br.id === 'S6-3-7' && isFirstSpan) skipLeftHead = 12.0
      if (br.id === 'S6-3-5' && isLastSpan) skipLeftTail = 6.0
      if (br.id === 'S6-3-3' && sIdx === 9) skipRightTail = 6.0
      if (br.id === 'CRD-R3' && isLastSpan) skipLeftTail = 8.0
      if (br.id === 'CRD-R4' && isFirstSpan) skipLeftHead = 8.0
      if (br.id === 'SUB2-Y' && isFirstSpan) skipLeftHead = 10.0
      if (br.id === 'SUB2-Z' && isFirstSpan) skipRightHead = 10.0

      // A. 桥面沥青磨耗层（精确贴合内外侧防撞护栏内缘）
      const deckPts = surfacePts.map((pt) => {
        const lw = pt.lw ?? pt.w * 0.5
        const rw = pt.rw ?? pt.w * 0.5
        if (isMainGroundBridge) return { ...pt, lw, rw, w: lw + rw }
        const dlw = Math.max(1.5, lw - 0.46)
        const drw = Math.max(1.5, rw - 0.46)
        return { ...pt, lw: dlw, rw: drw, w: dlw + drw }
      })
      sweepRibbonToBucket(bDeck, deckPts, [
        [-0.50, 0.045, 0.00],
        [-0.25, 0.045, 0.25],
        [0.00, 0.045, 0.50],
        [0.25, 0.045, 0.75],
        [0.50, 0.045, 1.00],
      ], true, isMainGroundBridge ? 0.035 : 0.045, false, false)

      // A2. 真实 3D 白色/黄色桥面标线 + 护栏顶镀锌钢管防溅扶手
      addBridgeDeckDetails(bMarkWhite, bMarkYellow, bBarrierRail, pts, isWide, isContext, br.category === 'ground_bridge', {
        isCableStayed,
        skipSideLeft: skipLeftTail > 0 || skipLeftHead > 0,
        skipSideRight: skipRightTail > 0 || skipRightHead > 0,
        divergeGoreTail: br.id === 'S6-3-7' && sIdx >= 3 && sIdx <= 5,
        isDivergeFinal: br.id === 'S6-3-7' && sIdx === 5,
      })

      // 地面广跨桥梁（尹庄浜/双桥港/南郊河）连续铺设 S3-3 花岗岩人行道、盲道、红褐非机动车道与中分带绿篱
      if (isMainGroundBridge) {
        const medH = pts[0].w >= 46 ? 3.0 : 1.35
        const hRings = [], hCum = []
        let cH = 0
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i]
          if (i > 0) cH += Math.hypot(p.p[0] - pts[i - 1].p[0], p.p[2] - pts[i - 1].p[2])
          hCum.push(cH)
          const rx = Math.cos(p.az), rz = Math.sin(p.az)
          const mh = medH - 0.15
          hRings.push([
            [p.p[0] - rx * mh, p.p[1] + (isYinzhuangOldReview ? 0.045 : 0.04), p.p[2] - rz * mh, 0],
            [p.p[0] - rx * (mh - 0.2), p.p[1] + 0.40, p.p[2] - rz * (mh - 0.2), 0.2],
            [p.p[0] + rx * (mh - 0.2), p.p[1] + 0.40, p.p[2] + rz * (mh - 0.2), 0.8],
            [p.p[0] + rx * mh, p.p[1] + (isYinzhuangOldReview ? 0.045 : 0.04), p.p[2] + rz * mh, 1],
          ])
        }
        addSweptRingsSharp(bGbHedge, hRings, hCum, false, false, 0.05)

        for (const side of [-1, 1]) {
          const swRings = [], bkRings = [], blRings = [], sCum = []
          let c = 0
          for (let i = 0; i < pts.length; i++) {
            const p = pts[i]
            if (i > 0) c += Math.hypot(p.p[0] - pts[i - 1].p[0], p.p[2] - pts[i - 1].p[2])
            sCum.push(c)
            const rx = Math.cos(p.az), rz = Math.sin(p.az)
            const hw = p.w * 0.5
            const eOut = side * (hw - 0.30)
            const eSwIn = side * (hw - 2.50)
            const eBkIn = side * (hw - 6.00)
            const y0 = p.p[1] + (isYinzhuangOldReview ? 0.045 : 0.04)
            const ySw = p.p[1] + 0.18
            const yBk = p.p[1] + 0.075
            swRings.push([
              [p.p[0] + rx * eOut, y0, p.p[2] + rz * eOut, 0],
              [p.p[0] + rx * eOut, ySw, p.p[2] + rz * eOut, 0.1],
              [p.p[0] + rx * eSwIn, ySw, p.p[2] + rz * eSwIn, 0.9],
              [p.p[0] + rx * eSwIn, y0, p.p[2] + rz * eSwIn, 1.0],
            ])
            bkRings.push([
              [p.p[0] + rx * eSwIn, yBk, p.p[2] + rz * eSwIn, 0],
              [p.p[0] + rx * eBkIn, yBk, p.p[2] + rz * eBkIn, 1],
            ])
            const eBlA = side * (hw - 1.10)
            const eBlB = side * (hw - 1.50)
            blRings.push([
              [p.p[0] + rx * eBlA, ySw + 0.015, p.p[2] + rz * eBlA, 0],
              [p.p[0] + rx * eBlB, ySw + 0.015, p.p[2] + rz * eBlB, 1],
            ])
          }
          addSweptRingsSharp(bGbSw, swRings, sCum, false, false, 0.06)
          addSweptRingsSharp(bGbBike, bkRings, sCum, false, false, 0.06)
          addSweptRingsSharp(bMarkYellow, blRings, sCum, false, false, 0.1)
        }
      }

      // B. 混凝土桥面板与翼缘挑板（锐利折痕 + 封口）
      if (!isSteelBox && !isSteelBoxTwin && !isCableStayed) {
        sweepRibbonToBucket(bConcreteBox, pts, [
          [-0.50, -0.05, 0], [-0.50, -0.26, 0.05], [-0.46, -0.36, 0.12],
          [0.46, -0.36, 0.88], [0.50, -0.26, 0.95], [0.50, -0.05, 1],
        ], true, 0.04, true, true)
      }

      // C. 主梁承重箱梁/钢箱梁/钢混槽型梁/斜拉桥单箱三室主梁
      if (isHollow) {
        if (isYinzhuangOldReview) {
          // Both layouts include 2 m at the outer ends beyond the beam span.
          const start = sp.s0 + (sIdx === 0 ? 2 : 0.03)
          const end = sp.s1 - (sIdx === br.spans.length-1 ? 2 : 0.03)
          sweepYinzhuangHollowSlabs(bConcreteBox, slicePointsByStation(rawPts,start,end), d)
        } else {
          sweepRibbonToBucket(bConcreteBox, pts, [
            [-0.49, -0.25, 0], [0.49, -0.25, 1], [0.49, -d, 1], [-0.49, -d, 0],
          ], true, 0.04, true, true)
        }
      } else if (isCableStayed) {
        sweepCableStayedBoxToBucket(bConcreteBox, pts, sp.depth || 4.0, sp.depth_pier || 8.5, sp.cs_role || 'main')
        // S4-2-02 D-D ±1.75m 索区中央分隔带锚固台座 + 双侧内防撞护栏（将 ±1.18m 斜拉索锚块完全包覆保护在内！）
        sweepRibbonToBucket(bBarrier, pts, [
          [-1.76, 0.0, 0], [-1.76, 0.44, 0.15], [1.76, 0.44, 0.85], [1.76, 0.0, 1],
        ], false, 0.05, true, true)
        for (const sgn of [-1, 1]) {
          const iPts = pts.map((p) => ({
            p: [p.p[0] + Math.cos(p.az) * (sgn * 1.62), p.p[1], p.p[2] + Math.sin(p.az) * (sgn * 1.62)],
            az: p.az, w: 0.4,
          }))
          sweepRibbonToBucket(bBarrier, iPts, [
            [-0.14, 0.42, 0], [-0.14, 0.96, 0.3], [0.14, 0.96, 0.7], [0.14, 0.42, 1],
          ], false, 0.05, true, true)
        }
      } else if (isSteelBoxTwin) {
        const isTwinDeck = (sp.girder_count || 2) >= 2
        sweepTwinSteelBoxToBucket(bSteelBox, bSteelStiff, pts, sp.depth || 3.50, isTwinDeck)
      } else if (isSteelBox) {
        sweepClosedSteelBoxToBucket(bSteelBox, bSteelStiff, pts, sp.depth || 2.60, sp.depth_pier || 4.10, steelBoxIdx)
        steelBoxIdx = (steelBoxIdx + 1) % 3
      } else if (isSteel) {
        const nRibs = sp.girder_count || (avgW >= 40 ? 8 : (avgW >= 28 ? 6 : (avgW >= 18 ? 4 : 2)))
        const webHalf = avgW >= 40 ? 1.15 : (avgW >= 22 ? 1.22 : 0.92)
        const edgeMargin = 1.45 + webHalf
        const haunchFn = (t) => {
          const edge = Math.min(t, 1.0 - t)
          if (edge <= 0.03) return 1.60 / d
          const k = Math.min(1.0, (edge - 0.03) / 0.13)
          const smooth = k * k * (3 - 2 * k)
          return (1.60 + (d - 1.60) * smooth) / d
        }
        for (let r = 0; r < nRibs; r++) {
          const f01 = nRibs === 1 ? 0.5 : r / (nRibs - 1)
          sweepSteelTroughToBucket(bSteelComposite, pts, f01, edgeMargin, webHalf, -0.32, -d, haunchFn)
        }
        // 端封板
        for (const endIdx of [0, pts.length - 1]) {
          // Keep the complete 420 mm plate within this span, rather than
          // centering it on the end plane and penetrating the adjacent span.
          const ep = process.argv.includes('--refine-full-line')
            ? trimSpanEnds(pts, 0.21, 0.21)[endIdx] : pts[endIdx]
          const lw = ep.lw ?? ep.w * 0.5
          const rw = ep.rw ?? ep.w * 0.5
          const bulkheadW = Math.max(4.0, lw + rw - 1.9)
          const latShift = (rw - lw) * 0.5
          const m = makeMat4(
            [ep.p[0] + Math.cos(ep.az) * latShift, ep.p[1] - 0.96, ep.p[2] + Math.sin(ep.az) * latShift],
            [0, -ep.az, 0],
          )
          bSteelStiff.addGeometry(new THREE.BoxGeometry(bulkheadW, 1.32, 0.42), m)
        }
        // 腹板竖向加劲肋
        const nStiff = Math.max(6, Math.floor(sp.L / 3.0))
        const stiffBase = new THREE.BoxGeometry(0.14, 1.0, 0.12)
        for (let k = 1; k < nStiff; k++) {
          const frac = k / nStiff
          const pIdx = Math.min(pts.length - 1, Math.round(frac * (pts.length - 1)))
          const pt = pts[pIdx]
          const lw = pt.lw ?? pt.w * 0.5
          const rw = pt.rw ?? pt.w * 0.5
          const curH = Math.max(0.6, d * haunchFn(frac) - 0.44)
          const rx = Math.cos(pt.az), rz = Math.sin(pt.az)
          for (const lat of [-lw + edgeMargin - webHalf - 0.07, rw - edgeMargin + webHalf + 0.07]) {
            bSteelStiff.addGeometry(
              stiffBase,
              makeMat4([pt.p[0] + rx * lat, pt.p[1] - 0.38 - curH * 0.5, pt.p[2] + rz * lat], [0, -pt.az, 0], [1, curH, 1]),
            )
          }
        }
        // I 型钢横联
        const nCross = Math.max(4, Math.floor(sp.L / 6.2))
        for (let ci = 1; ci < nCross; ci++) {
          const frac = ci / nCross
          const idx = Math.min(pts.length - 1, Math.round(frac * (pts.length - 1)))
          const pt = pts[idx]
          const lw = pt.lw ?? pt.w * 0.5
          const rw = pt.rw ?? pt.w * 0.5
          const latShift = (rw - lw) * 0.5
          const curD = d * haunchFn(frac)
          const cbW = Math.max(3.6, lw + rw - 2.6)
          const cbH = Math.min(1.35, curD * 0.46)
          const yMid = pt.p[1] - 0.46 - cbH * 0.5
          const pMat = makeMat4([pt.p[0] + Math.cos(pt.az) * latShift, yMid, pt.p[2] + Math.sin(pt.az) * latShift], [0, -pt.az, 0])
          bSteelStiff.addGeometry(new THREE.BoxGeometry(cbW, cbH, 0.16), pMat)
          bSteelStiff.addGeometry(new THREE.BoxGeometry(cbW, 0.10, 0.36), pMat.clone().multiply(makeMat4([0, cbH * 0.5, 0])))
          bSteelStiff.addGeometry(new THREE.BoxGeometry(cbW, 0.10, 0.36), pMat.clone().multiply(makeMat4([0, -cbH * 0.5, 0])))
        }
      } else {
        // ST1 装配式预应力砼小箱梁（端面封口 + 端横梁/中横梁）
        const nRibs = isContext ? 6 : Math.min(14, sp.girder_count || (avgW >= 30 ? 12 : (avgW >= 20 ? 8 : 3)))
        const ribHalfTop = avgW >= 30 ? 0.98 : 1.02
        const ribHalfBot = 0.54
        const edgeMargin = 1.65
        for (let r = 0; r < nRibs; r++) {
          const f01 = nRibs === 1 ? 0.5 : r / (nRibs - 1)
          if (isYinzhuangReview) {
            sweepAuxHollowBox(bConcreteBox, pts, -1.6 + 3.2 * f01, d)
          } else {
            sweepRibToBucket(bConcreteBox, pts, f01, edgeMargin, ribHalfTop, ribHalfBot, -0.30, -d)
          }
        }
        // 端横梁与跨中横隔板（消除仰视通透空洞，还原真实小箱梁结构体系！）
        if (!isContext && !isYinzhuangReview) {
          const diaIdxs = [0, Math.floor(pts.length / 2), pts.length - 1]
          for (const di of diaIdxs) {
            const isEnd = di === 0 || di === pts.length - 1
            const dp = isEnd && process.argv.includes('--refine-full-line')
              ? trimSpanEnds(pts, 0.29, 0.29)[di] : pts[di]
            const lw = dp.lw ?? dp.w * 0.5
            const rw = dp.rw ?? dp.w * 0.5
            const diaW = Math.max(2.5, lw + rw - 3.0)
            const latShift = (rw - lw) * 0.5
            const diaH = isEnd ? d - 0.34 : d - 0.38
            bConcreteBox.addGeometry(
              new THREE.BoxGeometry(diaW, diaH, isEnd ? 0.58 : 0.32),
              makeMat4([dp.p[0] + Math.cos(dp.az) * latShift, dp.p[1] - 0.34 - diaH * 0.5, dp.p[2] + Math.sin(dp.az) * latShift], [0, -dp.az, 0]),
            )
          }
        }
      }

      // D. 两侧新泽西混凝土防撞护栏（地面广跨桥梁改用外缘路缘防撞立柱护栏，延续 S3-3 慢行）
      if (isMainGroundBridge) {
        for (const side of [-1, 1]) {
          const bPts = pts.map((p) => {
            const edge = side > 0 ? (p.rw ?? p.w * 0.5) : (p.lw ?? p.w * 0.5)
            const off = side * (edge - 0.16)
            return { p: [p.p[0] + Math.cos(p.az) * off, p.p[1], p.p[2] + Math.sin(p.az) * off], az: p.az, w: 0.4 }
          })
          sweepRibbonToBucket(bBarrier, bPts, [
            [-0.16, isYinzhuangOldReview ? 0.045 : -0.06, 0], [-0.15, 0.35, 0.3], [0.15, 0.35, 0.7], [0.16, isYinzhuangOldReview ? 0.045 : -0.06, 1],
          ], false, 0.05, true, true)
          const rPts = bPts.map((p) => ({ p: [p.p[0], p.p[1] + 1.05, p.p[2]], az: p.az, w: 0.1 }))
          sweepRibbonToBucket(bBarrierRail, rPts, [[-0.04, -0.04, 0], [0.04, -0.04, 0.3], [0.04, 0.04, 0.6], [-0.04, 0.04, 1]], false, 0.2, true, false)
        }
      } else if (isYinzhuangReview) {
        // The drawing shows narrow edge upstands and lightweight railings,
        // rather than the generic tall concrete vehicle barrier.
        for (const side of [-1, 1]) {
          const edgePts = pts.map(p => {
            const off = side * (p.w * 0.5 - 0.125)
            return {p:[p.p[0]+Math.cos(p.az)*off,p.p[1],p.p[2]+Math.sin(p.az)*off],az:p.az,w:0.25}
          })
          sweepRibbonToBucket(bBarrier, edgePts, [[-0.125,0.045,0],[-0.125,0.245,0.3],[0.125,0.245,0.7],[0.125,0.045,1]], false, 0.05, true, true)
          for (const elevation of [0.72,1.20]) {
            const railPts = edgePts.map(p => ({...p,p:[p.p[0],p.p[1]+elevation,p.p[2]]}))
            sweepRibbonToBucket(bBarrierRail, railPts, [[-0.035,-0.035,0],[0.035,-0.035,0.3],[0.035,0.035,0.7],[-0.035,0.035,1]], false, 0.2, true, true)
          }
          const post = new THREE.BoxGeometry(0.06,0.92,0.06)
          for (const p of edgePts) bBarrierRail.addGeometry(post, makeMat4([p.p[0],p.p[1]+0.705,p.p[2]],[0,-p.az,0]))
        }
      } else {
        for (const side of [-1, 1]) {
          let barPts = pts
          if (side < 0 && skipLeftTail > 0) barPts = trimEdgePts(barPts, skipLeftTail, true)
          if (side < 0 && skipLeftHead > 0) barPts = trimEdgePts(barPts, skipLeftHead, false)
          if (side > 0 && skipRightTail > 0) barPts = trimEdgePts(barPts, skipRightTail, true)
          if (side > 0 && skipRightHead > 0) barPts = trimEdgePts(barPts, skipRightHead, false)
          if (barPts.length < 2) continue
          const bPts = barPts.map((p) => {
            const edge = side > 0 ? (p.rw ?? p.w * 0.5) : (p.lw ?? p.w * 0.5)
            const off = side * (edge - 0.25)
            return { p: [p.p[0] + Math.cos(p.az) * off, p.p[1], p.p[2] + Math.sin(p.az) * off], az: p.az, w: 1.0 }
          })
          sweepRibbonToBucket(bBarrier, bPts, [
            [-0.25, -0.06, 0], [-0.24, 0.28, 0.15], [-0.15, 0.48, 0.3],
            [-0.12, 1.02, 0.45], [0.12, 1.02, 0.55], [0.15, 0.48, 0.7],
            [0.24, 0.28, 0.85], [0.25, -0.06, 1.0],
          ], false, 0.05, true, true)
        }
        if (br.id === 'S6-3-7' && sIdx === 5) {
          const noseRaw = slicePointsByStation(pts, 173.4, pts.at(-1).s)
          const noseEndS = pts.at(-1).s
          if (noseRaw.length >= 2) {
            const nosePts = noseRaw.map((np) => {
              const t = Math.max(0, Math.min(1, (np.s - 173.4) / Math.max(1e-3, noseEndS - 173.4)))
              const hw = 0.45 + 0.80 * t
              const rx = Math.cos(np.az), rz = Math.sin(np.az)
              return { p: [np.p[0] + rx * 5.0, np.p[1], np.p[2] + rz * 5.0], az: np.az, lw: hw, rw: hw, w: hw * 2 }
            })
            sweepRibbonToBucket(bBarrier, nosePts, [
              [-0.50, 0.045, 0], [-0.48, 0.28, 0.15], [-0.30, 0.48, 0.3],
              [-0.24, 1.02, 0.45], [0.24, 1.02, 0.55], [0.30, 0.48, 0.7],
              [0.48, 0.28, 0.85], [0.50, 0.045, 1.0],
            ], true, 0.05, true, true)
          }
          for (let ci = 0; ci < 3; ci++) {
            const gs = 172.98 - ci * 0.72
            const gp = slicePointsByStation(pts, gs, Math.min(noseEndS, gs + 0.05))[0]
            const rx = Math.cos(gp.az), rz = Math.sin(gp.az)
            const box = new THREE.BoxGeometry(0.84 - ci * 0.12, 0.90, 0.70)
            const cm = makeMat4([gp.p[0] + rx * 5.0, gp.p[1] + 0.495, gp.p[2] + rz * 5.0], [0, -gp.az, 0])
            if (ci % 2 === 0) bGoreY.addGeometry(box, cm)
            else bGoreB.addGeometry(box, cm)
          }
        }
      }

      // 中央防撞护栏（斜拉桥已有双护栏索区隔离带，不再重复）+ 分流鼻端防撞缓冲垫
      if (isWide && !isContext && !isCableStayed && !isMainGroundBridge) {
        sweepRibbonToBucket(bBarrier, pts, [
          [-0.30, 0.0, 0], [-0.26, 0.35, 0.2], [-0.16, 1.05, 0.45],
          [0.16, 1.05, 0.55], [0.26, 0.35, 0.8], [0.30, 0.0, 1.0],
        ], false, 0.05, true, true)

        if (br.id === 'S4-4' && sIdx === 0) {
          const p0 = pts[0]
          const gMat = makeParentMat(p0.p[0], p0.p[1], p0.p[2], -p0.az)
          for (let ci = 0; ci < 3; ci++) {
            const box = new THREE.BoxGeometry(0.68 - ci * 0.08, 0.92, 0.72)
            const cm = gMat.clone().multiply(makeMat4([0, 0.46, 0.35 + ci * 0.72]))
            if (ci % 2 === 0) bGoreY.addGeometry(box, cm)
            else bGoreB.addGeometry(box, cm)
          }
        }
        if (br.id === 'S4-5' && isLastSpan) {
          const pN = pts[pts.length - 1]
          const gMat = makeParentMat(pN.p[0], pN.p[1], pN.p[2], -pN.az)
          for (const gx of [-14.38, 14.38]) {
            for (let ci = 0; ci < 3; ci++) {
              const box = new THREE.BoxGeometry(0.85 - ci * 0.12, 0.90, 0.72)
              const cm = gMat.clone().multiply(makeMat4([gx, 0.45, -(0.35 + ci * 0.72)]))
              if (ci % 2 === 0) bGoreY.addGeometry(box, cm)
              else bGoreB.addGeometry(box, cm)
            }
          }
        }
      }
    })

    // 2) 全部 7 类雕塑桥墩、斜拉桥主塔、精细支座/抗震挡块、排水管与深基础
    const addDrainPipes = (pMat, hPier, capL, capR, style) => {
      if (hPier < 4.5) return
      const pipeR = 0.13
      const xDrop = style === 'H_pier' || style === 'H_aux' ? 2.22 : (style === 'fluted_single' ? 2.32 : 2.15)
      const yUnder = hPier - 2.68
      for (const sgn of [-1, 1]) {
        const vertH = Math.max(1.0, yUnder)
        bDrainPipe.addGeometry(new THREE.CylinderGeometry(pipeR, pipeR, vertH, 8), pMat.clone().multiply(makeMat4([sgn * xDrop, vertH * 0.5, 0.65])))
        const runLen = Math.max(1.5, (sgn < 0 ? capL : capR) - xDrop - 0.8)
        bDrainPipe.addGeometry(new THREE.CylinderGeometry(pipeR, pipeR, runLen, 8), pMat.clone().multiply(makeMat4([sgn * (xDrop + runLen * 0.5), yUnder + 0.35, 0.65], [0, 0, Math.PI / 2])))
      }
    }

    for (let idx = 0; idx < br.piers.length; idx++) {
      const pr = br.piers[idx]
      totalPiers++
      const [px, , pz] = pr.p
      const gndY = pr.z_gnd
      const w = pr.w
      const capL = pr.cap_l || Math.max(3.5, (pr.lw ?? w * 0.5) - 0.55)
      const capR = pr.cap_r || Math.max(3.5, (pr.rw ?? w * 0.5) - 0.55)

      const pIdx = pr.idx !== undefined ? pr.idx : idx
      const prevSpan = (pIdx > 0 && br.spans[pIdx - 1]) ? br.spans[pIdx - 1] : null
      const nextSpan = (pIdx < br.spans.length && br.spans[pIdx]) ? br.spans[pIdx] : null
      const spanDepthAtEnd = (sp, isPrev) => {
        if (!sp) return 1.60
        if (isPrev && sp.depth_end !== undefined) return sp.depth_end
        if (!isPrev && sp.depth_start !== undefined) return sp.depth_start
        return sp.depth_pier || (sp.type === 'steel' ? 1.60 : sp.depth)
      }
      const dPrev = prevSpan ? spanDepthAtEnd(prevSpan, true) : 0
      const dNext = nextSpan ? spanDepthAtEnd(nextSpan, false) : 0
      const soffitDepth = (prevSpan || nextSpan) ? Math.max(dPrev, dNext) : 1.60
      const bearingTotalH = 0.38
      const capTopY = pr.z_deck - soffitDepth - bearingTotalH
      const shortAbutment = isYinzhuangReview
      const hPier = Math.max(shortAbutment || isYinzhuangOldReview || pr.type === 'abutment' ? 0.1 : 1.2, capTopY - gndY)
      const pMat = makeParentMat(px, gndY, pz, -pr.az)

      const girderEnvelopeAtEnd = (sp, isPrev) => {
        if (!sp || !sp.pts || sp.pts.length === 0) return null
        const ep = isPrev ? sp.pts[sp.pts.length - 1] : sp.pts[0]
        const lw = ep.lw ?? ep.w * 0.5
        const rw = ep.rw ?? ep.w * 0.5
        if (sp.type === 'steel_box' || sp.type === 'steel_box_twin') {
          return [-lw + 2.4, rw - 2.4]
        }
        if (sp.type === 'steel') {
          const avgW = lw + rw
          const webHalf = avgW >= 40 ? 1.15 : (avgW >= 22 ? 1.22 : 0.92)
          const edgeM = 1.45 + webHalf
          return [-lw + edgeM, rw - edgeM]
        }
        if (sp.type === 'hollow') return [-lw + 1.0, rw - 1.0]
        if (sp.type === 'cable_stayed') return [-Math.max(5.5, lw - 6.8), Math.max(5.5, rw - 6.8)]
        if (isYinzhuangReview) return [-1.6, 1.6]
        const minBoxC = -lw + 1.65
        const maxBoxC = rw - 1.65
        if (minBoxC <= maxBoxC) return [minBoxC, maxBoxC]
        const midC = (minBoxC + maxBoxC) * 0.5
        return [midC - 0.4, midC + 0.4]
      }
      const envPrev = girderEnvelopeAtEnd(prevSpan, true)
      const envNext = girderEnvelopeAtEnd(nextSpan, false)
      const interMin = envPrev && envNext ? Math.max(envPrev[0], envNext[0]) : null
      const interMax = envPrev && envNext ? Math.min(envPrev[1], envNext[1]) : null
      const useInter = interMin !== null && interMax >= interMin + 0.5
      const supRawMin = useInter ? interMin : (envPrev && envNext ? Math.min(envPrev[0], envNext[0]) : (envPrev ? envPrev[0] : (envNext ? envNext[0] : -capL + 1.1)))
      const supRawMax = useInter ? interMax : (envPrev && envNext ? Math.max(envPrev[1], envNext[1]) : (envPrev ? envPrev[1] : (envNext ? envNext[1] : capR - 1.1)))

      const hasSlopedCap = ['fluted_single', 'Y', 'Y_aux', 'shared_3ramp', 'H_pier', 'H_aux'].includes(pr.type)
      const capDropL = hasSlopedCap ? Math.min(0.35, capL * 0.018) : 0
      const capDropR = hasSlopedCap ? Math.min(0.35, capR * 0.018) : 0
      const capDropAtX = (x) => (x < 0 ? capDropL * Math.min(1, (-x) / Math.max(0.1, capL)) : capDropR * Math.min(1, x / Math.max(0.1, capR)))

      // 精细盆式支座（与箱梁底面同一水平面严密贴合，垫石自适应盖梁坡度，杜绝任何悬空！）+ 抗震挡块
      const addBearingsAcross = (lSpan, rSpan, count, isRetrofit = false, addShearKeys = true, clampToGirder = true, explicitRange = null, yOffset = 0) => {
        if (isContext) return
        const effMin = explicitRange ? explicitRange[0] : (clampToGirder ? Math.max(-lSpan, supRawMin) : -lSpan)
        const effMax = explicitRange ? explicitRange[1] : (clampToGirder ? Math.min(rSpan, supRawMax) : rSpan)
        if (effMax < effMin + 0.5) return
        const actualCount = explicitRange ? count : (isYinzhuangReview ? 2 : Math.max(2, Math.min(count, Math.max(2, Math.round((effMax - effMin) / 2.6)))))
        const pedBucket = isRetrofit ? bRetrofit : bBearingPed
        const plateGeo = new THREE.BoxGeometry(0.76, 0.04, 1.32)
        const brgGeo = new THREE.CylinderGeometry(0.34, 0.36, 0.14, 10)
        const ySeat = hPier + yOffset
        for (let bi = 0; bi < actualCount; bi++) {
          const bx = isYinzhuangReview ? (bi === 0 ? -1.6 : 1.6) : (effMin + ((effMax - effMin) * bi) / Math.max(1, actualCount - 1))
          const pedBot = hPier - capDropAtX(bx) - 0.04
          const pedTop = ySeat + 0.22
          const pedH = Math.max(0.18, pedTop - pedBot)
          pedBucket.addGeometry(new THREE.BoxGeometry(0.96, pedH, 1.56), pMat.clone().multiply(makeMat4([bx, (pedBot + pedTop) * 0.5, 0])))
          bBearingSteel.addGeometry(plateGeo, pMat.clone().multiply(makeMat4([bx, ySeat + 0.23, 0])))
          bBearingRub.addGeometry(brgGeo, pMat.clone().multiply(makeMat4([bx, ySeat + 0.30, 0])))
          bBearingSteel.addGeometry(plateGeo, pMat.clone().multiply(makeMat4([bx, ySeat + 0.365, 0])))
        }
        // 紧贴主梁两侧的抗震挡块（不超过盖梁端且不侵入翼缘/腹板）
        if (addShearKeys) {
          let skLeft = effMin - 0.72
          let skRight = effMax + 0.72
          let allowLeft = true
          let allowRight = true
          if (process.argv.includes('--refine-full-line')) {
            for (const sp of [prevSpan, nextSpan].filter(Boolean)) {
              const ep = sp === prevSpan ? sp.pts.at(-1) : sp.pts[0]
              const lw = ep.lw ?? ep.w / 2, rw = ep.rw ?? ep.w / 2
              if (lw < 1.2 || (br.id === 'S6-3-2' && pIdx === 0) || (br.id === 'S6-3-4' && pIdx === 0)) allowLeft = false
              if (rw < 1.2 || (br.id === 'S6-3-3' && pIdx === br.piers.length - 1) || (br.id === 'S6-3-7' && pIdx === 6)) allowRight = false
              if (sp.type === 'box') {
                const halfTop = (sp.pts[0].w + sp.pts.at(-1).w) / 2 >= 30 ? 0.98 : 1.02
                const extent = x => {
                  const rise = 0.27
                  return 0.54 + (halfTop - 0.54) * Math.min(1, rise / Math.max(0.1, sp.depth - 0.30))
                }
                const left = -lw + 1.65 - extent(skLeft) - 0.46
                const right = rw - 1.65 + extent(skRight) + 0.46
                if (left < skLeft) skLeft = left
                if (right > skRight) skRight = right
              } else if (sp.type === 'steel') {
                const avgW = lw + rw
                const webHalf = avgW >= 40 ? 1.15 : (avgW >= 22 ? 1.22 : 0.92)
                const edgeM = 1.45 + webHalf
                const flangeOut = webHalf + 0.24 + 0.46
                const left = -lw + edgeM - flangeOut
                const right = rw - edgeM + flangeOut
                if (left < skLeft) skLeft = left
                if (right > skRight) skRight = right
              } else if (sp.type === 'steel_box' || sp.type === 'steel_box_twin') {
                const left = -lw + 1.40 - 0.46
                const right = rw - 1.40 + 0.46
                if (left < skLeft) skLeft = left
                if (right > skRight) skRight = right
              }
            }
          }
          if (allowLeft && skLeft >= -capL + 0.21) {
            const skBot = hPier - capDropAtX(skLeft) - 0.04
            const skTop = hPier + 0.64
            const skH = Math.max(0.45, skTop - skBot)
            bPier.addGeometry(new THREE.BoxGeometry(0.42, skH, 1.80), pMat.clone().multiply(makeMat4([skLeft, (skBot + skTop) * 0.5, 0])))
          }
          if (allowRight && skRight <= capR - 0.21) {
            const skBot = hPier - capDropAtX(skRight) - 0.04
            const skTop = hPier + 0.64
            const skH = Math.max(0.45, skTop - skBot)
            bPier.addGeometry(new THREE.BoxGeometry(0.42, skH, 1.80), pMat.clone().multiply(makeMat4([skRight, (skBot + skTop) * 0.5, 0])))
          }
        }
        if (prevSpan && envPrev && dPrev < soffitDepth - 0.05) {
          const diff = soffitDepth - dPrev
          const rMin = clampToGirder ? Math.max(-lSpan, envPrev[0]) : -lSpan
          const rMax = clampToGirder ? Math.min(rSpan, envPrev[1]) : rSpan
          if (rMax > rMin + 0.8) {
            pedBucket.addGeometry(
              new THREE.BoxGeometry(rMax - rMin + 0.4, diff + 0.02, 0.72),
              pMat.clone().multiply(makeMat4([(rMin + rMax) * 0.5, hPier + 0.38 + diff * 0.5, 0.38])),
            )
          }
        }
        if (nextSpan && envNext && dNext < soffitDepth - 0.05) {
          const diff = soffitDepth - dNext
          const rMin = clampToGirder ? Math.max(-lSpan, envNext[0]) : -lSpan
          const rMax = clampToGirder ? Math.min(rSpan, envNext[1]) : rSpan
          if (rMax > rMin + 0.8) {
            pedBucket.addGeometry(
              new THREE.BoxGeometry(rMax - rMin + 0.4, diff + 0.02, 0.72),
              pMat.clone().multiply(makeMat4([(rMin + rMax) * 0.5, hPier + 0.38 + diff * 0.5, -0.38])),
            )
          }
        }
      }

      // 墩底防撞裙座辅助
      const addPlinth = (cx, halfW, halfD) => {
        if (isContext) return
        bBearingPed.addGeometry(
          createChamferedColGeo(0.75, halfW + 0.22, halfD + 0.22, 0.26),
          pMat.clone().multiply(makeMat4([cx, 0, 0])),
        )
      }

      if (pr.type === 'fluted_single') {
        const { capGeo, shaftGeo } = createFlutedSinglePierGeometry(hPier, capL, capR)
        bPier.addGeometry(capGeo, pMat)
        bPier.addGeometry(shaftGeo, pMat)
        addPlinth(0, 2.25, 0.90)
        if (!isContext) {
          addBearingsAcross(capL - 1.1, capR - 1.1, 8)
          addDrainPipes(pMat, hPier, capL, capR, pr.type)
        }
      } else if (pr.type === 'Y' || pr.type === 'Y_aux' || pr.type === 'shared_3ramp') {
        const mainX = pr.main_col_x || 0
        const { capGeo, yGeo, yCapBotE } = createMonolithYPierGeometry(hPier, capL, capR, mainX)
        bPier.addGeometry(capGeo, pMat)
        bPier.addGeometry(yGeo, pMat)
        addPlinth(mainX, 2.15, 0.95)
        if (pr.aux_cols && pr.aux_cols.length > 0) {
          const auxGeo = createChamferedColGeo(yCapBotE + 0.35, 0.98, 0.98, 0.22)
          for (const ax of pr.aux_cols) {
            bPier.addGeometry(auxGeo, pMat.clone().multiply(makeMat4([ax, 0, 0])))
            addPlinth(ax, 0.98, 0.98)
          }
        }
        if (pr.type === 'shared_3ramp') {
          addBearingsAcross(capL, capR, 2, false, false, false, [-2.25, 2.25], 0)
          addBearingsAcross(capL, capR, 2, false, false, false, [-15.1, -10.6], 21.273 - pr.z_deck)
          addBearingsAcross(capL, capR, 2, false, false, false, [-24.0, -20.3], 21.273 - pr.z_deck)
        } else {
          addBearingsAcross(capL - 1.2, capR - 1.2, Math.min(14, Math.max(6, Math.round((capL + capR) / 3.4))), false, true, true)
        }
        if (!isContext && pr.has_drain) addDrainPipes(pMat, hPier, capL, capR, pr.type)
      } else if (pr.type === 'H_pier' || pr.type === 'H_aux') {
        const { capGeo, colGeo, tieGeo, yCapBotE } = createHPierGeometry(hPier, capL, capR)
        bPier.addGeometry(capGeo, pMat)
        bPier.addGeometry(tieGeo, pMat)
        for (const cx of [-3.5, 3.5]) {
          bPier.addGeometry(colGeo, pMat.clone().multiply(makeMat4([cx, 0, 0])))
          addPlinth(cx, 1.18, 0.98)
        }
        if (pr.aux_cols && pr.aux_cols.length > 0) {
          const auxGeo = createChamferedColGeo(yCapBotE + 0.35, 0.98, 0.98, 0.22)
          for (const ax of pr.aux_cols) {
            bPier.addGeometry(auxGeo, pMat.clone().multiply(makeMat4([ax, 0, 0])))
            addPlinth(ax, 0.98, 0.98)
          }
        }
        addBearingsAcross(capL - 1.2, capR - 1.2, Math.min(14, Math.max(8, Math.round((capL + capR) / 3.2))))
        addDrainPipes(pMat, hPier, capL, capR, pr.type)
      } else if (pr.type === 'ramp' || pr.type === 'ramp_heavy' || pr.type === 'ramp_retrofit') {
        const isRetro = pr.type === 'ramp_retrofit'
        if (pr.portal_cols && pr.portal_cols.length === 2 && hPier > 5.2) {
          const [x1, x2] = pr.portal_cols
          const hasAsym = (pr.lw !== undefined && pr.rw !== undefined && Math.abs(pr.lw - pr.rw) > 0.05) || pr.id === 'S6-3-7-P6'
          const capL_p = hasAsym ? (pr.cap_l ?? Math.max(3.8, pr.lw - 0.325)) : Math.max(3.8, w * 0.5 - 0.325)
          const capR_p = hasAsym ? (pr.cap_r ?? Math.max(3.8, pr.rw - 0.325)) : Math.max(3.8, w * 0.5 - 0.325)
          const leftEdge = Math.min(x1 - 1.08, -capL_p)
          const rightEdge = Math.max(x2 + 1.08, capR_p)
          const beamLen = rightEdge - leftEdge
          const beamMidX = (leftEdge + rightEdge) * 0.5
          const beamH = 1.95
          bPier.addGeometry(new THREE.BoxGeometry(beamLen, beamH, 2.05), pMat.clone().multiply(makeMat4([beamMidX, hPier - beamH * 0.5, 0])))
          const { colGeo } = createRampHammerheadPierGeometry(hPier - 0.1, w)
          for (const cx of [x1, x2]) {
            bPier.addGeometry(colGeo, pMat.clone().multiply(makeMat4([cx, 0, 0])))
            addPlinth(cx, 1.08, 0.95)
          }
        } else {
          const capW = Math.max(7.6, w - 0.65)
          const hasAsymCap = pr.cap_l !== undefined && pr.cap_r !== undefined && Math.abs(pr.cap_l - pr.cap_r) > 0.05
          const { capGeo, colGeo, colHalfW } = hasAsymCap
            ? createRampHammerheadPierGeometry(hPier, capW, pr.cap_l, pr.cap_r)
            : createRampHammerheadPierGeometry(hPier, capW)
          bPier.addGeometry(capGeo, pMat)
          bPier.addGeometry(colGeo, pMat)
          addPlinth(0, colHalfW, 0.95)
          if (isRetro) {
            bRetrofit.addGeometry(new THREE.BoxGeometry(capW * 0.94, 0.24, 2.52), pMat.clone().multiply(makeMat4([0, hPier - 0.12, 0])))
          }
        }
        const bearL = pr.id === 'S6-3-4-P0' ? 2.32 : ((pr.lw !== undefined && pr.rw !== undefined && Math.abs(pr.lw - pr.rw) > 0.05) ? Math.max(3.0, pr.lw - 0.55) : w * 0.36)
        const bearR = (pr.lw !== undefined && pr.rw !== undefined && Math.abs(pr.lw - pr.rw) > 0.05) ? Math.max(3.0, pr.rw - 0.55) : w * 0.36
        addBearingsAcross(bearL, bearR, w >= 12 ? 4 : 3, isRetro, true)
      } else if (pr.type === 'pylon_swivel') {
        // ============================================================
        // 地标细化：S4-2-02 33#/34# 40m 双塔转体斜拉桥主塔（锚固钢齿块 + 8向转体撑脚 + 128根斜拉索与阻尼器！）
        // ============================================================
        const pylonGrp = addObject({
          id: `grp-pylon-${pr.id}`,
          name: `${pr.id} 转体斜拉桥主塔（40m塔高 · 16层钢齿块 · 万吨球铰 · 64根斜拉索）`,
          kind: 'group',
          parentId: brGrp,
          layerId: bridgeLayer,
          tags: ['斜拉桥', '主塔', '转体球铰', pr.id],
        })
        const bPylonConc = new GeoBucket()
        const bPylonTurn = new GeoBucket()
        const bPylonSteel = new GeoBucket()
        const bPylonCable = new GeoBucket()
        const bPylonBeacon = new GeoBucket()

        const deckRelY = pr.z_deck - gndY
        const soffitRelY = deckRelY - 8.50
        const pylonH = pr.pylon_h || 40.0
        const topY = deckRelY + pylonH

        // 1) 花瓶收分实心下塔柱（20m -> 9m + 横向建筑装饰凹槽环带）
        const turnTopY = 4.95
        const stemBotY = Math.min(turnTopY, soffitRelY - 4.0)
        const vaseShape = new THREE.Shape()
        vaseShape.moveTo(-4.5, stemBotY)
        vaseShape.lineTo(4.5, stemBotY)
        vaseShape.quadraticCurveTo(5.6, stemBotY + (soffitRelY - stemBotY) * 0.45, 10.0, soffitRelY)
        vaseShape.lineTo(10.0, soffitRelY + 0.5)
        vaseShape.lineTo(-10.0, soffitRelY + 0.5)
        vaseShape.lineTo(-10.0, soffitRelY)
        vaseShape.quadraticCurveTo(-5.6, stemBotY + (soffitRelY - stemBotY) * 0.45, -4.5, stemBotY)
        vaseShape.closePath()
        const vaseGeo = new THREE.ExtrudeGeometry(vaseShape, {
          depth: 8.0, bevelEnabled: true, bevelThickness: 0.22, bevelSize: 0.18, bevelSegments: 2, curveSegments: 10,
        })
        vaseGeo.translate(0, 0, -4.0)
        bPylonConc.addGeometry(vaseGeo, pMat)

        // 2) 万吨级转体球铰精细装配（环形花岗岩防撞围堰岛保护 + 上转盘 + 8向钢箱撑脚 + 下转盘 + 千斤顶反力座）
        bPylonTurn.addGeometry(new THREE.CylinderGeometry(7.3, 7.7, 2.8, 32), pMat.clone().multiply(makeMat4([0, stemBotY - 1.4, 0])))
        bPylonSteel.addGeometry(new THREE.CylinderGeometry(8.1, 8.1, 0.36, 32), pMat.clone().multiply(makeMat4([0, stemBotY - 3.0, 0])))
        bPylonTurn.addGeometry(new THREE.CylinderGeometry(8.6, 9.0, 1.95, 32), pMat.clone().multiply(makeMat4([0, stemBotY - 4.15, 0])))
        for (let a = 0; a < 8; a++) {
          const ang = (a * Math.PI) / 4
          const legR = 6.3
          bPylonSteel.addGeometry(
            new THREE.BoxGeometry(0.95, 1.25, 1.45),
            pMat.clone().multiply(makeMat4([Math.cos(ang) * legR, stemBotY - 2.45, Math.sin(ang) * legR], [0, -ang, 0])),
          )
        }
        // 转体牵引反力座与安全隔离岛底座（严密嵌入中分带防撞岛内，下承台座直抵主承台顶面）
        for (const sgn of [-1, 1]) {
          bPylonTurn.addGeometry(new THREE.BoxGeometry(2.4, 1.8, 2.2), pMat.clone().multiply(makeMat4([sgn * 9.5, stemBotY - 4.1, 0])))
          bPylonTurn.addGeometry(new THREE.BoxGeometry(2.8, 1.75, 2.6), pMat.clone().multiply(makeMat4([sgn * 9.5, -0.825, 0])))
        }
        bPylonTurn.addGeometry(new THREE.CylinderGeometry(10.5, 10.8, 0.42, 36), pMat.clone().multiply(makeMat4([0, 0.21, 0])))
        bPylonTurn.addGeometry(new THREE.CylinderGeometry(9.2, 9.6, 1.80, 32), pMat.clone().multiply(makeMat4([0, -0.80, 0])))

        // 3) 40m 建筑收分主塔身 + 两侧纵向棱线肋 + 顶部检修平台环 + 钢塔冠 + 双航空障碍灯
        const shaftShape = new THREE.Shape()
        shaftShape.moveTo(-4.0, deckRelY - 0.5)
        shaftShape.lineTo(4.0, deckRelY - 0.5)
        shaftShape.lineTo(2.9, topY - 2.6)
        shaftShape.lineTo(2.4, topY)
        shaftShape.lineTo(-2.4, topY)
        shaftShape.lineTo(-2.9, topY - 2.6)
        shaftShape.closePath()
        const shaftGeo = new THREE.ExtrudeGeometry(shaftShape, {
          depth: 2.9, bevelEnabled: true, bevelThickness: 0.16, bevelSize: 0.14, bevelSegments: 2,
        })
        shaftGeo.translate(0, 0, -1.45)
        shaftGeo.rotateY(Math.PI / 2)
        bPylonConc.addGeometry(shaftGeo, pMat)

        // 塔冠钢帽 + 检修栏杆环 + 塔侧亮化线条槽
        bPylonSteel.addGeometry(new THREE.BoxGeometry(3.35, 1.45, 5.3), pMat.clone().multiply(makeMat4([0, topY + 0.65, 0])))
        bPylonSteel.addGeometry(new THREE.BoxGeometry(3.65, 0.25, 5.65), pMat.clone().multiply(makeMat4([0, topY - 0.1, 0])))
        for (const sx of [-1.56, 1.56]) {
          bPylonSteel.addGeometry(new THREE.BoxGeometry(0.16, pylonH - 4.0, 0.42), pMat.clone().multiply(makeMat4([sx, deckRelY + pylonH * 0.5, 0])))
        }
        for (const bz of [-1.6, 1.6]) {
          bPylonBeacon.addGeometry(new THREE.SphereGeometry(0.36, 10, 8), pMat.clone().multiply(makeMat4([0, topY + 1.85, bz])))
          bPylonSteel.addGeometry(new THREE.CylinderGeometry(0.06, 0.08, 0.55, 6), pMat.clone().multiply(makeMat4([0, topY + 1.55, bz])))
        }

        // 4) 16 层钢锚箱齿块 + 沿着实际弯曲桥面中分带精准锚固的双索面 64 根斜拉索 + 索导管阻尼器
        const nPairs = pr.stay_pairs || 16
        const spanN = pr.stay_span_n || 92.0
        const spanS = pr.stay_span_s || 92.0
        const upVec = new THREE.Vector3(0, 1, 0)
        const twrP = new THREE.Vector3()
        for (let ci = 0; ci < nPairs; ci++) {
          const frac = ci / Math.max(1, nPairs - 1)
          const yTower = deckRelY + 15.5 + frac * (pylonH - 18.0)
          // 索塔钢锚箱突出齿块
          bPylonSteel.addGeometry(new THREE.BoxGeometry(3.22, 0.55, 5.1 - frac * 1.1), pMat.clone().multiply(makeMat4([0, yTower, 0])))

          for (const dirZ of [-1, 1]) {
            const maxSpan = dirZ < 0 ? spanS : spanN
            const distS = 15.5 + frac * (maxSpan - 15.5)
            // local +Z 为向北 (-s)，local -Z 为向南 (+s)
            const sAnchor = pr.s - dirZ * distS
            const deckSample = evalSub2CsAtS(sAnchor)
            const zTower = dirZ * 2.20

            for (const xPlane of [-1.18, 1.18]) {
              twrP.set(xPlane, yTower, zTower).applyMatrix4(pMat)
              const pA = twrP.clone()
              let pB
              let anchorAz = pr.az
              if (deckSample) {
                anchorAz = deckSample.az
                pB = new THREE.Vector3(
                  deckSample.p[0] + Math.cos(anchorAz) * xPlane,
                  deckSample.p[1] + 0.44,
                  deckSample.p[2] + Math.sin(anchorAz) * xPlane,
                )
              } else {
                const fallbackDeck = new THREE.Vector3(xPlane, deckRelY + 0.44, dirZ * distS).applyMatrix4(pMat)
                pB = fallbackDeck
              }

              const vec = new THREE.Vector3().subVectors(pB, pA)
              const len = vec.length()
              const dir = vec.clone().normalize()
              const q = new THREE.Quaternion().setFromUnitVectors(upVec, dir)
              const mid = pA.clone().addScaledVector(vec, 0.5)

              // 10边形平滑白色 HDPE 斜拉索
              bPylonCable.addGeometry(
                new THREE.CylinderGeometry(0.125, 0.125, len, 10),
                makeMat4Quat([mid.x, mid.y, mid.z], q),
              )
              // 塔端锚具护罩 + 桥面索导管阻尼器 + 贴合弯曲中分带岛台的锚固底座
              const topBootPos = pA.clone().addScaledVector(dir, 1.1)
              bPylonSteel.addGeometry(
                new THREE.CylinderGeometry(0.20, 0.17, 1.6, 8),
                makeMat4Quat([topBootPos.x, topBootPos.y, topBootPos.z], q),
              )
              const bootPos = pB.clone().addScaledVector(dir, -1.4)
              bPylonSteel.addGeometry(
                new THREE.CylinderGeometry(0.19, 0.23, 2.8, 8),
                makeMat4Quat([bootPos.x, bootPos.y, bootPos.z], q),
              )
              bPylonConc.addGeometry(
                new THREE.BoxGeometry(0.46, 0.42, 1.15),
                makeMat4([pB.x, pB.y + 0.08, pB.z], [0, -anchorAz, 0]),
              )
            }
          }
        }

        addBucketMesh(`${pr.id}-主塔塔身与花瓶下塔柱`, pylonGrp, bridgeLayer, 'mat-concrete-pier', ['斜拉桥', '主塔', '墩柱'], bPylonConc)
        addBucketMesh(`${pr.id}-万吨级转体球铰上/下转盘与反力座`, pylonGrp, bridgeLayer, 'mat-concrete-girder', ['斜拉桥', '转体球铰'], bPylonTurn)
        addBucketMesh(`${pr.id}-16层索塔钢锚箱、8向撑脚、塔冠与阻尼器`, pylonGrp, bridgeLayer, 'mat-steel-stiffener', ['斜拉桥', '钢构'], bPylonSteel)
        addBucketMesh(`${pr.id}-双面扇形高强斜拉索（64根）`, pylonGrp, bridgeLayer, 'mat-stay-cable', ['斜拉桥', '斜拉索'], bPylonCable)
        addBucketMesh(`${pr.id}-塔顶双航空障碍灯`, pylonGrp, bridgeLayer, 'mat-aviation-beacon', ['斜拉桥', '照明'], bPylonBeacon)
      } else if (pr.type === 'portal_3col') {
        const cols = pr.portal_cols || [-18.5, 0, 18.5]
        const minX = Math.min(...cols, -capL)
        const maxX = Math.max(...cols, capR)
        const beamLen = (maxX - minX) + 2.4
        const beamMidX = (minX + maxX) * 0.5
        const beamH = pr.cap_h || 2.35
        const beamD = beamH >= 2.8 ? 3.1 : 2.55
        bPier.addGeometry(new THREE.BoxGeometry(beamLen, beamH, beamD), pMat.clone().multiply(makeMat4([beamMidX, hPier - beamH * 0.5, 0])))
        const colH = Math.max(1.8, hPier - beamH + 0.35)
        for (const cx of cols) {
          const isCenter = Math.abs(cx) < 0.5 && cols.length === 3
          const halfW = isCenter && beamH >= 2.8 ? 1.45 : (isCenter ? 1.05 : 0.92)
          bPier.addGeometry(createChamferedColGeo(colH, halfW, halfW, 0.20), pMat.clone().multiply(makeMat4([cx, 0, 0])))
          addPlinth(cx, halfW, halfW)
        }
        addBearingsAcross(Math.max(0.5, capL - 1.2), Math.max(0.5, capR - 1.2), Math.min(12, Math.max(4, Math.round((capL + capR) / 3.4))))
        if (!isContext && pr.has_drain) addDrainPipes(pMat, hPier, Math.max(3, capL), Math.max(3, capR), 'H_pier')
      } else if (pr.type === 'abutment') {
        const isStartAbutment = !prevSpan && Boolean(nextSpan)
        const backDir = isStartAbutment ? 1 : -1
        // 桥台前墙与台帽（顶面平齐 hPier，与支座/梁底严密咬合，绝不悬空！）
        bPier.addGeometry(new THREE.BoxGeometry(w, hPier + 1.8, 2.6), pMat.clone().multiply(makeMat4([0, (hPier - 1.8) * 0.5, backDir * 0.35])))
        // 桥台支座与垫石
        addBearingsAcross(capL, capR, Math.min(12, Math.max(3, Math.round(w / 3.4))), false, false, true)
        // 台背胸墙（紧贴梁端封口，顶面与桥面齐平）
        const bwH = soffitDepth + 0.36
        if (!isYinzhuangOldReview) bPier.addGeometry(new THREE.BoxGeometry(w, bwH, 0.72), pMat.clone().multiply(makeMat4([0, hPier + bwH * 0.5, backDir * 1.15])))
        // 桥台两侧八字耳墙与护坡翼墙（向接线道路封闭收口）
        if (!shortAbutment && !isYinzhuangOldReview) for (const sgn of [-1, 1]) {
          bPier.addGeometry(new THREE.BoxGeometry(0.75, hPier + bwH + 1.2, 4.4), pMat.clone().multiply(makeMat4([sgn * (w * 0.5 - 0.38), (hPier + bwH - 1.2) * 0.5, backDir * 2.2])))
        }
      } else {
        bPier.addGeometry(new THREE.BoxGeometry(w, 0.98, 1.55), pMat.clone().multiply(makeMat4([0, hPier - 0.49, 0])))
        addBearingsAcross(capL, capR, Math.min(10, Math.max(3, Math.round(w / 4.0))), false, false, true)
        const nCols = Math.max(2, Math.round(w / 6.4))
        for (let ci = 0; ci < nCols; ci++) {
          const cx = -w * 0.44 + (w * 0.88 * ci) / Math.max(1, nCols - 1)
          bPier.addGeometry(new THREE.CylinderGeometry(0.58, 0.58, hPier + 2.2, 12), pMat.clone().multiply(makeMat4([cx, (hPier - 2.2) * 0.5, 0])))
          if (pr.gfrp_fender) {
            bFender.addGeometry(new THREE.CylinderGeometry(0.78, 0.78, 1.65, 14), pMat.clone().multiply(makeMat4([cx, 1.95, 0])))
          }
        }
      }

      // 3) 地下承台与深层钻孔灌注桩（65 ~ 95m）
      if (!isContext) {
        const isSwivel = pr.type === 'pylon_swivel'
        const isPortal3 = pr.type === 'portal_3col'
        const isRampPortal = (pr.type === 'ramp' || pr.type === 'ramp_heavy' || pr.type === 'ramp_retrofit') && pr.portal_cols && pr.portal_cols.length === 2 && hPier > 5.2
        const isH = pr.type === 'H_pier' || pr.type === 'H_aux'
        const isYOrFlut = pr.type === 'Y' || pr.type === 'Y_aux' || pr.type === 'fluted_single' || pr.type === 'shared_3ramp'

        if (isSwivel) {
          bPileCap.addGeometry(new THREE.BoxGeometry(34.5, 6.0, 22.5), pMat.clone().multiply(makeMat4([0, -4.5, 0])))
          const pLen = pr.pile_len || 95.0
          const gPileGeo = new THREE.CylinderGeometry(0.9, 0.9, pLen, 8)
          for (let ix = 0; ix < 7; ix++) {
            const cx = -13.5 + ix * 4.5
            for (let iz = 0; iz < 5; iz++) {
              const cz = -9.0 + iz * 4.5
              bPileShaft.addGeometry(gPileGeo, pMat.clone().multiply(makeMat4([cx, -7.5 - pLen * 0.5, cz])))
              totalPiles++
            }
          }
        } else if (shortAbutment) {
          // S4-8-3 / S4-9-3: two 1.2 m diameter piles at each abutment,
          // 3.70 m apart. The generic four-pile buried cap is not present.
          const bottoms = br.id === 'S4-8' ? [-39.304, -38.904] : [-37.641, -37.475]
          const topY = gndY - 1.8
          const bottomY = bottoms[Math.min(idx, 1)]
          const pileLength = topY - bottomY
          const pileGeo = new THREE.CylinderGeometry(0.6, 0.6, pileLength, 16)
          for (const cx of [-1.85, 1.85]) {
            bPileShaft.addGeometry(pileGeo, pMat.clone().multiply(makeMat4([cx, (topY + bottomY) / 2 - gndY, 0])))
            totalPiles++
          }
        } else if ((isPortal3 || isRampPortal) && pr.portal_cols && pr.portal_cols.length > 0) {
          const pGeo3 = new THREE.CylinderGeometry(pr.pile_d * 0.5, pr.pile_d * 0.5, pr.pile_len, 8)
          for (const cx of pr.portal_cols) {
            const isC = isPortal3 && Math.abs(cx) < 0.5 && pr.portal_cols.length === 3
            const cw = isPortal3 ? (isC ? 6.2 : 3.0) : (pr.type === 'ramp_heavy' ? 4.4 : 3.4)
            bPileCap.addGeometry(new THREE.BoxGeometry(cw, 2.5, 6.4), pMat.clone().multiply(makeMat4([cx, -2.35, 0])))
            const xOffs = isC ? [-1.8, 1.8] : (isRampPortal && pr.type === 'ramp_heavy' ? [-1.1, 1.1] : [0])
            for (const dx of xOffs) {
              for (const dz of [-1.9, 1.9]) {
                bPileShaft.addGeometry(pGeo3, pMat.clone().multiply(makeMat4([cx + dx, -3.6 - pr.pile_len * 0.5, dz])))
                totalPiles++
              }
            }
          }
        } else if (pr.type === 'river_column') {
          const nCols = Math.max(2, Math.round(w / 6.4))
          const pCapW = w * 0.88 + 2.4
          bPileCap.addGeometry(new THREE.BoxGeometry(pCapW, 2.5, 5.6), pMat.clone().multiply(makeMat4([0, -2.35, 0])))
          const pileGeo = new THREE.CylinderGeometry(pr.pile_d * 0.5, pr.pile_d * 0.5, pr.pile_len, 8)
          for (let ci = 0; ci < nCols; ci++) {
            const cx = -w * 0.44 + (w * 0.88 * ci) / Math.max(1, nCols - 1)
            for (const cz of [-1.7, 1.7]) {
              bPileShaft.addGeometry(pileGeo, pMat.clone().multiply(makeMat4([cx, -3.6 - pr.pile_len * 0.5, cz])))
              totalPiles++
            }
          }
        } else if (pr.type === 'abutment') {
          const isStartAbutment = !prevSpan && Boolean(nextSpan)
          const backDir = isStartAbutment ? 1 : -1
          const pCapW = w + 0.6
          const capZ = backDir * 0.35
          bPileCap.addGeometry(new THREE.BoxGeometry(pCapW, 2.5, 5.2), pMat.clone().multiply(makeMat4([0, -2.35, capZ])))
          const nPilesX = Math.max(2, Math.round(w / 4.2))
          const pileGeo = new THREE.CylinderGeometry(pr.pile_d * 0.5, pr.pile_d * 0.5, pr.pile_len, 8)
          for (let ix = 0; ix < nPilesX; ix++) {
            const cx = -w * 0.44 + (w * 0.88 * ix) / Math.max(1, nPilesX - 1)
            for (const dz of [-1.5, 1.5]) {
              bPileShaft.addGeometry(pileGeo, pMat.clone().multiply(makeMat4([cx, -3.6 - pr.pile_len * 0.5, capZ + dz])))
              totalPiles++
            }
          }
        } else {
          const grid = pr.pile_grid || (isH ? [3, 2] : (isYOrFlut ? [2, 3] : [2, 2]))
          const pCapW = isH ? 10.0 : (isYOrFlut ? 5.9 : Math.max(3.6, Math.min(w * 0.82, 6.6)))
          const pCapD = grid[1] >= 3 ? 9.4 : 6.25
          const pCapH = grid[0] === 3 && grid[1] === 3 ? 3.0 : 2.5
          const mainX = pr.main_col_x || 0

          bPileCap.addGeometry(new THREE.BoxGeometry(pCapW, pCapH, pCapD), pMat.clone().multiply(makeMat4([mainX, -pCapH * 0.5 - 1.1, 0])))
          const pileGeo = new THREE.CylinderGeometry(pr.pile_d * 0.5, pr.pile_d * 0.5, pr.pile_len, 8)
          for (let ix = 0; ix < grid[0]; ix++) {
            const cx = mainX + (grid[0] === 1 ? 0 : -(pCapW * 0.36) + (pCapW * 0.72 * ix) / (grid[0] - 1))
            for (let iz = 0; iz < grid[1]; iz++) {
              const cz = grid[1] === 1 ? 0 : -(pCapD * 0.35) + (pCapD * 0.70 * iz) / (grid[1] - 1)
              bPileShaft.addGeometry(pileGeo, pMat.clone().multiply(makeMat4([cx, -pCapH - 1.1 - pr.pile_len * 0.5, cz])))
              totalPiles++
            }
          }
          if (pr.aux_cols && pr.aux_cols.length > 0) {
            const auxLen = Math.max(68, pr.pile_len - 4)
            const auxPileGeo = new THREE.CylinderGeometry(0.8, 0.8, auxLen, 8)
            for (const ax of pr.aux_cols) {
              bPileCap.addGeometry(new THREE.BoxGeometry(2.6, 2.5, 6.4), pMat.clone().multiply(makeMat4([ax, -2.35, 0])))
              for (const az of [-2.0, 2.0]) {
                bPileShaft.addGeometry(auxPileGeo, pMat.clone().multiply(makeMat4([ax, -3.6 - auxLen * 0.5, az])))
                totalPiles++
              }
            }
          }
        }
      }
    }

    const deckMatId = isContext ? 'mat-asphalt-context' : (isMainGroundBridge ? 'mat-asphalt-ground' : (isWide ? 'mat-asphalt-main' : 'mat-asphalt-ramp'))
    const boxMatId = isContext ? 'mat-concrete-context' : 'mat-concrete-girder'
    const pierMatId = isContext ? 'mat-concrete-context' : 'mat-concrete-pier'
    const barMatId = isContext ? 'mat-concrete-context' : 'mat-concrete-barrier'

    addBucketMesh(`${br.code}-桥面沥青铺装`, brGrp, bridgeLayer, deckMatId, ['桥面铺装', br.id], bDeck)
    addBucketMesh(`${br.code}-地面桥延续S3-3花岗岩人行道`, brGrp, bridgeLayer, 'mat-sidewalk-granite', ['人行道', '桥面系', br.id], bGbSw)
    addBucketMesh(`${br.code}-地面桥延续S3-3透水非机动车道`, brGrp, bridgeLayer, 'mat-bikelane-red', ['非机动车道', '桥面系', br.id], bGbBike)
    addBucketMesh(`${br.code}-地面桥延续中央绿化隔离带`, brGrp, bridgeLayer, 'mat-hedge', ['绿化', '桥面系', br.id], bGbHedge)
    addBucketMesh(`${br.code}-桥面白色车道标线`, brGrp, bridgeLayer, 'mat-marking-white', ['标线', '桥面系', br.id], bMarkWhite)
    addBucketMesh(`${br.code}-桥面中央黄色双实线`, brGrp, bridgeLayer, 'mat-marking-yellow', ['标线', '桥面系', br.id], bMarkYellow)
    addBucketMesh(`${br.code}-混凝土主梁、桥面板与横隔梁`, brGrp, bridgeLayer, boxMatId, ['主梁', '箱梁', br.id], bConcreteBox)
    addBucketMesh(`${br.code}-钢混组合槽型梁`, brGrp, bridgeLayer, 'mat-steel-composite', ['主梁', '钢混组合梁', br.id], bSteelComposite)
    addBucketMesh(`${br.code}-闭口正交异性钢箱梁`, brGrp, bridgeLayer, 'mat-steel-box', ['主梁', '钢箱梁', br.id], bSteelBox)
    addBucketMesh(`${br.code}-钢横联、端封板与加劲肋`, brGrp, bridgeLayer, 'mat-steel-stiffener', ['主梁', '钢构', br.id], bSteelStiff)
    addBucketMesh(`${br.code}-防撞护栏与中分带`, brGrp, bridgeLayer, barMatId, ['护栏', '桥面系', br.id], bBarrier)
    addBucketMesh(`${br.code}-护栏顶镀锌钢管扶手`, brGrp, bridgeLayer, 'mat-steel-pole', ['护栏', '桥面系', br.id], bBarrierRail)
    addBucketMesh(`${br.code}-分流鼻端防撞垫（黄）`, brGrp, bridgeLayer, 'mat-gore-yellow', ['交安', br.id], bGoreY)
    addBucketMesh(`${br.code}-分流鼻端防撞垫（黑）`, brGrp, bridgeLayer, 'mat-gore-black', ['交安', br.id], bGoreB)

    addBucketMesh(`${br.code}-桥墩墩身、盖梁与抗震挡块`, brGrp, bridgeLayer, pierMatId, ['墩柱', '盖梁', br.id], bPier)
    addBucketMesh(`${br.code}-利旧改造节点饰环`, brGrp, bridgeLayer, 'mat-retrofit-accent', ['墩柱', '改造', br.id], bRetrofit)
    addBucketMesh(`${br.code}-支座垫石与墩底防撞裙座`, brGrp, bridgeLayer, 'mat-concrete-cap', ['支座', '墩柱', br.id], bBearingPed)
    addBucketMesh(`${br.code}-盆式支座上/下锚固钢板`, brGrp, bridgeLayer, 'mat-steel-stiffener', ['支座', br.id], bBearingSteel)
    addBucketMesh(`${br.code}-盆式橡胶支座胶鼓`, brGrp, bridgeLayer, 'mat-bearing-rubber', ['支座', br.id], bBearingRub)
    addBucketMesh(`${br.code}-SF-11桥墩集中排水管`, brGrp, bridgeLayer, 'mat-drain-downspout', ['排水', '附属', br.id], bDrainPipe)
    addBucketMesh(`${br.code}-水中墩GFRP防撞护舷`, brGrp, bridgeLayer, 'mat-gfrp-fender', ['防撞', br.id], bFender)

    addBucketMesh(`${br.code}-钢筋混凝土承台`, grpSubFound, 'layer-pilecaps', 'mat-concrete-cap', ['承台', br.id], bPileCap)
    addBucketMesh(`${br.code}-深层钻孔灌注桩`, grpSubFound, 'layer-piles', 'mat-concrete-pile', ['桩基', br.id], bPileShaft)
  }

  // --------------------------------------------------------------------------
  // 3E. 六线高铁走廊 + 25kV 三维接触网 + 精细复兴号动车 + 枫南线盾构（含内部地铁轨道）
  // --------------------------------------------------------------------------
  {
    const bRailExistBox = new GeoBucket()
    const bRailPlanBox = new GeoBucket()
    const bRailBallast = new GeoBucket()
    const bRailSteel = new GeoBucket()
    const bCatWire = new GeoBucket()
    const bInsulator = new GeoBucket()
    const bRailFence = new GeoBucket()
    const bTrainBody = new GeoBucket()
    const bTrainStripe = new GeoBucket()
    const bTrainGlass = new GeoBucket()
    const bTrainBogie = new GeoBucket()

    const upVec = new THREE.Vector3(0, 1, 0)
    const addTubeSeg = (bkt, pA, pB, r) => {
      const vec = new THREE.Vector3().subVectors(pB, pA)
      const len = vec.length()
      if (len < 0.05) return
      const mid = pA.clone().addScaledVector(vec, 0.5)
      const q = new THREE.Quaternion().setFromUnitVectors(upVec, vec.normalize())
      bkt.addGeometry(new THREE.CylinderGeometry(r, r, len, 5), makeMat4Quat([mid.x, mid.y, mid.z], q))
    }

    for (const rl of data.railways || []) {
      const pts = rl.pts
      if (!pts || pts.length < 2) continue
      const isPlanned = rl.status === 'planned'
      const boxBkt = isPlanned ? bRailPlanBox : bRailExistBox

      // 高铁 32m 简支箱梁（锐利折痕 + 封口）
      sweepRibbonToBucket(boxBkt, pts, [
        [-0.50, 0.00, 0.00], [-0.50, -0.45, 0.05], [-0.36, -0.95, 0.15],
        [-0.28, -3.05, 0.30], [0.28, -3.05, 0.70], [0.36, -0.95, 0.85],
        [0.50, -0.45, 0.95], [0.50, 0.00, 1.00],
      ], true, 0.04, true, true)

      if (!isPlanned) {
        // 高铁桥面两侧混凝土防撞遮板电缆槽 + 镀锌检修栏杆
        for (const side of [-1, 1]) {
          const wPts = pts.map((p) => {
            const off = side * (rl.width * 0.5 - 0.25)
            return { p: [p.p[0] + Math.cos(p.az) * off, p.p[1], p.p[2] + Math.sin(p.az) * off], az: p.az, w: 0.5 }
          })
          sweepRibbonToBucket(boxBkt, wPts, [[-0.24, 0, 0], [-0.24, 0.72, 0.3], [0.24, 0.72, 0.7], [0.24, 0, 1]], false, 0.05, true, true)
          const rPts = pts.map((p) => {
            const off = side * (rl.width * 0.5 - 0.12)
            return { p: [p.p[0] + Math.cos(p.az) * off, p.p[1] + 1.25, p.p[2] + Math.sin(p.az) * off], az: p.az, w: 0.1 }
          })
          sweepRibbonToBucket(bRailFence, rPts, [[-0.04, -0.04, 0], [0.04, -0.04, 0.3], [0.04, 0.04, 0.6], [-0.04, 0.04, 1]], false, 0.1, true, false)
        }

        // CRTS 无砟轨道底座板 + 双线/单线 60kg/m 重型钢轨
        const trackOffsets = rl.width > 10.0 ? [-2.5, 2.5] : [0.0]
        for (const tOff of trackOffsets) {
          const slabPts = pts.map((p) => ({
            p: [p.p[0] + Math.cos(p.az) * tOff, p.p[1] + 0.02, p.p[2] + Math.sin(p.az) * tOff],
            az: p.az, w: 2.8,
          }))
          sweepRibbonToBucket(bRailBallast, slabPts, [[-1.35, 0, 0], [-1.35, 0.18, 0.2], [1.35, 0.18, 0.8], [1.35, 0, 1]], false, 0.06, true, true)
          for (const gOff of [-0.72, 0.72]) {
            const rPts = pts.map((p) => ({
              p: [p.p[0] + Math.cos(p.az) * (tOff + gOff), p.p[1] + 0.20, p.p[2] + Math.sin(p.az) * (tOff + gOff)],
              az: p.az, w: 0.14,
            }))
            sweepRibbonToBucket(bRailSteel, rPts, [[-0.07, 0, 0], [0.07, 0, 0.25], [0.07, 0.17, 0.5], [-0.07, 0.17, 0.75]], false, 0.1, true, false)
          }
        }
      }

      // 高铁圆端形桥墩 + 跨地面主干路门架式桥墩 + 25kV 接触网双桁架钢门架
      const trackOffsets = rl.width > 10.0 ? [-2.5, 2.5] : [0.0]
      const catenaryAnchors = trackOffsets.map(() => [])
      const railSpanStep = pts.length > 1 ? Math.hypot(pts[1].p[0] - pts[0].p[0], pts[1].p[2] - pts[0].p[2]) : 30.0
      const sub2GndRoad = (data.roads || []).find((r) => r.id === 'ROAD-SUB2-GND-K')
      const distToSub2Gnd = (px, pz) => {
        if (!sub2GndRoad) return Infinity
        let minD = Infinity
        for (const gp of sub2GndRoad.pts) {
          const rx = Math.cos(gp.az), rz = Math.sin(gp.az)
          const fx = -Math.sin(gp.az), fz = Math.cos(gp.az)
          const lat = Math.abs((px - gp.p[0]) * rx + (pz - gp.p[2]) * rz)
          const lon = Math.abs((px - gp.p[0]) * fx + (pz - gp.p[2]) * fz)
          if (lon < 12.0) {
            const clearance = lat - gp.w * 0.5
            if (clearance < minD) minD = clearance
          }
        }
        return minD
      }

      for (let i = 1; i < pts.length - 1; i++) {
        const p = pts[i]
        const rx = Math.cos(p.az), rz = Math.sin(p.az)
        const pH = Math.max(4.0, p.p[1] - 3.05 - 2.6)
        const roadClr = distToSub2Gnd(p.p[0], p.p[2])
        if (roadClr < 3.5) {
          // 若正常高铁墩位落入地面主干路范围内，改用沿铁路两侧错开跨路的双排架过渡门墩，绝不侵入地面行车道！
          const shiftAlong = Math.min(railSpanStep * 0.48, 22.0)
          const tx = -Math.sin(p.az), tz = Math.cos(p.az)
          for (const sgn of [-1, 1]) {
            const spx = p.p[0] + tx * sgn * shiftAlong
            const spz = p.p[2] + tz * sgn * shiftAlong
            if (distToSub2Gnd(spx, spz) >= 2.2) {
              boxBkt.addGeometry(
                new THREE.CylinderGeometry(1.05, 1.15, pH, 10),
                makeMat4([spx, 2.6 + pH * 0.5, spz], [0, -p.az, 0], [rl.width > 10 ? 2.2 : 1.4, 1, 1]),
              )
              boxBkt.addGeometry(
                new THREE.BoxGeometry(rl.width > 10 ? 6.0 : 3.6, 0.85, 2.4),
                makeMat4([spx, 2.6 + pH - 0.42, spz], [0, -p.az, 0]),
              )
            }
          }
        } else {
          boxBkt.addGeometry(
            new THREE.CylinderGeometry(1.15, 1.25, pH, 12),
            makeMat4([p.p[0], 2.6 + pH * 0.5, p.p[2]], [0, -p.az, 0], [rl.width > 10 ? 2.4 : 1.5, 1, 1]),
          )
          // 桥墩顶帽
          boxBkt.addGeometry(
            new THREE.BoxGeometry(rl.width > 10 ? 6.2 : 3.8, 0.85, 2.6),
            makeMat4([p.p[0], 2.6 + pH - 0.42, p.p[2]], [0, -p.az, 0]),
          )
        }

        if (!isPlanned && i % 2 === 0) {
          const halfW = rl.width * 0.46
          const mastH = 7.8
          for (const sgn of [-1, 1]) {
            bRailSteel.addGeometry(
              new THREE.BoxGeometry(0.28, mastH, 0.28),
              makeMat4([p.p[0] + rx * sgn * halfW, p.p[1] + mastH * 0.5, p.p[2] + rz * sgn * halfW], [0, -p.az, 0]),
            )
          }
          // 上下双弦杆接触网桁架硬横梁
          for (const by of [mastH - 0.35, mastH - 1.15]) {
            bRailSteel.addGeometry(
              new THREE.BoxGeometry(halfW * 2 + 0.5, 0.22, 0.24),
              makeMat4([p.p[0], p.p[1] + by, p.p[2]], [0, -p.az, 0]),
            )
          }
          // 每股道正上方棕红悬式绝缘子 + 定位器
          trackOffsets.forEach((tOff, ti) => {
            const ax = p.p[0] + rx * tOff
            const azp = p.p[2] + rz * tOff
            bInsulator.addGeometry(new THREE.CylinderGeometry(0.14, 0.14, 0.65, 8), makeMat4([ax, p.p[1] + mastH - 1.5, azp]))
            catenaryAnchors[ti].push({
              mess: new THREE.Vector3(ax, p.p[1] + mastH - 1.85, azp),
              cont: new THREE.Vector3(ax, p.p[1] + 5.65, azp),
            })
          })
        }
      }

      // 逐跨拉设三维接触线、抛物线承力索与竖向吊弦
      if (!isPlanned) {
        for (const ancList of catenaryAnchors) {
          for (let k = 0; k < ancList.length - 1; k++) {
            const A = ancList[k], B = ancList[k + 1]
            // 接触线（平直）
            addTubeSeg(bCatWire, A.cont, B.cont, 0.032)
            // 抛物线承力索（4段逼近垂度 0.55m）+ 3根竖向吊弦
            const nSub = 4
            let prevM = A.mess
            for (let s = 1; s <= nSub; s++) {
              const t = s / nSub
              const sag = 0.55 * 4 * t * (1 - t)
              const curM = new THREE.Vector3().lerpVectors(A.mess, B.mess, t)
              curM.y -= sag
              addTubeSeg(bCatWire, prevM, curM, 0.028)
              if (s < nSub) {
                const curC = new THREE.Vector3().lerpVectors(A.cont, B.cont, t)
                addTubeSeg(bCatWire, curC, curM, 0.018)
              }
              prevM = curM
            }
          }
        }
      }

      // 沪昆高铁与通甬高铁上放置精细流线 4 编组 CR400BF 复兴号动车组
      if (rl.has_train) {
        const trackOff = rl.id === 'RAIL-HUKUN' ? -2.5 : 2.5
        const tPts = (rl.id === 'RAIL-HUKUN' ? pts : [...pts].reverse()).map((p) =>
          new THREE.Vector3(p.p[0] + Math.cos(p.az) * trackOff, p.p[1] + 0.35, p.p[2] + Math.sin(p.az) * trackOff),
        )
        const curve = new THREE.CatmullRomCurve3(tPts)
        const uPos = rl.id === 'RAIL-HUKUN' ? 0.44 : 0.56
        const pos = curve.getPointAt(uPos)
        const ahead = curve.getPointAt(Math.min(0.99, uPos + 0.015))
        const yaw = Math.atan2(ahead.x - pos.x, ahead.z - pos.z)
        addDetailedFuxingTrain(bTrainBody, bTrainStripe, bTrainGlass, bTrainBogie, bRailFence, makeParentMat(pos.x, pos.y, pos.z, yaw))
      }
    }

    addBucketMesh('既有与在建高铁箱梁、桥墩与桥面电缆槽（沪昆/通甬/苏杭）', grpRailTunnel, 'layer-railways', 'mat-rail-box', ['高铁', '铁路', '箱梁'], bRailExistBox)
    addBucketMesh('规划高铁走廊半透明示意（沪杭高铁/动车走行线）', grpRailTunnel, 'layer-railways', 'mat-rail-planned', ['高铁', '规划'], bRailPlanBox)
    addBucketMesh('高铁CRTS无砟轨道底座板', grpRailTunnel, 'layer-railways', 'mat-rail-ballast', ['高铁', '轨道'], bRailBallast)
    addBucketMesh('高铁60kg/m钢轨与25kV接触网双弦门架', grpRailTunnel, 'layer-railways', 'mat-rail-steel', ['高铁', '接触网', '钢轨'], bRailSteel)
    addBucketMesh('25kV接触网三维接触线、抛物线承力索与吊弦', grpRailTunnel, 'layer-railways', 'mat-catenary-wire', ['高铁', '接触网'], bCatWire)
    addBucketMesh('25kV接触网棕红陶瓷绝缘子', grpRailTunnel, 'layer-railways', 'mat-insulator-brown', ['高铁', '接触网'], bInsulator)
    addBucketMesh('高铁桥面镀锌防护栏杆与受电弓', grpRailTunnel, 'layer-railways', 'mat-steel-pole', ['高铁', '栏杆'], bRailFence)
    addBucketMesh('CR400BF复兴号动车组流线车体（2列）', grpRailTunnel, 'layer-railways', 'mat-train-body', ['高铁', '复兴号'], bTrainBody)
    addBucketMesh('CR400BF复兴号中国红腰带', grpRailTunnel, 'layer-railways', 'mat-train-stripe', ['高铁', '复兴号'], bTrainStripe)
    addBucketMesh('CR400BF复兴号观景车窗与司机室风挡', grpRailTunnel, 'layer-railways', 'mat-train-glass', ['高铁', '复兴号'], bTrainGlass)
    addBucketMesh('CR400BF复兴号转向架与风挡', grpRailTunnel, 'layer-railways', 'mat-bearing-rubber', ['高铁', '复兴号'], bTrainBogie)

    // 规划嘉兴至枫南线双洞 Ø8.5m 盾构隧道（含内部地铁轨道板与双股钢轨！）
    const bTunBody = new GeoBucket()
    const bTunRings = new GeoBucket()
    const bTunSlab = new GeoBucket()
    const bTunRail = new GeoBucket()
    const zAxis = new THREE.Vector3(0, 0, 1)
    for (const tn of data.tunnels || []) {
      const curve = new THREE.CatmullRomCurve3(tn.pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])))
      const rad = (tn.diameter || 8.5) * 0.5
      bTunBody.addGeometry(new THREE.TubeGeometry(curve, 48, rad, 20, false))
      // 环缝加强环
      for (let i = 1; i < 36; i++) {
        const u = i / 36
        const pos = curve.getPointAt(u)
        const tan = curve.getTangentAt(u).normalize()
        const q = new THREE.Quaternion().setFromUnitVectors(zAxis, tan)
        bTunRings.addGeometry(new THREE.TorusGeometry(rad + 0.08, 0.14, 6, 18), makeMat4Quat([pos.x, pos.y, pos.z], q))
      }
      // 隧道内部道床板与双股地铁钢轨
      const samplePts = []
      for (let i = 0; i <= 32; i++) {
        const u = i / 32
        const pos = curve.getPointAt(u)
        const tan = curve.getTangentAt(u).normalize()
        const az = Math.atan2(tan.x, -tan.z) + Math.PI / 2
        samplePts.push({ p: [pos.x, pos.y - rad * 0.58, pos.z], az, w: 4.8 })
      }
      sweepRibbonToBucket(bTunSlab, samplePts, [[-2.4, 0, 0], [-2.4, 0.45, 0.2], [2.4, 0.45, 0.8], [2.4, 0, 1]], false, 0.05, true, true)
      for (const gOff of [-0.72, 0.72]) {
        const rPts = samplePts.map((p) => ({
          p: [p.p[0] + Math.cos(p.az) * gOff, p.p[1] + 0.48, p.p[2] + Math.sin(p.az) * gOff],
          az: p.az, w: 0.14,
        }))
        sweepRibbonToBucket(bTunRail, rPts, [[-0.07, 0, 0], [0.07, 0, 0.3], [0.07, 0.16, 0.6], [-0.07, 0.16, 1]], false, 0.1, true, false)
      }
    }
    addBucketMesh('规划嘉兴至枫南线双洞盾构隧道管片（Ø8.5m · -20m）', grpRailTunnel, 'layer-tunnels', 'mat-tunnel-lining', ['地铁', '盾构隧道'], bTunBody)
    addBucketMesh('盾构隧道管片环缝加强环', grpRailTunnel, 'layer-tunnels', 'mat-tunnel-ring', ['地铁', '盾构隧道'], bTunRings)
    addBucketMesh('盾构隧道内部混凝土整体道床', grpRailTunnel, 'layer-tunnels', 'mat-concrete-cap', ['地铁', '盾构隧道'], bTunSlab)
    addBucketMesh('盾构隧道内部市域铁路双股钢轨', grpRailTunnel, 'layer-tunnels', 'mat-rail-steel', ['地铁', '盾构隧道'], bTunRail)
  }

  // --------------------------------------------------------------------------
  // 3F. S3-3 精细地面主干路（花岗岩人行道/盲道/红褐非机动车道/绿化带/6车道标线/斑马线）+ 挡墙
  // --------------------------------------------------------------------------
  {
    const bRoadMain = new GeoBucket()
    const bSidewalk = new GeoBucket()
    const bBikeLane = new GeoBucket()
    const bRoadMarkW = new GeoBucket()
    const bRoadMarkY = new GeoBucket()
    const bRoadAux = new GeoBucket()
    const bRoadCross = new GeoBucket()
    const bRoadSlope = new GeoBucket()
    const bRoadHedge = new GeoBucket()
    const bRoadCurb = new GeoBucket()
    const bRetainWall = new GeoBucket()

    // 动态构建覆盖全线三标段 10 处平交口的净空避让区间（消除二标毓秀路/三环南路/三标百川路绿化带/护坡穿过路口）
    const centerInterExcl = []
    const eastInterExcl = []
    const westInterExcl = []
    for (const cr of data.cross_roads || []) {
      const s = cr.sta_num
      if (!s) continue
      const pad = cr.width * 0.5 + 3.5
      if (cr.kind === '4way') {
        centerInterExcl.push([s - pad, s + pad])
        eastInterExcl.push([s - pad, s + pad])
        westInterExcl.push([s - pad, s + pad])
      } else if (cr.kind === 'T_east') {
        eastInterExcl.push([s - pad, s + pad])
      } else if (cr.kind === 'T_west') {
        westInterExcl.push([s - pad, s + pad])
      }
    }
    const inRanges = (s, ranges) => ranges.some(([a, b]) => s >= a && s <= b)
    const isNearAnyWaterway = (x, z, extraMargin = 3.2) => {
      for (const ww of data.waterways || []) {
        if (ptSegDistXZ(x, z, ww.p0[0], ww.p0[2], ww.p1[0], ww.p1[2]).dist <= ww.width * 0.5 + extraMargin) return true
      }
      return false
    }
    const isRampWallOccupyingSide = (s, side) => {
      // 1#/2#/3#/4# 匝道挡墙段避让，防止挡墙直接压住人行道/盲道/非机动车道
      if (side < 0) return (s >= 590 && s <= 725) || (s >= 2320 && s <= 2440)
      return (s >= 585 && s <= 700) || (s >= 2320 && s <= 2440)
    }

    for (const rd of data.roads || []) {
      if (rd.type === 'main_ground') {
        // 机动车道沥青底面（全宽铺底，两侧由抬高的人行道/非机动车道/绿化带真实叠层覆盖！）
        sweepRibbonToBucket(bRoadMain, rd.pts, [
          [-0.50, 0.03, 0.00], [-0.25, 0.03, 0.25], [0.00, 0.03, 0.50], [0.25, 0.03, 0.75], [0.50, 0.03, 1.00],
        ], true, 0.035, false, false)

        // S3-3 两侧花岗岩人行道 + 盲道 + 红褐非机动车道 + 侧绿化带（按路口与匝道挡墙精确分段断开，绝不穿透路口或埋于挡墙下！）
        for (const side of [-1, 1]) {
          const sideRanges = side < 0 ? eastInterExcl : westInterExcl
          let swSeg = []
          const flushSwBkBl = () => {
            if (swSeg.length >= 2) {
              const swRings = [], bkRings = [], blRings = [], sCum = []
              let cum = 0
              for (let i = 0; i < swSeg.length; i++) {
                const pt = swSeg[i]
                if (i > 0) cum += Math.hypot(pt.p[0] - swSeg[i - 1].p[0], pt.p[2] - swSeg[i - 1].p[2])
                sCum.push(cum)
                const rx = Math.cos(pt.az), rz = Math.sin(pt.az)
                const hw = pt.w * 0.5
                const eOut = side * hw
                const eSwIn = side * (hw - 2.5)
                const eBkIn = side * (hw - 6.0)
                const y0 = pt.p[1] + 0.04
                const ySw = pt.p[1] + 0.18
                const yBk = pt.p[1] + 0.075
                swRings.push([
                  [pt.p[0] + rx * eOut, y0, pt.p[2] + rz * eOut, 0],
                  [pt.p[0] + rx * eOut, ySw, pt.p[2] + rz * eOut, 0.1],
                  [pt.p[0] + rx * eSwIn, ySw, pt.p[2] + rz * eSwIn, 0.9],
                  [pt.p[0] + rx * eSwIn, y0, pt.p[2] + rz * eSwIn, 1.0],
                ])
                bkRings.push([
                  [pt.p[0] + rx * eSwIn, yBk, pt.p[2] + rz * eSwIn, 0],
                  [pt.p[0] + rx * eBkIn, yBk, pt.p[2] + rz * eBkIn, 1],
                ])
                const eBlA = side * (hw - 1.05)
                const eBlB = side * (hw - 1.45)
                blRings.push([
                  [pt.p[0] + rx * eBlA, ySw + 0.015, pt.p[2] + rz * eBlA, 0],
                  [pt.p[0] + rx * eBlB, ySw + 0.015, pt.p[2] + rz * eBlB, 1],
                ])
              }
              addSweptRingsSharp(bSidewalk, swRings, sCum, false, false, 0.06)
              addSweptRingsSharp(bBikeLane, bkRings, sCum, false, false, 0.06)
              addSweptRingsSharp(bRoadMarkY, blRings, sCum, false, false, 0.1)
            }
            swSeg = []
          }
          for (const pt of rd.pts) {
            if (inRanges(pt.s, sideRanges) || isRampWallOccupyingSide(pt.s, side)) flushSwBkBl()
            else swSeg.push(pt)
          }
          flushSwBkBl()

          // 2) 侧绿化带（sg >= 2.0m 且避开所有相交路口与匝道占压区）
          let sgSeg = []
          const flushSideGreen = () => {
            if (sgSeg.length >= 2) {
              const sgRings = [], sgCum = []
              let c2 = 0
              for (let i = 0; i < sgSeg.length; i++) {
                const p = sgSeg[i]
                if (i > 0) c2 += Math.hypot(p.p[0] - sgSeg[i - 1].p[0], p.p[2] - sgSeg[i - 1].p[2])
                sgCum.push(c2)
                const rx = Math.cos(p.az), rz = Math.sin(p.az)
                const hw = p.w * 0.5
                const sgW = p.sg ?? 3.5
                const o1 = side * (hw - 6.0)
                const o2 = side * (hw - 6.0 - sgW)
                sgRings.push([
                  [p.p[0] + rx * o1, p.p[1] + 0.04, p.p[2] + rz * o1, 0],
                  [p.p[0] + rx * o1, p.p[1] + 0.22, p.p[2] + rz * o1, 0.15],
                  [p.p[0] + rx * o2, p.p[1] + 0.22, p.p[2] + rz * o2, 0.85],
                  [p.p[0] + rx * o2, p.p[1] + 0.04, p.p[2] + rz * o2, 1],
                ])
              }
              addSweptRingsSharp(bRoadSlope, sgRings, sgCum, false, false, 0.05)
            }
            sgSeg = []
          }
          for (const pt of rd.pts) {
            const sg = pt.sg !== undefined ? pt.sg : 3.5
            if (sg < 2.0 || inRanges(pt.s, sideRanges) || isRampWallOccupyingSide(pt.s, side)) flushSideGreen()
            else sgSeg.push(pt)
          }
          flushSideGreen()

          // 3) 地面 6 车道白色虚线与路缘实线（避开全部 4way 平交口）
          addRoadStripeAlong(bRoadMarkW, rd.pts, (p) => {
            if (inRanges(p.s, centerInterExcl)) return null
            const medH = (p.med || 6.0) * 0.5
            return side * (medH + 0.35)
          }, 0.09, 0.068, false)
          for (const laneK of [1, 2]) {
            addRoadStripeAlong(bRoadMarkW, rd.pts, (p) => {
              if (inRanges(p.s, centerInterExcl)) return null
              const medH = (p.med || 6.0) * 0.5
              const sg = p.sg !== undefined ? p.sg : 3.5
              const carOut = p.w * 0.5 - 6.0 - (sg >= 2.0 ? sg : 0) - 0.35
              return side * (medH + 0.35 + ((carOut - medH - 0.35) * laneK) / 3)
            }, 0.08, 0.068, true, 6.0, 9.0)
          }
        }

        // 路基草皮护坡（在全部平交口与水系驳岸前干净止步，绝不切入水体挖空区或路口）
        const embPos = [], embIdx = []
        for (let i = 0; i < rd.pts.length; i++) {
          const pt = rd.pts[i]
          const rx = Math.cos(pt.az), rz = Math.sin(pt.az)
          const hw = pt.w * 0.5
          const yTop = pt.p[1] + 0.02
          const yBot = 2.45
          const inAuxZone = pt.s >= 420 && pt.s <= 1050
          const slopeW = inAuxZone ? 0.65 : Math.max(1.5, (yTop - yBot) * 1.4)
          embPos.push(
            pt.p[0] - rx * (hw + slopeW), yBot, pt.p[2] - rz * (hw + slopeW),
            pt.p[0] - rx * hw, yTop, pt.p[2] - rz * hw,
            pt.p[0] + rx * hw, yTop, pt.p[2] + rz * hw,
            pt.p[0] + rx * (hw + slopeW), yBot, pt.p[2] + rz * (hw + slopeW),
          )
        }
        for (let i = 0; i < rd.pts.length - 1; i++) {
          const pA = rd.pts[i], pB = rd.pts[i + 1]
          const sMid = (pA.s + pB.s) * 0.5
          const mx = (pA.p[0] + pB.p[0]) * 0.5
          const mz = (pA.p[2] + pB.p[2]) * 0.5
          if (process.argv.includes('--review-yinzhuang') && (
            (rd.id === 'ROAD-EK-1' && pB.s >= 543.3) ||
            (rd.id === 'ROAD-EK-2' && pA.s <= 584.3) ||
            (rd.id === 'ROAD-WK-1' && pB.s >= 557.2) ||
            (rd.id === 'ROAD-WK-2' && pA.s <= 610.2)
          )) continue
          if (isNearAnyWaterway(mx, mz, 3.8)) continue
          if (!inRanges(sMid, eastInterExcl)) {
            const a = i * 4, b = a + 1, c = (i + 1) * 4 + 1, d = (i + 1) * 4
            embIdx.push(a, b, c, a, c, d)
          }
          if (!inRanges(sMid, westInterExcl)) {
            const a = i * 4 + 2, b = a + 1, c = (i + 1) * 4 + 3, d = (i + 1) * 4 + 2
            embIdx.push(a, b, c, a, c, d)
          }
        }
        if (embIdx.length > 0) {
          const g = new THREE.BufferGeometry()
          g.setAttribute('position', new THREE.Float32BufferAttribute(embPos, 3))
          g.setIndex(embIdx)
          g.computeVertexNormals()
          bRoadSlope.addGeometry(g)
        }

        // 中央绿化隔离带（33#/34# 主塔处自然包覆转体防撞岛，在全部 4way 平交口断开）
        let segPts = []
        const flushHedge = () => {
          if (segPts.length >= 2) {
            const hRings = [], hCum = []
            let c2 = 0
            for (let i = 0; i < segPts.length; i++) {
              const p = segPts[i]
              if (i > 0) c2 += Math.hypot(p.p[0] - segPts[i - 1].p[0], p.p[2] - segPts[i - 1].p[2])
              hCum.push(c2)
              const rx = Math.cos(p.az), rz = Math.sin(p.az)
              const mh = ((p.med || 6.0) * 0.5) - 0.25
              hRings.push([
                [p.p[0] - rx * mh, p.p[1] + 0.04, p.p[2] - rz * mh, 0],
                [p.p[0] - rx * (mh - 0.22), p.p[1] + 0.42, p.p[2] - rz * (mh - 0.22), 0.2],
                [p.p[0] + rx * (mh - 0.22), p.p[1] + 0.42, p.p[2] + rz * (mh - 0.22), 0.8],
                [p.p[0] + rx * mh, p.p[1] + 0.04, p.p[2] + rz * mh, 1],
              ])
            }
            addSweptRingsSharp(bRoadHedge, hRings, hCum, false, false, 0.05)
          }
          segPts = []
        }
        for (const pt of rd.pts) {
          if (inRanges(pt.s, centerInterExcl)) flushHedge()
          else segPts.push(pt)
        }
        flushHedge()
      } else if (rd.type === 'aux_ground') {
        sweepRibbonToBucket(bRoadAux, rd.pts, [[-0.50, 0.03, 0.0], [0.0, 0.03, 0.5], [0.50, 0.03, 1.0]], true, 0.05)
        addRoadStripeAlong(bRoadMarkW, rd.pts, 0, 0.08, 0.062, true, 4.0, 6.0)

        const aPos = [], aIdx = []
        for (let i = 0; i < rd.pts.length; i++) {
          const pt = rd.pts[i]
          const rx = Math.cos(pt.az), rz = Math.sin(pt.az)
          const hw = pt.w * 0.5
          const yTop = pt.p[1] + 0.02
          const yBot = 2.45
          const sw = Math.max(1.2, (yTop - yBot) * 1.5)
          aPos.push(
            pt.p[0] - rx * (hw + sw), yBot, pt.p[2] - rz * (hw + sw),
            pt.p[0] - rx * hw, yTop, pt.p[2] - rz * hw,
            pt.p[0] + rx * hw, yTop, pt.p[2] + rz * hw,
            pt.p[0] + rx * (hw + sw), yBot, pt.p[2] + rz * (hw + sw),
          )
        }
        for (let i = 0; i < rd.pts.length - 1; i++) {
          const pA = rd.pts[i], pB = rd.pts[i + 1]
          const sMid = (pA.s + pB.s) * 0.5
          const mx = (pA.p[0] + pB.p[0]) * 0.5
          const mz = (pA.p[2] + pB.p[2]) * 0.5
          if (isNearAnyWaterway(mx, mz, 3.8)) continue
          const inWkJunction = rd.id === 'ROAD-WK-2' && sMid >= 620 && sMid <= 650
          const inCrossStart = (rd.id === 'ROAD-EK-1' || rd.id === 'ROAD-WK-1') && sMid <= 435
          const inCrossEnd = rd.id === 'ROAD-EK-2' && sMid >= 774
          const inZhanNan = (rd.id === 'ROAD-SUB2-GND-Y' || rd.id === 'ROAD-SUB2-GND-Z') && sMid >= 3845 && sMid <= 3895
          if (inCrossStart || inCrossEnd || inZhanNan) continue
          const inWkEastTaper = (rd.id === 'ROAD-WK-1' && sMid <= 525) || (rd.id === 'ROAD-WK-2' && sMid >= 956)
          for (const j of [0, 2]) {
            if (j === 2 && inWkJunction) continue
            if (j === 0 && inWkEastTaper) continue
            const a = i * 4 + j, b = i * 4 + j + 1, c = (i + 1) * 4 + j + 1, d = (i + 1) * 4 + j
            aIdx.push(a, b, c, a, c, d)
          }
        }
        if (aIdx.length > 0) {
          const ag = new THREE.BufferGeometry()
          ag.setAttribute('position', new THREE.Float32BufferAttribute(aPos, 3))
          ag.setIndex(aIdx)
          ag.computeVertexNormals()
          bRoadSlope.addGeometry(ag)
        }

        const eastCurbPts = rd.id === 'ROAD-WK-1' ? rd.pts.filter((p) => p.s >= 515) : (rd.id === 'ROAD-WK-2' ? rd.pts.filter((p) => p.s <= 964) : rd.pts)
        if (eastCurbPts.length >= 2) sweepRibbonToBucket(bRoadCurb, eastCurbPts, [[-0.50, 0.02, 0], [-0.50, 0.16, 0.5], [-0.47, 0.16, 1.0]], true, 0.05)
        const westSegs = rd.id === 'ROAD-WK-2' ? [rd.pts.filter((p) => p.s <= 624), rd.pts.filter((p) => p.s >= 646)] : [rd.pts]
        for (const seg of westSegs) {
          if (seg.length >= 2) sweepRibbonToBucket(bRoadCurb, seg, [[0.47, 0.16, 0], [0.50, 0.16, 0.5], [0.50, 0.02, 1.0]], true, 0.05)
        }
      } else if (rd.type === 'ramp_retaining') {
        sweepRibbonToBucket(bRoadAux, rd.pts, [[-0.47, 0.02, 0], [0.47, 0.02, 1]], true, 0.05)
        addRoadStripeAlong(bRoadMarkW, rd.pts, 0, 0.08, 0.055, true, 5.0, 7.0)
        const wallPts = rd.pts
        const wRings = [], wCum = []
        let c3 = 0
        for (let i = 0; i < wallPts.length; i++) {
          const pt = wallPts[i]
          if (i > 0) c3 += Math.hypot(pt.p[0] - wallPts[i - 1].p[0], pt.p[2] - wallPts[i - 1].p[2])
          wCum.push(c3)
          const rx = Math.cos(pt.az), rz = Math.sin(pt.az)
          const hw = pt.w * 0.5
          const yTop = pt.p[1] - 0.04
          const yBot = 2.45
          wRings.push([
            [pt.p[0] - rx * hw, yTop, pt.p[2] - rz * hw, 0],
            [pt.p[0] - rx * hw, yBot, pt.p[2] - rz * hw, 0.25],
            [pt.p[0] + rx * hw, yBot, pt.p[2] + rz * hw, 0.75],
            [pt.p[0] + rx * hw, yTop, pt.p[2] + rz * hw, 1],
          ])
        }
        addSweptRingsSharp(bRetainWall, wRings, wCum, true, true, 0.05)

        for (const side of [-1, 1]) {
          const pPts = wallPts.map((p) => {
            const off = side * (p.w * 0.5 - 0.21)
            return { p: [p.p[0] + Math.cos(p.az) * off, p.p[1], p.p[2] + Math.sin(p.az) * off], az: p.az, w: 1.0 }
          })
          sweepRibbonToBucket(bRoadCurb, pPts, [[-0.21, -0.04, 0], [-0.21, 0.95, 0.4], [0.21, 0.95, 0.6], [0.21, -0.04, 1.0]], false, 0.05, true, true)
        }
      }
    }

    // 相交市政道路 + 信号灯平交口斑马线与停止线
    for (const cr of data.cross_roads || []) {
      const dx = cr.p1[0] - cr.p0[0]
      const dz = cr.p1[2] - cr.p0[2]
      const len = Math.hypot(dx, dz)
      const angle = Math.atan2(dx, dz)
      const midX = (cr.p0[0] + cr.p1[0]) * 0.5
      const midZ = (cr.p0[2] + cr.p1[2]) * 0.5
      const geo = new THREE.PlaneGeometry(cr.width, len)
      geo.rotateX(-Math.PI / 2)
      bRoadCross.addGeometry(geo, makeMat4([midX, cr.p0[1] + 0.028, midZ], [0, angle, 0]))

      // 相交道路中央双黄线
      const crMat = makeParentMat(midX, cr.p0[1] + 0.062, midZ, angle)
      for (const sx of [-0.16, 0.16]) {
        bRoadMarkY.addGeometry(new THREE.BoxGeometry(0.12, 0.015, len * 0.96), crMat.clone().multiply(makeMat4([sx, 0, 0])))
      }

      // 路口四向/三向白色斑马线与停止线
      if (cr.center && (cr.kind === '4way' || cr.kind === 'T_east' || cr.kind === 'T_west')) {
        const im = makeParentMat(cr.center[0], cr.center[1] + 0.068, cr.center[2], angle - Math.PI / 2)
        const mainW = (cr.main_w || 46.0) * 0.42
        const crHalf = cr.width * 0.48
        const zebraBar = new THREE.BoxGeometry(0.45, 0.016, 4.2)
        const stopBar = new THREE.BoxGeometry(crHalf * 1.7, 0.016, 0.35)
        // 南北向斑马线
        for (const sz of [-crHalf - 2.6, crHalf + 2.6]) {
          for (let x = -mainW + 2; x <= mainW - 2; x += 1.2) {
            bRoadMarkW.addGeometry(zebraBar, im.clone().multiply(makeMat4([x, 0, sz])))
          }
          bRoadMarkW.addGeometry(new THREE.BoxGeometry(mainW * 1.85, 0.016, 0.35), im.clone().multiply(makeMat4([0, 0, sz + Math.sign(sz) * 3.1])))
        }
        // 东西向斑马线
        const xSides = cr.kind === '4way' ? [-mainW - 2.6, mainW + 2.6] : [cr.kind === 'T_west' ? mainW + 2.6 : -mainW - 2.6]
        for (const sx of xSides) {
          for (let z = -crHalf + 2; z <= crHalf - 2; z += 1.2) {
            bRoadMarkW.addGeometry(zebraBar, im.clone().multiply(makeMat4([sx, 0, z], [0, Math.PI / 2, 0])))
          }
          bRoadMarkW.addGeometry(stopBar, im.clone().multiply(makeMat4([sx + Math.sign(sx) * 3.1, 0, 0], [0, Math.PI / 2, 0])))
        }
      }

      // 相交道路路基绿坡（规划站南路避开 Y/Z 分幅地面通道，绝不覆盖路面）
      const yTop = cr.p0[1] + 0.02
      const yBot = 2.45
      if (yTop > yBot + 0.05 && cr.center && (cr.sta_num || 0) < 3800) {
        const sw = Math.max(1.2, (yTop - yBot) * 1.4)
        const hw = cr.width * 0.5
        const rx = Math.cos(angle), rz = -Math.sin(angle)
        const ux = len > 1e-4 ? dx / len : 1, uz = len > 1e-4 ? dz / len : 0
        const mainHalf = (cr.main_w || 46.0) * 0.5 + 0.5
        const addSeg = (aPt, bPt) => {
          if (Math.hypot(bPt[0] - aPt[0], bPt[2] - aPt[2]) < 1.0) return
          const ePos = [
            aPt[0] - rx * (hw + sw), yBot, aPt[2] - rz * (hw + sw),
            aPt[0] - rx * hw, yTop, aPt[2] - rz * hw,
            aPt[0] + rx * hw, yTop, aPt[2] + rz * hw,
            aPt[0] + rx * (hw + sw), yBot, aPt[2] + rz * (hw + sw),
            bPt[0] - rx * (hw + sw), yBot, bPt[2] - rz * (hw + sw),
            bPt[0] - rx * hw, yTop, bPt[2] - rz * hw,
            bPt[0] + rx * hw, yTop, bPt[2] + rz * hw,
            bPt[0] + rx * (hw + sw), yBot, bPt[2] + rz * (hw + sw),
          ]
          const eg = new THREE.BufferGeometry()
          eg.setAttribute('position', new THREE.Float32BufferAttribute(ePos, 3))
          eg.setIndex([0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6])
          eg.computeVertexNormals()
          bRoadSlope.addGeometry(eg)
        }
        const t0 = (cr.p0[0] - cr.center[0]) * ux + (cr.p0[2] - cr.center[2]) * uz
        const t1 = (cr.p1[0] - cr.center[0]) * ux + (cr.p1[2] - cr.center[2]) * uz
        if (t0 < -mainHalf) addSeg(cr.p0, [cr.center[0] - ux * mainHalf, cr.center[1], cr.center[2] - uz * mainHalf])
        if (t1 > mainHalf) addSeg([cr.center[0] + ux * mainHalf, cr.center[1], cr.center[2] + uz * mainHalf], cr.p1)
      }
    }

    for (const rw of data.retaining_walls || []) {
      const pts = rw.pts
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1]
        const segL = Math.hypot(b.p[0] - a.p[0], b.p[2] - a.p[2])
        const ang = Math.atan2(b.p[0] - a.p[0], b.p[2] - a.p[2])
        const h = (a.h + b.h) * 0.5
        bRetainWall.addGeometry(new THREE.BoxGeometry(0.65, h, segL + 0.1), makeMat4([(a.p[0] + b.p[0]) * 0.5, a.p[1] - h * 0.35, (a.p[2] + b.p[2]) * 0.5], [0, ang, 0]))
      }
    }

    addBucketMesh('地面主干路6车道沥青路面（S3-3 48m→51m→46m）', grpRoads, 'layer-roads', 'mat-asphalt-ground', ['道路', '地面主路'], bRoadMain)
    addBucketMesh('S3-3双侧花岗岩人行道与立缘石', grpRoads, 'layer-roads', 'mat-sidewalk-granite', ['道路', '人行道'], bSidewalk)
    addBucketMesh('S3-3双侧红褐透水非机动车道（3.5m）', grpRoads, 'layer-roads', 'mat-bikelane-red', ['道路', '非机动车道'], bBikeLane)
    addBucketMesh('地面主路与路口白色车道线、斑马线及停止线', grpRoads, 'layer-roads', 'mat-marking-white', ['道路', '标线'], bRoadMarkW)
    addBucketMesh('地面人行道无障碍盲道与相交路双黄线', grpRoads, 'layer-roads', 'mat-marking-yellow', ['道路', '标线'], bRoadMarkY)
    addBucketMesh('东/西地面辅道与匝道引道路面', grpRoads, 'layer-roads', 'mat-asphalt-ramp', ['道路', '辅道'], bRoadAux)
    addBucketMesh('相交市政道路（长水路/万兴路/槜李路/毓秀路/三环南路等）', grpRoads, 'layer-roads', 'mat-asphalt-context', ['道路', '相交道路'], bRoadCross)
    addBucketMesh('侧绿化带与路基草皮护坡', grpRoads, 'layer-roads', 'mat-grass-slope', ['绿化', '护坡'], bRoadSlope)
    addBucketMesh('地面主路中央绿化隔离带灌木绿篱（6m→10m）', grpRoads, 'layer-roads', 'mat-hedge', ['绿化', '中分带'], bRoadHedge)
    addBucketMesh('辅道路缘石与挡墙防撞护栏', grpRoads, 'layer-roads', 'mat-concrete-barrier', ['路缘石', '护栏'], bRoadCurb)
    addBucketMesh('S6-2-12/S3-23 钢筋混凝土挡土墙', grpRoads, 'layer-roads', 'mat-concrete-wall', ['挡墙'], bRetainWall)
  }

  // --------------------------------------------------------------------------
  // 3G. 沿线三大航道水系（含深河床、S9改河驳岸、滨水栏杆与内河驳船）+ 沙盘挖空区
  // --------------------------------------------------------------------------
  const sandtableCutouts = []
  {
    const bWater = new GeoBucket()
    const bRiverbed = new GeoBucket()
    const bRevet = new GeoBucket()
    const bRevetCap = new GeoBucket()
    const bBargeHull = new GeoBucket()
    const bBargeCabin = new GeoBucket()
    const bBargeCargo = new GeoBucket()

    for (const w of data.waterways || []) {
      const dx = w.p1[0] - w.p0[0]
      const dz = w.p1[2] - w.p0[2]
      const len = Math.hypot(dx, dz)
      const angle = Math.atan2(dx, dz)
      const cx = (w.p0[0] + w.p1[0]) * 0.5
      const cz = (w.p0[2] + w.p1[2]) * 0.5

      if (len > 1 && sandtableCutouts.length < 4) {
        sandtableCutouts.push({
          cx: round3(cx),
          cz: round3(cz),
          dx: round4(dx / len),
          dz: round4(dz / len),
          halfLen: round3(len * 0.5),
          halfWid: round3(w.width * 0.5),
        })
      }

      const wGeo = new THREE.PlaneGeometry(w.width, len, 1, 16)
      wGeo.rotateX(-Math.PI / 2)
      bWater.addGeometry(wGeo, makeMat4([cx, 2.18, cz], [0, angle, 0]))
      bRiverbed.addGeometry(wGeo, makeMat4([cx, -1.65, cz], [0, angle, 0]))

      // 阶梯式混凝土重力驳岸 + 顶面压顶 + 外侧生态绿坡护岸（消除水渠直接嵌入生硬灰色地面）
      const bankGeo = new THREE.BoxGeometry(1.6, 4.4, len)
      const capGeo = new THREE.BoxGeometry(1.9, 0.30, len)
      const bermGeo = new THREE.BoxGeometry(3.2, 1.35, len)
      const ux = dx / Math.max(1e-5, len), uz = dz / Math.max(1e-5, len)
      for (const side of [-1, 1]) {
        const off = side * (w.width * 0.5 + 0.80)
        bRevet.addGeometry(bankGeo, makeMat4([cx + Math.cos(angle) * off, 1.35, cz - Math.sin(angle) * off], [0, angle, 0]))
        bRevetCap.addGeometry(capGeo, makeMat4([cx + Math.cos(angle) * off, 3.62, cz - Math.sin(angle) * off], [0, angle, 0]))
        const bOff = side * (w.width * 0.5 + 3.0)
        bRiverbed.addGeometry(bermGeo, makeMat4([cx + Math.cos(angle) * bOff, 2.05, cz - Math.sin(angle) * bOff], [0, angle, 0]))
      }
      // 河道首尾端头挡水驳岸封堵墙
      for (const endPt of [w.p0, w.p1]) {
        bRevet.addGeometry(new THREE.BoxGeometry(w.width + 3.2, 4.4, 1.6), makeMat4([endPt[0], 1.35, endPt[2]], [0, angle, 0]))
        bRevetCap.addGeometry(new THREE.BoxGeometry(w.width + 3.5, 0.30, 1.9), makeMat4([endPt[0] + ux * 0.1, 3.62, endPt[2] + uz * 0.1], [0, angle, 0]))
      }

      if (w.revetment && w.revetment_north) {
        for (const poly of [w.revetment_north, w.revetment_south]) {
          for (let k = 0; k < poly.length - 1; k++) {
            const a = poly[k], b = poly[k + 1]
            const rLen = Math.hypot(b[0] - a[0], b[2] - a[2])
            const rAng = Math.atan2(b[0] - a[0], b[2] - a[2])
            const mx = (a[0] + b[0]) * 0.5, mz = (a[2] + b[2]) * 0.5
            bRevet.addGeometry(new THREE.BoxGeometry(1.5, 4.2, rLen + 0.3), makeMat4([mx, 1.65, mz], [0, rAng, 0]))
            bRevetCap.addGeometry(new THREE.BoxGeometry(0.95, 0.34, rLen + 0.35), makeMat4([mx, 3.85, mz], [0, rAng, 0]))
          }
        }
      }
    }

    const bargeCount = addCanalBarges(bBargeHull, bBargeCabin, bBargeCargo, data.waterways)
    addBucketMesh('沿线航道水体（尹庄浜 · 双桥港Ⅶ级航道 · 南郊河60m航道）', grpWaterways, 'layer-waterways', 'mat-water', ['水体', '航道'], bWater)
    addBucketMesh('航道水下清淤河床（∇-1.65m）', grpWaterways, 'layer-waterways', 'mat-riverbed', ['航道', '河床'], bRiverbed)
    addBucketMesh('河道护岸与S9-3/S9-4双桥港改河驳岸墙身', grpWaterways, 'layer-waterways', 'mat-concrete-wall', ['驳岸', '护岸'], bRevet)
    addBucketMesh('河道护岸与S9改河驳岸C25混凝土压顶', grpWaterways, 'layer-waterways', 'mat-concrete-barrier', ['驳岸', '压顶'], bRevetCap)
    addBucketMesh(`双桥港与南郊河Ⅶ级航道内河货运驳船（${bargeCount}艘）`, grpWaterways, 'layer-waterways', 'mat-barge-hull', ['航道', '驳船'], bBargeHull)
    addBucketMesh('内河驳船白色驾驶舱', grpWaterways, 'layer-waterways', 'mat-train-body', ['航道', '驳船'], bBargeCabin)
    addBucketMesh('内河驳船货舱砂石料', grpWaterways, 'layer-waterways', 'mat-riverbed', ['航道', '驳船'], bBargeCargo)
  }

  // --------------------------------------------------------------------------
  // 3H. 桥面附属与交安照明（声屏障、防抛网、伸缩缝、华伦桁架门架、公交站、鹅颈路灯）
  // --------------------------------------------------------------------------
  {
    const bSbPanel = new GeoBucket()
    const bSbGlass = new GeoBucket()
    const bSbPost = new GeoBucket()
    const postGeo = new THREE.BoxGeometry(0.18, 2.60, 0.16)
    const armGeo = new THREE.BoxGeometry(0.14, 1.06, 0.14)

    for (const sb of data.sound_barriers || []) {
      const pts = sb.pts
      if (!pts || pts.length < 2) continue
      const bendDir = -(sb.side || 1)
      const makeStrip = (bkt, prof) => {
        const rings = [], cum = []
        let c = 0
        for (let i = 0; i < pts.length; i++) {
          const item = pts[i]
          const p = item.p || item
          const az = item.az !== undefined ? item.az : 0
          const rx = Math.cos(az), rz = Math.sin(az)
          if (i > 0) {
            const prev = pts[i - 1].p || pts[i - 1]
            c += Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2])
          }
          cum.push(c)
          rings.push(prof.map(([inw, dy, vt]) => [p[0] + rx * inw, p[1] + dy, p[2] + rz * inw, vt]))
        }
        addSweptRingsSharp(bkt, rings, cum, false, false, 0.25)
      }
      makeStrip(bSbPanel, [[0, 0, 0], [0, 1.00, 1]])
      makeStrip(bSbGlass, [[0, 1.00, 0], [0, 2.55, 1]])
      makeStrip(bSbPanel, [[0, 2.55, 0], [0.18 * bendDir, 3.12, 0.5], [0.52 * bendDir, 3.50, 1]])

      for (let i = 0; i < pts.length; i++) {
        const item = pts[i]
        const p = item.p || item
        const az = item.az !== undefined ? item.az : 0
        const rx = Math.cos(az), rz = Math.sin(az)
        bSbPost.addGeometry(postGeo, makeMat4([p[0], p[1] + 1.30, p[2]], [0, -az, 0]))
        bSbPost.addGeometry(armGeo, makeMat4([p[0] + rx * (0.26 * bendDir), p[1] + 3.02, p[2] + rz * (0.26 * bendDir)], [0, -az, -0.46 * bendDir]))
      }
    }
    addBucketMesh('折弧形声屏障穿孔吸声金属板（H=3.5m）', grpAncillary, 'layer-ancillary', 'mat-sound-panel', ['声屏障', '附属'], bSbPanel)
    addBucketMesh('折弧形声屏障透明亚克力隔声屏', grpAncillary, 'layer-ancillary', 'mat-sound-glass', ['声屏障', '玻璃'], bSbGlass)
    addBucketMesh('折弧形声屏障HW150钢立柱与折臂', grpAncillary, 'layer-ancillary', 'mat-steel-pole', ['声屏障', '钢构'], bSbPost)

    // SF-28 桥梁防抛安全网（含立柱）
    const bNet = new GeoBucket()
    const bNetPost = new GeoBucket()
    const netPostGeo = new THREE.BoxGeometry(0.08, 1.65, 0.08)
    for (const net of data.anti_throw_nets || []) {
      const pts = net.pts
      if (!pts || pts.length < 2) continue
      const rings = [], cum = []
      let c = 0
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i].p
        if (i > 0) c += Math.hypot(p[0] - pts[i - 1].p[0], p[1] - pts[i - 1].p[1], p[2] - pts[i - 1].p[2])
        cum.push(c)
        rings.push([[p[0], p[1], p[2], 0], [p[0], p[1] + net.height, p[2], 1]])
        if (i % 2 === 0) bNetPost.addGeometry(netPostGeo, makeMat4([p[0], p[1] + net.height * 0.5, p[2]]))
      }
      addSweptRingsSharp(bNet, rings, cum, false, false, 0.5)
    }
    addBucketMesh('桥梁防抛安全网（SF-28 · 跨路跨河跨高铁）', grpAncillary, 'layer-ancillary', 'mat-antithrow-net', ['防抛网', '附属'], bNet)
    addBucketMesh('SF-28防抛网镀锌方管立柱', grpAncillary, 'layer-ancillary', 'mat-steel-pole', ['防抛网', '钢构'], bNetPost)

    // 模数式桥梁伸缩缝（轻微抬高于铺装与标线平顺衔接，消除 Z-fighting）
    const bEj = new GeoBucket()
    for (const ej of data.expansion_joints || []) {
      const wTot = ej.lw + ej.rw
      const latShift = (ej.rw - ej.lw) * 0.5
      const rx = Math.cos(ej.az), rz = Math.sin(ej.az)
      if (process.argv.includes('--refine-full-line')) {
        let closest = null
        for (const bridge of data.bridges) for (const span of bridge.spans) for (let i=1;i<span.pts.length;i++) {
          const a=span.pts[i-1], b=span.pts[i], dx=b.p[0]-a.p[0], dz=b.p[2]-a.p[2], len2=dx*dx+dz*dz
          if (len2 < 1e-8) continue
          const t=Math.max(0,Math.min(1,((ej.p[0]-a.p[0])*dx+(ej.p[2]-a.p[2])*dz)/len2))
          const y=a.p[1]+t*(b.p[1]-a.p[1])
          const dist=Math.hypot(ej.p[0]-a.p[0]-t*dx,ej.p[2]-a.p[2]-t*dz)
          if (dist>0.15 || Math.abs(y+0.04-ej.p[1])>0.3) continue
          if (!closest || dist < closest.dist) closest={dist,y,dx,dz,dy:b.p[1]-a.p[1],len2}
        }
        if (!closest) throw new Error(`Expansion joint has no matching bridge: ${ej.name}`)
        const width=Math.max(1,wTot-0.1), depth=ej.type==='80型'?0.22:0.34
        const slope=closest.dy*(-rz*closest.dx+rx*closest.dz)/closest.len2
        const corner=(x,z,h)=>[ej.p[0]+rx*x-rz*z,closest.y+0.046+slope*z+h,ej.p[2]+rz*x+rx*z]
        const x0=latShift-width/2,x1=latShift+width/2,z0=-depth/2,z1=depth/2
        const top=[corner(x0,z0,0),corner(x0,z1,0),corner(x1,z1,0),corner(x1,z0,0)]
        const bottom=[corner(x0,z0,-0.024),corner(x0,z1,-0.024),corner(x1,z1,-0.024),corner(x1,z0,-0.024)]
        bEj.addQuad(...top);bEj.addQuad(...bottom.toReversed())
        for(let i=0;i<4;i++){const j=(i+1)%4;bEj.addQuad(top[i],bottom[i],bottom[j],top[j])}
        continue
      }
      bEj.addGeometry(
        new THREE.BoxGeometry(Math.max(1.0, wTot - 0.1), 0.024, ej.type === '80型' ? 0.22 : 0.34),
        makeMat4([ej.p[0] + rx * latShift, ej.p[1] + 0.068, ej.p[2] + rz * latShift], [0, -ej.az, 0]),
      )
    }
    addBucketMesh(`模数式桥梁伸缩缝（${(data.expansion_joints || []).length}道）`, grpAncillary, 'layer-ancillary', 'mat-expansion-joint', ['伸缩缝', '桥面系'], bEj)

    // 智慧公交停靠站（S3-36 / S3-37）
    const bBusPlat = new GeoBucket()
    const bBusFrame = new GeoBucket()
    const bBusScreen = new GeoBucket()
    const bBusWood = new GeoBucket()
    const bBusLamp = new GeoBucket()
    for (const bs of data.bus_stops || []) {
      const bm = makeParentMat(bs.p[0], bs.p[1], bs.p[2], -bs.az + (bs.side > 0 ? Math.PI : 0))
      bBusPlat.addGeometry(new THREE.BoxGeometry(3.0, 0.22, 26.0), bm.clone().multiply(makeMat4([0, 0.11, 0])))
      bBusFrame.addGeometry(new THREE.BoxGeometry(2.35, 0.24, 11.2), bm.clone().multiply(makeMat4([0.1, 3.08, 0])))
      for (const lz of [-3.4, 0, 3.4]) bBusLamp.addGeometry(new THREE.BoxGeometry(1.1, 0.05, 1.3), bm.clone().multiply(makeMat4([0.15, 2.94, lz])))
      for (const tz of [-4.2, 4.2]) {
        bBusFrame.addGeometry(new THREE.BoxGeometry(0.28, 2.86, 1.45), bm.clone().multiply(makeMat4([-0.65, 1.62, tz])))
        bBusScreen.addGeometry(new THREE.BoxGeometry(0.32, 1.95, 1.15), bm.clone().multiply(makeMat4([-0.65, 1.55, tz])))
      }
      bBusFrame.addGeometry(new THREE.BoxGeometry(0.24, 2.86, 4.2), bm.clone().multiply(makeMat4([-0.65, 1.62, 0])))
      bBusScreen.addGeometry(new THREE.BoxGeometry(0.28, 1.48, 3.65), bm.clone().multiply(makeMat4([-0.65, 1.65, 0])))
      bBusWood.addGeometry(new THREE.BoxGeometry(0.48, 0.08, 3.8), bm.clone().multiply(makeMat4([-0.18, 0.62, 0])))
      for (const bz of [-1.5, -0.5, 0.5, 1.5]) bBusFrame.addGeometry(new THREE.BoxGeometry(0.36, 0.42, 0.08), bm.clone().multiply(makeMat4([-0.18, 0.40, bz])))
    }
    addBucketMesh(`智慧公交站花岗岩站台（${(data.bus_stops || []).length}座）`, grpAncillary, 'layer-ancillary', 'mat-sidewalk-granite', ['公交站'], bBusPlat)
    addBucketMesh('智慧公交候车亭悬挑金属框架', grpAncillary, 'layer-ancillary', 'mat-bus-frame', ['公交站'], bBusFrame)
    addBucketMesh('智慧公交候车亭LED广告屏与55寸LCD', grpAncillary, 'layer-ancillary', 'mat-bus-screen', ['公交站'], bBusScreen)
    addBucketMesh('智慧公交候车亭菠萝格木座椅', grpAncillary, 'layer-ancillary', 'mat-bus-wood', ['公交站'], bBusWood)

    // 华伦空间桁架高架交安指路门架（含斜腹杆 + 白边绿底标志牌）
    const bGantrySteel = new GeoBucket()
    const bGantrySign = new GeoBucket()
    const bGantryBorder = new GeoBucket()
    for (const gt of data.gantries || []) {
      const wTot = gt.lw + gt.rw
      const latShift = (gt.rw - gt.lw) * 0.5
      const rx = Math.cos(gt.az), rz = Math.sin(gt.az)
      const gm = makeParentMat(gt.p[0] + rx * latShift, gt.p[1], gt.p[2] + rz * latShift, -gt.az)
      const clearH = 6.4
      for (const sx of [-wTot * 0.5, wTot * 0.5]) {
        bGantrySteel.addGeometry(new THREE.CylinderGeometry(0.24, 0.30, clearH + 1.5, 10), gm.clone().multiply(makeMat4([sx, (clearH + 1.5) * 0.5, 0])))
        bGantrySteel.addGeometry(new THREE.BoxGeometry(0.85, 0.22, 0.85), gm.clone().multiply(makeMat4([sx, 0.11, 0])))
      }
      for (const cy of [clearH, clearH + 1.05]) {
        bGantrySteel.addGeometry(new THREE.CylinderGeometry(0.14, 0.14, wTot + 0.5, 8), gm.clone().multiply(makeMat4([0, cy, 0], [0, 0, Math.PI / 2])))
      }
      // 华伦桁架斜腹杆
      const nBays = Math.max(8, Math.round(wTot / 1.8))
      const bayW = wTot / nBays
      const diagLen = Math.hypot(bayW, 1.05)
      const diagAng = Math.atan2(1.05, bayW)
      for (let b = 0; b < nBays; b++) {
        const cx = -wTot * 0.5 + (b + 0.5) * bayW
        const sgn = b % 2 === 0 ? 1 : -1
        bGantrySteel.addGeometry(
          new THREE.CylinderGeometry(0.055, 0.055, diagLen, 6),
          gm.clone().multiply(makeMat4([cx, clearH + 0.525, 0], [0, 0, Math.PI / 2 - sgn * diagAng])),
        )
      }
      const signW = Math.min(13.5, wTot * 0.46)
      bGantryBorder.addGeometry(new THREE.BoxGeometry(signW + 0.24, 2.55, 0.12), gm.clone().multiply(makeMat4([0, clearH + 0.50, 0.20])))
      bGantrySign.addGeometry(new THREE.BoxGeometry(signW, 2.32, 0.16), gm.clone().multiply(makeMat4([0, clearH + 0.50, 0.22])))
    }
    addBucketMesh(`高架华伦桁架交安指路门架（${(data.gantries || []).length}座）`, grpAncillary, 'layer-ancillary', 'mat-steel-pole', ['门架', '交安'], bGantrySteel)
    addBucketMesh('指路门架白色反光外框', grpAncillary, 'layer-ancillary', 'mat-marking-white', ['门架', '交安'], bGantryBorder)
    addBucketMesh('指路门架绿底高速标志牌面', grpAncillary, 'layer-ancillary', 'mat-sign-green', ['门架', '交安'], bGantrySign)

    // 鹅颈式镀锌 LED 路灯（八角法兰底座 + 锥形杆 + 弧形挑臂 + 眼镜蛇头灯壳 + 暖白发光面）
    const bLampPole = new GeoBucket()
    const bLampGlow = bBusLamp
    const poleGeo = new THREE.CylinderGeometry(0.07, 0.14, 1.0, 8)
    const baseGeo = new THREE.CylinderGeometry(0.22, 0.28, 0.48, 8)
    const flangeGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.08, 8)
    const armGeoL = new THREE.BoxGeometry(2.5, 0.08, 0.08)
    const hoodGeo = new THREE.BoxGeometry(0.82, 0.12, 0.34)
    const lampGeo = new THREE.BoxGeometry(0.68, 0.05, 0.26)

    for (const lt of data.streetlights || []) {
      const [x, y, z] = lt.p
      const h = lt.h
      bLampPole.addGeometry(flangeGeo, makeMat4([x, y + 0.04, z], [0, -lt.az, 0]))
      bLampPole.addGeometry(baseGeo, makeMat4([x, y + 0.24, z], [0, -lt.az, 0]))
      bLampPole.addGeometry(poleGeo, makeMat4([x, y + h * 0.5, z], [0, -lt.az, 0], [1, h, 1]))
      const armW = lt.type === 'double' ? 1.58 : 0.84
      bLampPole.addGeometry(armGeoL, makeMat4([x, y + h, z], [0, -lt.az, lt.type === 'double' ? 0 : 0.16], [armW, 1, 1]))
      const rx = Math.cos(lt.az), rz = Math.sin(lt.az)
      if (lt.type === 'double') {
        for (const s of [-1.85, 1.85]) {
          bLampPole.addGeometry(hoodGeo, makeMat4([x + rx * s, y + h + 0.02, z + rz * s], [0, -lt.az, 0]))
          bLampGlow.addGeometry(lampGeo, makeMat4([x + rx * s, y + h - 0.05, z + rz * s], [0, -lt.az, 0]))
        }
      } else {
        bLampPole.addGeometry(hoodGeo, makeMat4([x + rx * 0.95, y + h + 0.14, z + rz * 0.95], [0, -lt.az, 0]))
        bLampGlow.addGeometry(lampGeo, makeMat4([x + rx * 0.95, y + h + 0.07, z + rz * 0.95], [0, -lt.az, 0]))
      }
    }
    addBucketMesh(`高架与地面镀锌LED路灯杆（${(data.streetlights || []).length}盏）`, grpAncillary, 'layer-ancillary', 'mat-steel-pole', ['照明', '路灯'], bLampPole)
    addBucketMesh('高架路灯与候车亭LED发光灯具', grpAncillary, 'layer-ancillary', 'mat-lamp-glow', ['照明', '路灯'], bLampGlow)
  }

  // --------------------------------------------------------------------------
  // 3I. 立体交通车流（赋予 4.06km 工程直观人因尺度）
  // --------------------------------------------------------------------------
  {
    const tBuckets = {
      bCarWhite: new GeoBucket(),
      bCarDark: new GeoBucket(),
      bCarBlue: new GeoBucket(),
      bCarRed: new GeoBucket(),
      bGlass: new GeoBucket(),
      bWheel: new GeoBucket(),
      bHead: new GeoBucket(),
      bTail: new GeoBucket(),
    }
    const vCount = addTrafficVehicles(tBuckets, data)
    addBucketMesh(`高架与地面车流白色车身（共${vCount}辆）`, grpTraffic, 'layer-traffic', 'mat-car-white', ['车流'], tBuckets.bCarWhite)
    addBucketMesh('高架与地面车流曜石灰车身', grpTraffic, 'layer-traffic', 'mat-car-dark', ['车流'], tBuckets.bCarDark)
    addBucketMesh('新能源公交与海蓝车身', grpTraffic, 'layer-traffic', 'mat-car-blue', ['车流'], tBuckets.bCarBlue)
    addBucketMesh('高架车流酒红车身', grpTraffic, 'layer-traffic', 'mat-car-red', ['车流'], tBuckets.bCarRed)
    addBucketMesh('车流深色车窗玻璃', grpTraffic, 'layer-traffic', 'mat-train-glass', ['车流'], tBuckets.bGlass)
    addBucketMesh('车流轮胎与底盘', grpTraffic, 'layer-traffic', 'mat-bearing-rubber', ['车流'], tBuckets.bWheel)
    addBucketMesh('车辆LED前大灯', grpTraffic, 'layer-traffic', 'mat-lamp-glow', ['车流'], tBuckets.bHead)
    addBucketMesh('车辆LED红色尾灯带', grpTraffic, 'layer-traffic', 'mat-car-tail', ['车流'], tBuckets.bTail)
  }

  // --------------------------------------------------------------------------
  // 3J. 地下雨水排水管网与工程地质勘察
  // --------------------------------------------------------------------------
  {
    const bMh = new GeoBucket()
    const bPipe = new GeoBucket()
    const mhGeo = new THREE.CylinderGeometry(0.65, 0.65, 2.2, 8)
    for (const n of data.drainage?.nodes || []) bMh.addGeometry(mhGeo, makeMat4([n.p[0], n.invert_z + 1.0, n.p[2]]))

    const pipeGeo = new THREE.CylinderGeometry(1, 1, 1, 8)
    const up = new THREE.Vector3(0, 1, 0)
    const v0 = new THREE.Vector3(), v1 = new THREE.Vector3(), dir = new THREE.Vector3()
    for (const pp of data.drainage?.pipes || []) {
      v0.set(pp.p0[0], pp.p0[1], pp.p0[2])
      v1.set(pp.p1[0], pp.p1[1], pp.p1[2])
      dir.subVectors(v1, v0)
      const len = dir.length()
      if (len < 0.05) continue
      const mid = v0.clone().addScaledVector(dir, 0.5)
      const q = new THREE.Quaternion().setFromUnitVectors(up, dir.normalize())
      bPipe.addGeometry(pipeGeo, makeMat4Quat([mid.x, mid.y, mid.z], q, [pp.dn * 0.65, len, pp.dn * 0.65]))
    }
    addBucketMesh(`地下雨水检查井（${(data.drainage?.nodes || []).length}座）`, grpUndergroundUtil, 'layer-drainage', 'mat-drain-manhole', ['排水', '检查井'], bMh)
    addBucketMesh(`地下雨水排水管道（${(data.drainage?.pipes || []).length}段 · DN400~DN1350）`, grpUndergroundUtil, 'layer-drainage', 'mat-drain-pipe', ['排水', '管网'], bPipe)

    const strata = data.geology?.strata || []
    const bhBuckets = strata.map(() => new GeoBucket())
    for (const bh of data.geology?.boreholes || []) {
      const [x, yTop, z] = bh.p
      const curTop = Math.min(yTop, 2.2)
      const botLimit = yTop - bh.depth
      for (let si = 0; si < strata.length; si++) {
        const st = strata[si]
        const segTop = Math.min(curTop, st.top)
        const segBot = Math.max(botLimit, st.bot)
        if (segTop > segBot + 0.2) {
          const h = segTop - segBot
          bhBuckets[si].addGeometry(new THREE.CylinderGeometry(0.95, 0.95, h, 8), makeMat4([x, segBot + h * 0.5, z]))
        }
      }
    }
    for (let si = 0; si < strata.length; si++) {
      const st = strata[si]
      addBucketMesh(`地质钻孔柱段 · ${st.code} ${st.name}`, grpUndergroundUtil, 'layer-boreholes', strataMatIds[si].solid, ['地质', '钻孔'], bhBuckets[si])
      const h = st.top - st.bot
      const slabBkt = new GeoBucket()
      slabBkt.addGeometry(new THREE.BoxGeometry(280, h, 4350), makeMat4([-20 + SHIFT_X, st.bot + h * 0.5, 980 + SHIFT_Z]))
      addBucketMesh(`工程地质剖面层 · ${st.code} ${st.name}（${st.top}m~${st.bot}m）`, grpUndergroundUtil, 'layer-strata', strataMatIds[si].slab, ['地质', '地层'], slabBkt)
    }
  }

  // --------------------------------------------------------------------------
  // 3K. 红线外远期规划 + 3D 幕墙窗带建筑群落 + 多枝干层次行道乔木
  // --------------------------------------------------------------------------
  {
    const bPlan = new GeoBucket()
    for (const pc of data.planned_context || []) {
      const pts = pc.pts
      if (!pts || pts.length < 2) continue
      const d = pc.depth || 1.55
      sweepRibbonToBucket(bPlan, pts, [
        [-0.50, 0.02, 0], [-0.50, -0.35, 0.1], [-0.40, -d, 0.3],
        [0.40, -d, 0.7], [0.50, -0.35, 0.9], [0.50, 0.02, 1],
      ], true, 0.04, true, true)
      for (let i = 4; i < pts.length - 2; i += 6) {
        const pt = pts[i]
        const h = Math.max(1.5, pt.p[1] - d - 2.6)
        if (h < 2.2) continue
        bPlan.addGeometry(new THREE.CylinderGeometry(0.95, 1.05, h, 8), makeMat4([pt.p[0], 2.6 + h * 0.5, pt.p[2]]))
      }
    }
    addBucketMesh('红线外远期规划匝道半透明示意（E/F/G/H与S302）', grpContext, 'layer-planned', 'mat-planned-ghost', ['规划', '远期'], bPlan)

    const isClearSite = (cx, cz, rad) => {
      const origX = cx - SHIFT_X
      const origZ = cz - SHIFT_Z
      if (origZ > -980 && origZ < -260 && Math.abs(origX - 40) < 250) return false
      if (Math.abs(origX + 20) < 78) return false
      for (const cr of data.cross_roads || []) {
        const x0 = cr.p0[0], z0 = cr.p0[2], x1 = cr.p1[0], z1 = cr.p1[2]
        const vx = x1 - x0, vz = z1 - z0, L2 = vx * vx + vz * vz
        const t = Math.max(0, Math.min(1, ((cx - x0) * vx + (cz - z0) * vz) / Math.max(1e-4, L2)))
        if (Math.hypot(cx - (x0 + t * vx), cz - (z0 + t * vz)) < cr.width * 0.5 + rad + 16) return false
      }
      for (const ww of data.waterways || []) {
        const x0 = ww.p0[0], z0 = ww.p0[2], x1 = ww.p1[0], z1 = ww.p1[2]
        const vx = x1 - x0, vz = z1 - z0, L2 = vx * vx + vz * vz
        const t = Math.max(0, Math.min(1, ((cx - x0) * vx + (cz - z0) * vz) / Math.max(1e-4, L2)))
        if (Math.hypot(cx - (x0 + t * vx), cz - (z0 + t * vz)) < ww.width * 0.5 + rad + 18) return false
      }
      for (const br of data.bridges || []) {
        for (const sp of br.spans) {
          const mid = sp.pts[Math.floor(sp.pts.length / 2)]
          if (Math.hypot(cx - mid.p[0], cz - mid.p[2]) < mid.w * 0.5 + rad + 26) return false
        }
      }
      return true
    }

    const bBldgRes = new GeoBucket()
    const bBldgOff = new GeoBucket()
    const bBldgInd = new GeoBucket()
    const bBldgSite = new GeoBucket()
    const bBldgGlass = new GeoBucket()
    const bBldgTrim = new GeoBucket()
    const bBldgRoof = new GeoBucket()
    const baseElev = 2.48

    const addDetailedBuilding = (bm, bw, bh, bd, style, bodyBkt) => {
      // 主楼体 + 底层防潮石材勒脚
      bodyBkt.addGeometry(new THREE.BoxGeometry(bw, bh, bd), bm.clone().multiply(makeMat4([0, bh * 0.5, 0])))
      bBldgTrim.addGeometry(new THREE.BoxGeometry(bw + 0.36, 1.4, bd + 0.36), bm.clone().multiply(makeMat4([0, 0.7, 0])))

      if (style === 'industrial') {
        // 双坡轻钢屋面 + 顶部采光气楼 + 水平蓝灰高侧采光窗带
        const pitchShape = new THREE.Shape()
        pitchShape.moveTo(-bw * 0.52, 0)
        pitchShape.lineTo(0, 2.3)
        pitchShape.lineTo(bw * 0.52, 0)
        pitchShape.closePath()
        const roofGeo = new THREE.ExtrudeGeometry(pitchShape, { depth: bd * 1.02, bevelEnabled: false })
        roofGeo.translate(0, bh, -bd * 0.51)
        bBldgRoof.addGeometry(roofGeo, bm)
        bBldgGlass.addGeometry(new THREE.BoxGeometry(bw + 0.14, 1.8, bd + 0.14), bm.clone().multiply(makeMat4([0, bh * 0.65, 0])))
        bBldgTrim.addGeometry(new THREE.BoxGeometry(bw * 0.24, 1.2, bd * 0.72), bm.clone().multiply(makeMat4([0, bh + 2.3, 0])))
      } else {
        // 3D 分层玻璃窗带（消除白盒子呆板感！）
        const flH = style === 'office' ? 3.8 : 3.4
        const nFloors = Math.max(2, Math.floor((bh - 2.2) / flH))
        const winH = style === 'office' ? 2.15 : 1.55
        for (let fl = 0; fl < nFloors; fl++) {
          const wy = 2.6 + fl * flH
          if (wy + winH * 0.5 > bh - 0.8) break
          bBldgGlass.addGeometry(new THREE.BoxGeometry(bw + 0.16, winH, bd + 0.16), bm.clone().multiply(makeMat4([0, wy, 0])))
        }
        // 竖向建筑窗梃线条（办公/高层塔楼）
        if (bh > 20) {
          const nMul = Math.min(6, Math.max(2, Math.round(bw / 6.5)))
          for (let m = 1; m < nMul; m++) {
            const mx = -bw * 0.5 + (bw * m) / nMul
            bBldgTrim.addGeometry(new THREE.BoxGeometry(0.35, bh - 1.5, bd + 0.26), bm.clone().multiply(makeMat4([mx, bh * 0.5 + 0.4, 0])))
          }
        }
        // 女儿墙檐口 + 屋顶机房 + 高层裙房
        bBldgTrim.addGeometry(new THREE.BoxGeometry(bw + 0.75, 1.05, bd + 0.75), bm.clone().multiply(makeMat4([0, bh + 0.52, 0])))
        bBldgTrim.addGeometry(new THREE.BoxGeometry(bw * 0.34, 3.0, bd * 0.38), bm.clone().multiply(makeMat4([bw * 0.1, bh + 1.5, 0])))
        if (bh > 28) {
          bodyBkt.addGeometry(new THREE.BoxGeometry(bw + 2.4, 4.4, bd + 2.4), bm.clone().multiply(makeMat4([0, 2.2, 0])))
          bBldgGlass.addGeometry(new THREE.BoxGeometry(bw + 2.54, 2.4, bd + 2.54), bm.clone().multiply(makeMat4([0, 2.2, 0])))
        }
      }
    }

    let seed = 2026
    const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646 }

    for (let zOrig = -1020; zOrig <= 1160; zOrig += 92) {
      for (const side of [-1, 1]) {
        const startX = (zOrig > -980 && zOrig < -280) ? 275 : 92
        for (let col = 0; col < 3; col++) {
          const cx = side * (startX + col * 92 + (rand() - 0.5) * 20) + SHIFT_X
          const cz = zOrig + (rand() - 0.5) * 26 + SHIFT_Z
          const rType = rand()
          let style = 'residential', bw = 26, bd = 16, bh = 38
          if (rType < 0.38) { style = 'residential'; bw = 24 + rand() * 14; bd = 14 + rand() * 6; bh = 32 + rand() * 24 }
          else if (rType < 0.66) { style = 'office'; bw = 26 + rand() * 14; bd = 22 + rand() * 10; bh = 28 + rand() * 26 }
          else if (rType < 0.84) { style = 'commercial'; bw = 28 + rand() * 16; bd = 18 + rand() * 8; bh = 14 + rand() * 8 }
          else { style = 'industrial'; bw = 38 + rand() * 18; bd = 24 + rand() * 10; bh = 11 + rand() * 5 }
          if (!isClearSite(cx, cz, Math.max(bw, bd) * 0.55)) continue
          const ry = (rand() > 0.5 ? 0 : Math.PI / 2) + (rand() - 0.5) * 0.06
          const bm = makeParentMat(cx, baseElev, cz, ry)
          const bkt = style === 'office' ? bBldgOff : (style === 'industrial' ? bBldgInd : bBldgRes)
          addDetailedBuilding(bm, bw, bh, bd, style, bkt)
        }
      }
    }

    for (const cb of data.context_buildings || []) {
      const [bw, bh, bd] = cb.size
      if (!isClearSite(cb.p[0], cb.p[2], Math.max(bw, bd) * 0.52)) continue
      const bm = makeParentMat(cb.p[0], baseElev, cb.p[2], -cb.az)
      addDetailedBuilding(bm, bw, bh, bd, bh <= 14 ? 'commercial' : 'office', bBldgSite)
    }

    addBucketMesh('沿线现代住宅与商业建筑群', grpContext, 'layer-context', 'mat-bldg-res', ['环境', '建筑'], bBldgRes)
    addBucketMesh('沿线办公塔楼主体', grpContext, 'layer-context', 'mat-bldg-office', ['环境', '建筑'], bBldgOff)
    addBucketMesh('沿线工业园区轻钢厂房', grpContext, 'layer-context', 'mat-bldg-ind', ['环境', '建筑'], bBldgInd)
    addBucketMesh('图纸地标建筑集群（基金小镇/车管所/嘉兴南站周边）', grpContext, 'layer-context', 'mat-bldg-site', ['环境', '建筑'], bBldgSite)
    addBucketMesh('沿线建筑3D玻璃幕墙与分层窗带', grpContext, 'layer-context', 'mat-bldg-glass', ['环境', '建筑', '玻璃'], bBldgGlass)
    addBucketMesh('沿线建筑石材勒脚、窗梃与女儿墙', grpContext, 'layer-context', 'mat-bldg-trim', ['环境', '建筑'], bBldgTrim)
    addBucketMesh('工业园区轻钢双坡屋面', grpContext, 'layer-context', 'mat-bldg-roof', ['环境', '建筑'], bBldgRoof)

    // 多枝干层次行道乔木（树池 + 锥形树干 + 3根斜主枝 + 5簇多层次树冠）
    const treeExclude = [[545, 625], [765, 810], [1038, 1090], [1288, 1358], [1590, 1648], [1875, 1920]]
    const avoidPts = []
    for (const r of data.roads || []) {
      if (r.type === 'aux_ground' || r.type === 'ramp_retaining') {
        for (const p of r.pts) avoidPts.push([p.p[0], p.p[2], 6.8])
      }
    }
    for (const br of data.bridges || []) {
      if (br.category === 'ramp') {
        for (const sp of br.spans) {
          for (const p of sp.pts) if (p.p[1] < 12.0) avoidPts.push([p.p[0], p.p[2], p.w * 0.5 + 3.2])
        }
      }
      for (const pr of br.piers) {
        const [px, , pz] = pr.p
        const rx = Math.cos(pr.az), rz = Math.sin(pr.az)
        if (pr.portal_cols) for (const cx of pr.portal_cols) avoidPts.push([px + rx * cx, pz + rz * cx, 4.4])
        else if (pr.aux_cols) {
          avoidPts.push([px, pz, 4.2])
          for (const cx of pr.aux_cols) avoidPts.push([px + rx * cx, pz + rz * cx, 4.4])
        } else avoidPts.push([px, pz, 4.2])
      }
    }
    for (const bs of data.bus_stops || []) avoidPts.push([bs.p[0], bs.p[2], 17.0])
    const isTreeClear = (x, z) => {
      for (const [ax, az, rad] of avoidPts) if (Math.hypot(x - ax, z - az) < rad) return false
      return true
    }

    const bPit = new GeoBucket()
    const bBark = new GeoBucket()
    const bLeafDeep = new GeoBucket()
    const bLeafMid = new GeoBucket()
    const bLeafAccent = new GeoBucket()
    const pitGeo = new THREE.BoxGeometry(1.5, 0.18, 1.5)
    const trunkGeo = new THREE.CylinderGeometry(0.10, 0.22, 2.7, 7)
    const branchGeo = new THREE.CylinderGeometry(0.04, 0.09, 1.85, 5)
    const leafGeo = new THREE.DodecahedronGeometry(1.0, 1)

    const treeSites = []
    for (const rd of (data.roads || []).filter((r) => r.type === 'main_ground')) {
      for (let i = 2; i < rd.pts.length - 2; i += 3) {
        const pt = rd.pts[i]
        if (treeExclude.some(([a, b]) => pt.s >= a && pt.s <= b)) continue
        const rx = Math.cos(pt.az), rz = Math.sin(pt.az)
        const sg = pt.sg !== undefined ? pt.sg : 3.5
        const latDist = sg >= 2.0 ? (pt.w * 0.5 - 6.0 - sg * 0.5) : (pt.w * 0.5 + 1.8)
        for (const side of [-1, 1]) {
          const tx = pt.p[0] + rx * side * latDist
          const tz = pt.p[2] + rz * side * latDist
          if (isTreeClear(tx, tz)) treeSites.push({ x: tx, y: pt.p[1], z: tz, isAccent: i % 9 === 0 })
        }
      }
    }
    treeSites.forEach((site, idx) => {
      const sc = 0.86 + ((idx * 29) % 10) * 0.036
      const rot = (idx * 2.13) % (Math.PI * 2)
      bPit.addGeometry(pitGeo, makeMat4([site.x, site.y + 0.09, site.z], [0, rot * 0.2, 0]))
      bBark.addGeometry(trunkGeo, makeMat4([site.x, site.y + 1.35 * sc, site.z], [0, rot, 0], [sc, sc, sc]))
      for (let k = 0; k < 3; k++) {
        const ang = rot + (k * Math.PI * 2) / 3
        bBark.addGeometry(
          branchGeo,
          makeMat4([site.x + Math.cos(ang) * 0.42 * sc, site.y + 2.85 * sc, site.z + Math.sin(ang) * 0.42 * sc], [Math.sin(ang) * 0.48, 0, -Math.cos(ang) * 0.48], [sc, sc, sc]),
        )
        const target = site.isAccent ? bLeafAccent : (k === 0 ? bLeafDeep : bLeafMid)
        target.addGeometry(
          leafGeo,
          makeMat4([site.x + Math.cos(ang) * 1.15 * sc, site.y + 3.65 * sc, site.z + Math.sin(ang) * 1.15 * sc], [0, ang, 0], [1.32 * sc, 0.98 * sc, 1.22 * sc]),
        )
      }
      const crownTop = site.isAccent ? bLeafAccent : (idx % 2 === 0 ? bLeafMid : bLeafDeep)
      crownTop.addGeometry(leafGeo, makeMat4([site.x, site.y + 4.75 * sc, site.z], [0, rot, 0], [1.28 * sc, 1.08 * sc, 1.28 * sc]))
    })

    addBucketMesh(`行道树花岗岩树池石框（${treeSites.length}株）`, grpContext, 'layer-context', 'mat-sidewalk-granite', ['绿化', '树木'], bPit)
    addBucketMesh('沿线行道乔木树干与一级主枝', grpContext, 'layer-context', 'mat-bark', ['绿化', '树木'], bBark)
    addBucketMesh('香樟常绿乔木深绿树冠', grpContext, 'layer-context', 'mat-foliage-deep', ['绿化', '树木'], bLeafDeep)
    addBucketMesh('青绿行道乔木树冠', grpContext, 'layer-context', 'mat-foliage-mid', ['绿化', '树木'], bLeafMid)
    addBucketMesh('银杏金榄点景树冠', grpContext, 'layer-context', 'mat-foliage-accent', ['绿化', '树木'], bLeafAccent)
  }

  // --------------------------------------------------------------------------
  // 3L. 灯光系统（坐标同步平移至居中原点）
  // --------------------------------------------------------------------------
  const shiftVec = (v) => [round3(v[0] + SHIFT_X), round3(v[1]), round3(v[2] + SHIFT_Z)]

  const addLight = (id, name, kind, color, intensity, position, target, extra = {}) => {
    doc.lights[id] = {
      id, name, kind, color, intensity, position, target,
      castShadow: extra.castShadow ?? false,
      ...(extra.groundColor ? { groundColor: extra.groundColor } : {}),
    }
    addObject({ id: `obj-${id}`, name, kind: 'light', lightId: id, position, tags: ['灯光'] })
  }

  addLight('light-sun', '主太阳方向光', 'directional', [1.0, 0.96, 0.89], 2.25, shiftVec([950, 1400, 1650]), shiftVec([-20, 12, 1080]), { castShadow: true })
  addLight('light-hemi', '天空地面半球光', 'hemisphere', [0.88, 0.94, 1.0], 0.85, [0, 600, 0], [0, 0, 0], { groundColor: [0.46, 0.45, 0.42] })
  addLight('light-fill', '冷天光柔补光', 'directional', [0.76, 0.88, 0.98], 0.60, shiftVec([-620, 460, -280]), shiftVec([-20, 12, 1080]))

  // --------------------------------------------------------------------------
  // 3M. 13 个汇报级预置机位 + 巡航动画机位（同步平移至居中坐标）
  // --------------------------------------------------------------------------
  const addCamera = (id, name, pos, target, fov = 40) => {
    doc.cameras[id] = {
      id, name, projection: 'perspective',
      position: pos.map(round3),
      target: target.map(round3),
      fov, orthoHeight: 200, near: 1.0, far: 14000,
    }
    addObject({ id: `obj-${id}`, name, kind: 'camera', cameraId: id, position: pos.map(round3), tags: ['机位'] })
  }

  const CAM_DEFS = [
    ['cam-overview', '01 全线三标段鸟瞰总览（4.06km）', shiftVec([1480, 920, 1280]), shiftVec([-20, 16, 1080]), 40],
    ['cam-interchange', '02 一标·三环东路四层枢纽互通全景', shiftVec([435, 205, -185]), shiftVec([62, 18, -610]), 40],
    ['cam-abc-stack', '03 一标·A/B/C四层跨越与90m钢箱梁', shiftVec([218, 86, -472]), shiftVec([84, 23, -655]), 38],
    ['cam-wanxing', '04 一标·万兴路59m八槽钢混组合梁', shiftVec([62, 24, 140]), shiftVec([-18, 13, 62]), 38],
    ['cam-shuangqiao', '05 一标·双桥港60m跨河桥与改河驳岸', shiftVec([48, 22, 392]), shiftVec([-42, 11, 322]), 38],
    ['cam-zuili', '06 一标·槜李路70m钢混梁与H型双柱墩', shiftVec([24, 15, 672]), shiftVec([-46, 12, 605]), 38],
    ['cam-crd-ramps', '07 二标·铁设3#/4#匝道与毓秀路60m跨越', shiftVec([148, 62, 1345]), shiftVec([-30, 14, 1150]), 38],
    ['cam-crd-sanhuan', '08 二标·主线2号桥跨三环南路70m组合梁', shiftVec([115, 42, 1735]), shiftVec([-20, 15, 1605]), 38],
    ['cam-crd-nanjiao', '09 二标·南郊河80m双幅闭口钢箱梁', shiftVec([128, 48, 2065]), shiftVec([-14, 18, 1950]), 38],
    ['cam-sub2-cable', '10 三标·110+200+110m双塔转体斜拉桥全景', shiftVec([295, 118, 2580]), shiftVec([-42, 34, 2385]), 40],
    ['cam-sub2-pylon', '11 三标·40m斜拉桥主塔、球铰与复兴号特写', shiftVec([125, 58, 2385]), shiftVec([-36, 30, 2315]), 38],
    ['cam-sub2-yz', '12 三标·Y/Z分叉高架与站南路双75m钢箱梁', shiftVec([215, 92, 3090]), shiftVec([-72, 18, 2835]), 38],
    ['cam-subsurface', '13 地下深基础95m群桩与枫南线双洞地铁隧道', shiftVec([240, -18, 2360]), shiftVec([-25, -24, 2175]), 42],
  ]
  for (const [id, name, pos, target, fov] of CAM_DEFS) addCamera(id, name, pos, target, fov)

  // --------------------------------------------------------------------------
  // 3N. 两条工程动画（全线重点机位巡航 + 全线 4D 施工建造模拟）
  // --------------------------------------------------------------------------
  const firstCam = doc.cameras['cam-overview']
  addCamera('cam-tour-cine', '全线巡航动画机位', firstCam.position, firstCam.target, firstCam.fov)

  const tourStops = [
    { t: 0.0, cam: 'cam-overview', label: '全线4.06km鸟瞰', color: '#38bdf8' },
    { t: 4.0, cam: 'cam-interchange', label: '一标·三环东路枢纽', color: '#60a5fa' },
    { t: 8.0, cam: 'cam-abc-stack', label: 'A匝道90m闭口钢箱梁', color: '#2dd4bf' },
    { t: 12.0, cam: 'cam-zuili', label: '槜李路70m与H型墩', color: '#34d399' },
    { t: 16.0, cam: 'cam-crd-ramps', label: '二标·铁设3#/4#匝道', color: '#10b981' },
    { t: 20.0, cam: 'cam-crd-nanjiao', label: '南郊河80m双幅钢箱梁', color: '#a78bfa' },
    { t: 24.0, cam: 'cam-sub2-cable', label: '三标·双塔转体斜拉桥', color: '#f59e0b' },
    { t: 28.0, cam: 'cam-sub2-pylon', label: '40m主塔与复兴号', color: '#fb923c' },
    { t: 32.0, cam: 'cam-sub2-yz', label: 'Y/Z线与嘉兴南站', color: '#eab308' },
    { t: 36.0, cam: 'cam-overview', label: null, color: '#38bdf8' },
  ]
  const tourKfs = []
  const tourMarkers = []
  let kfSeq = 1
  for (const stop of tourStops) {
    const c = doc.cameras[stop.cam]
    tourKfs.push(
      { id: `kf-tour-${kfSeq++}`, time: stop.t, targetId: 'obj-cam-tour-cine', path: 'camera.position', value: [...c.position], easing: 'easeInOut' },
      { id: `kf-tour-${kfSeq++}`, time: stop.t, targetId: 'obj-cam-tour-cine', path: 'camera.target', value: [...c.target], easing: 'easeInOut' },
      { id: `kf-tour-${kfSeq++}`, time: stop.t, targetId: 'obj-cam-tour-cine', path: 'camera.fov', value: c.fov, easing: 'easeInOut' },
    )
    if (stop.label) tourMarkers.push({ id: `mk-tour-${tourMarkers.length + 1}`, time: stop.t, label: stop.label, color: stop.color })
  }
  doc.animations['anim-cam-tour'] = {
    id: 'anim-cam-tour', name: '全线三标段重点机位巡航（36s）', duration: 36, loop: true, keyframes: tourKfs, markers: tourMarkers,
  }

  const buildMeshes = Object.values(doc.objects).filter((o) =>
    o.kind === 'mesh' &&
    ['layer-sec1-main', 'layer-sec1-ramp', 'layer-sec2', 'layer-sec3-cable', 'layer-sec3-yz', 'layer-ground-bridges', 'layer-pilecaps', 'layer-piles', 'layer-ancillary', 'layer-traffic'].includes(o.layerId),
  )
  let minZ = Infinity, maxZ = -Infinity
  for (const m of buildMeshes) {
    const z = m.transform.position[2]
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  const spanZ = Math.max(1, maxZ - minZ)
  const build4DKfs = []
  let kf4d = 1
  for (const m of buildMeshes) {
    let start = 10.0, dur = 4.0
    if (m.layerId === 'layer-piles') { start = 1.0; dur = 3.0 }
    else if (m.layerId === 'layer-pilecaps') { start = 4.2; dur = 2.4 }
    else if (m.tags.includes('墩柱') || m.tags.includes('主塔') || m.tags.includes('转体球铰') || m.tags.includes('支座')) { start = 6.8; dur = 2.8 }
    else if (m.tags.includes('主梁') || m.tags.includes('斜拉索')) { start = 9.8; dur = 4.6 }
    else if (m.layerId === 'layer-traffic') { start = 18.6; dur = 0.9 }
    else if (m.tags.includes('桥面铺装') || m.tags.includes('护栏') || m.tags.includes('标线') || m.layerId === 'layer-ancillary') { start = 14.8; dur = 3.6 }
    const progress = Math.max(0, Math.min(1, (m.transform.position[2] - minZ) / spanZ))
    const appearAt = Math.max(0.3, Math.min(19.5, Math.round((start + progress * dur) / 0.3) * 0.3))
    build4DKfs.push(
      { id: `kf-4d-${kf4d++}`, time: 0, targetId: m.id, path: 'visible', value: false, easing: 'step' },
      { id: `kf-4d-${kf4d++}`, time: Math.round(appearAt * 100) / 100, targetId: m.id, path: 'visible', value: true, easing: 'step' },
    )
  }
  doc.animations['anim-4d-build'] = {
    id: 'anim-4d-build',
    name: '全线三标段 4D 施工建造模拟（20s）',
    duration: 20,
    loop: false,
    keyframes: build4DKfs,
    markers: [
      { id: 'mk-4d-1', time: 0.0, label: '0.既有高铁与水系', color: '#94a3b8' },
      { id: 'mk-4d-2', time: 1.0, label: '1.钻孔灌注桩施工', color: '#38bdf8' },
      { id: 'mk-4d-3', time: 4.2, label: '2.承台浇筑成型', color: '#2dd4bf' },
      { id: 'mk-4d-4', time: 6.8, label: '3.墩柱与40m主塔', color: '#a78bfa' },
      { id: 'mk-4d-5', time: 9.8, label: '4.主梁与斜拉索架设', color: '#fbbf24' },
      { id: 'mk-4d-6', time: 14.8, label: '5.桥面标线与交安通车', color: '#34d399' },
    ],
  }

  // --------------------------------------------------------------------------
  // 3O. 沙盘配置与工程概况导览剧本
  // --------------------------------------------------------------------------
  doc.objects[rootProject].userData = {
    sandtable: {
      groundY: 2.48,
      thinSkirt: true,
      skirtDepth: 10,
      showDepthRuler: true,
      cutouts: sandtableCutouts,
    },
    overviewTour: {
      programTitle: '南北湖大道全线工程（三标段 4.06km）· 工程概况与节点特写',
      chapters: [
        {
          id: 'nbh-overview',
          section: '（一）全线总体布局',
          title: '南北湖大道三标段全线贯通总览（K0+000 ~ K4+055.165）',
          description:
            '南北湖大道全线三标段在同一嘉兴2000坐标系下实现 4.06km 毫米级无缝贯通：北起一标公规院段三环东路四层枢纽，中接二标铁设院段主线2号桥与3#/4#匝道，南抵三标子项目二 110+200+110m 跨高铁双塔转体斜拉桥与 Y/Z 分叉高架。',
          cameraId: 'cam-overview',
          triModeHighlight: true,
        },
        {
          id: 'nbh-interchange',
          section: '（二）一标 · 公规院段',
          title: '三环东路四层复合枢纽互通与 A 匝道 90m 钢箱梁',
          description:
            '四层定向复合枢纽与既有内环快速路立体交织，包含 A/B/C/D 及 1#/2# 共 6 座匝道。A 匝道采用 49+90+58.884m 流线变截面闭口正交异性钢箱梁跨越枢纽核心区，B 匝道最高标高 31.2m。',
          focusGroupIds: [bridgeGroupMap['S6-3-2'], bridgeGroupMap['S6-3-3'], bridgeGroupMap['S6-3-4']].filter(Boolean),
          cameraId: 'cam-abc-stack',
          hologram: true,
          hologramLift: 24,
          accentColor: '#38e8ff',
          triModeHighlight: true,
        },
        {
          id: 'nbh-wanxing-zuili',
          section: '（二）一标 · 公规院段',
          title: '主线高架1号桥（万兴路59m / 双桥港60m / 槜李路70m钢混梁）',
          description:
            '主线高架依次以 59m 八槽、60m 六槽、70m 六槽变截面钢混组合槽型梁跨越万兴路、双桥港Ⅶ级航道与槜李路；S3-3 地面主路配花岗岩人行道、红褐非机动车道与 10m 中分带 H 型双柱墩。',
          focusGroupIds: [bridgeGroupMap['S4-4'], bridgeGroupMap['S4-5']].filter(Boolean),
          cameraId: 'cam-zuili',
        },
        {
          id: 'nbh-sec2',
          section: '（三）二标 · 铁设院段',
          title: '主线高架2号桥（940m）、3#/4#匝道与南郊河 80m 钢箱梁',
          description:
            '无缝衔接一标 28# 墩，并行 3#/4# 上下行匝道以 60m 钢混组合梁跨越毓秀路，主线以 70m 组合梁跨三环南路、80m 双幅闭口钢箱梁跨越 60m 宽南郊河七级航道。',
          focusGroupIds: [bridgeGroupMap['CRD-MAIN2'], bridgeGroupMap['CRD-R3'], bridgeGroupMap['CRD-R4']].filter(Boolean),
          cameraId: 'cam-crd-nanjiao',
        },
        {
          id: 'nbh-cable-stayed',
          section: '（四）三标 · 跨高铁转体斜拉桥特写',
          title: '110+200+110m 双塔转体斜拉桥（上跨六线高铁走廊）',
          description:
            '全线核心地标：全宽 34.92~35.44m 单箱三室变高预应力砼主梁配翼缘斜撑加劲肋，33#/34# 两座 40m 高收分主塔配 16 层钢锚箱齿块、128 根高强斜拉索及万吨级 8 向撑脚转体球铰，200m 主跨上跨六线高铁走廊与复兴号动车。',
          focusGroupIds: [bridgeGroupMap['SUB2-K']].filter(Boolean),
          cameraId: 'cam-sub2-cable',
          hologram: true,
          hologramLift: 32,
          accentColor: '#f59e0b',
          triModeHighlight: true,
        },
        {
          id: 'nbh-yz',
          section: '（四）三标 · 子项目二南段',
          title: 'Y/Z 线喇叭口分叉高架与规划站南路双 75m 钢箱梁',
          description:
            '斜拉桥南端 35# 墩起顺畅分幅为右幅 Y 线（455.45m）与左幅 Z 线（445.80m），各以 75m 大跨闭口钢箱梁同步跨越规划站南路直抵嘉兴南站枢纽。',
          focusGroupIds: [bridgeGroupMap['SUB2-Y'], bridgeGroupMap['SUB2-Z']].filter(Boolean),
          cameraId: 'cam-sub2-yz',
        },
        {
          id: 'nbh-subsurface',
          section: '（五）深基础与轨交盾构透视',
          title: '95m 超长群桩与规划枫南线双洞 Ø8.5m 盾构隧道（-20m）',
          description:
            '薄裙边沙盘配 3D 深度标尺完整展现主塔 34.5×22.5×6m 巨型承台与 95m 超长 Ø1.8m 群桩，以及内含双股地铁轨与整体道床的规划嘉兴至枫南线双洞 Ø8.5m 盾构隧道。',
          focusTags: ['桩基', '承台', '盾构隧道'],
          cameraId: 'cam-subsurface',
          triModeHighlight: true,
        },
      ],
    },
  }

  return {
    doc,
    stats: {
      totalObjects: Object.keys(doc.objects).length,
      totalMeshes: Object.values(doc.objects).filter((o) => o.kind === 'mesh').length,
      totalBridges: data.bridges.length,
      totalSpans,
      totalPiers,
      totalPiles,
      totalMaterials: Object.keys(doc.materials).length,
      totalLayers: Object.keys(doc.layers).length,
      totalCameras: Object.keys(doc.cameras).length,
      importedGeoCount: Object.keys(doc.importedGeometries).length,
      totalTriangles: Object.values(doc.importedGeometries).reduce((s, g) => s + g.indices.length / 3, 0),
    },
  }
}

// ============================================================================
// 4. 加载数据、居中平移并写出精细 .esscene 场景文件
// ============================================================================

const dataPath = path.resolve('scripts/data/nanbeihu_bim_model.json')
const modelData = JSON.parse(fs.readFileSync(dataPath, 'utf8'))
recenterModelData(modelData)
const ek2BeforeWaterTrim = structuredClone((modelData.roads || []).find(r => r.id === 'ROAD-EK-2'))
harmonizeEngineeringData(modelData)
if (process.argv.includes('--review-yinzhuang')) {
  // The old waterway filter removed the beginning of the east approach,
  // leaving a gap to the bridge. Its source starts at the bridge end.
  const index = modelData.roads.findIndex(r => r.id === 'ROAD-EK-2')
  if (index < 0 || !ek2BeforeWaterTrim) throw new Error('Missing east approach')
  modelData.roads[index] = ek2BeforeWaterTrim
  applyYinzhuangDrawingCorrections(modelData)
}

const t0 = Date.now()
if (process.argv.includes('--refine-full-line')) {
  fs.writeFileSync('tmp/nanbeihu-refined-data.json', JSON.stringify(modelData))
}
const { doc, stats } = buildSceneDocument(modelData)

const outDir = path.resolve('scenes')
fs.mkdirSync(outDir, { recursive: true })
const outPath = process.argv.includes('--review-yinzhuang')
  ? path.resolve('tmp/南北湖-桥位修订生成.esscene')
  : path.join(outDir, '南北湖大道三标段全线模型.esscene')
const json = JSON.stringify(doc)
fs.writeFileSync(outPath, json, 'utf8')

console.log('=== 南北湖大道三标段精细 .esscene 生成完成 ===')
console.log('输出路径:', outPath)
console.log('文件大小:', (Buffer.byteLength(json, 'utf8') / 1024 / 1024).toFixed(2), 'MB')
console.log('网格配置:', `gridSize=${doc.settings.gridSize}m × gridDivisions=${doc.settings.gridDivisions} -> 总宽 ${doc.settings.gridSize * doc.settings.gridDivisions}m (±${(doc.settings.gridSize * doc.settings.gridDivisions) / 2}m)`)
console.log('耗时:', ((Date.now() - t0) / 1000).toFixed(2), 's')
console.log('场景统计:', stats)
