// Add the two 40-type joints shown on drawings S4-8-3 and S4-9-3.
// The source scene is never overwritten. Joint surfaces follow the existing
// (not yet drawing-corrected) deck so this remains a reviewable first pass.
import fs from 'node:fs'
import { GeoBucket } from './lib/nanbeihu-details.mjs'

const corrected = process.argv.includes('--corrected')
const scenePath = corrected ? 'tmp/南北湖-桥位融合.esscene' : 'scenes/南北湖大道三标段全线模型.esscene'
const outputPath = corrected ? 'scenes/南北湖大道三标段全线模型-图纸校核版.esscene' : 'scenes/南北湖大道三标段全线模型-细化初版.esscene'
const scene = JSON.parse(fs.readFileSync(scenePath, 'utf8'))
const data = JSON.parse(fs.readFileSync('scripts/data/nanbeihu_bim_model.json', 'utf8'))

for (const [bridgeId, atEnd, drawing] of [['S4-8', false, 'S4-8-3'], ['S4-9', true, 'S4-9-3']]) {
  const bridge = data.bridges.find(b => b.id === bridgeId)
  const span = bridge.spans[0]
  const pts = span.pts
  // The expansion device sits at the 0.5 m inset from the overall bridge end.
  const station = atEnd ? span.s1 - 0.5 : span.s0 + 0.5
  let i = 0
  while (i < pts.length - 2 && pts[i + 1].s < station) i++
  const a = pts[i], b = pts[i + 1]
  const t = (station - a.s) / (b.s - a.s)
  const p = a.p.map((v, axis) => v + (b.p[axis] - v) * t)
  if (corrected) {
    const [z0,z1] = bridgeId === 'S4-8' ? [4.573,4.993] : [5.466,5.638]
    p[1] = z0 + ((station - span.s0) / (span.s1 - span.s0)) * (z1 - z0) - 0.045
  }
  p[0] -= 33.5; p[2] -= 880
  const angle = a.az + (b.az - a.az) * t
  const lateral = [Math.cos(angle), Math.sin(angle)]
  const longitudinal = [-lateral[1], lateral[0]]
  const slope = (corrected
    ? ((bridgeId === 'S4-8' ? 4.993 - 4.573 : 5.638 - 5.466) / (span.s1 - span.s0))
    : ((b.p[1] - a.p[1]) / Math.hypot(b.p[0] - a.p[0], b.p[2] - a.p[2]))) *
    Math.sign((b.p[0] - a.p[0]) * longitudinal[0] + (b.p[2] - a.p[2]) * longitudinal[1])
  const bucket = new GeoBucket()
  const point = (x, z) => [p[0] + lateral[0]*x + longitudinal[0]*z, p[1] + 0.046 + slope*z, p[2] + lateral[1]*x + longitudinal[1]*z]
  // Top face only: a thin visual representation, without a box penetrating
  // the existing asphalt. 5.75 m follows the drawing's clear deck dimension.
  bucket.addQuad(point(-2.875,-0.04),point(-2.875,0.04),point(2.875,0.04),point(2.875,-0.04))
  const built = bucket.buildLocalized()
  const id = `detail-${bridgeId}-joint40`
  const geo = `geo-${id}`
  const parent = `grp-bridge-${bridgeId}`
  if (!scene.objects[parent] || scene.objects[id]) throw new Error(`Unexpected scene structure: ${id}`)
  scene.importedGeometries[geo] = built.serialized
  scene.objects[id] = {
    id, name: `${bridgeId}-40型伸缩缝（初步示意）`, kind:'mesh', parentId:parent, children:[],
    transform:{position:built.position,rotation:[0,0,0,1],scale:[1,1,1]}, visible:true, locked:false,
    tags:['伸缩缝','桥面系',bridgeId], layerId:'layer-ground-bridges', materialId:'mat-expansion-joint',
    importedGeometryKey:geo,
    userData:{drawing, note: corrected ? '桥面伸缩缝表面示意；构造细节及接线过渡仍待复核。' : '桥面伸缩缝表面示意；依当前桥面标高贴合，桥宽和标高仍待整体校正。'},
  }
  scene.objects[parent].children.push(id)
}
scene.meta.name += ' · 细化初版'
scene.meta.updatedAt = Date.now()
fs.writeFileSync(outputPath, JSON.stringify(scene))
console.log(`Wrote ${outputPath}`)
