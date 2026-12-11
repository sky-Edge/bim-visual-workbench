import fs from 'node:fs'
import assert from 'node:assert/strict'
const source = JSON.parse(fs.readFileSync('scenes/南北湖大道三标段全线模型.esscene','utf8'))
const doc = JSON.parse(fs.readFileSync('scenes/南北湖大道三标段全线模型-图纸校核版.esscene','utf8'))
const fullLine=process.argv.includes('--refine-full-line')
const data=fullLine?JSON.parse(fs.readFileSync('tmp/nanbeihu-refined-data.json','utf8')):null
const bridgeIds=new Set(data?.bridges.filter(b=>b.id!=='CONTEXT-RING').map(b=>b.id))
let triangleCount=0
const objectByName = name => {
  const o = Object.values(doc.objects).find(x => x.name === name)
  assert.ok(o, `Object missing: ${name}`)
  return o
}
for (const [id,min,max] of [['S4-8',4.573,4.993], ['S4-9',5.466,5.638]]) {
  const deck = objectByName(`${id}-桥面沥青铺装`)
  const geo = doc.importedGeometries[deck.importedGeometryKey]
  const y = geo.positions.filter((_, i) => i % 3 === 1).map(v => v + deck.transform.position[1])
  assert.ok(Math.abs(Math.min(...y)-min)<0.003, `${id} start elevation`)
  assert.ok(Math.abs(Math.max(...y)-max)<0.003, `${id} end elevation`)
  assert.equal(objectByName(`${id}-钢筋混凝土承台（原估算，停用）`).visible, false)
  assert.ok(objectByName(`${id}-40型伸缩缝（初步示意）`).visible)
}
{
  const deck=objectByName('S4-7-桥面沥青铺装'),geo=doc.importedGeometries[deck.importedGeometryKey]
  const y=geo.positions.filter((_,i)=>i%3===1).map(v=>v+deck.transform.position[1])
  assert.ok(Math.abs(Math.min(...y)-5.014)<0.004, 'S4-7 minimum deck elevation')
  assert.ok(Math.abs(Math.max(...y)-5.074)<0.004, 'S4-7 maximum deck elevation')
}
for (const [id,obj] of Object.entries(doc.objects)) {
  if (obj.parentId) assert.ok(doc.objects[obj.parentId]?.children.includes(id), `Broken parent relation ${id}`)
  if (!obj.importedGeometryKey) continue
  const geo = doc.importedGeometries[obj.importedGeometryKey]
  assert.ok(geo && geo.positions.length % 3 === 0 && geo.indices.length % 3 === 0, `Bad mesh ${id}`)
  assert.ok(geo.positions.every(Number.isFinite) && geo.normals.every(Number.isFinite) && geo.uvs.every(Number.isFinite),`Non-finite attribute ${id}`)
  assert.equal(geo.normals.length,geo.positions.length,`Normal count ${id}`)
  assert.equal(geo.uvs.length,geo.positions.length/3*2,`UV count ${id}`)
  for (const index of geo.indices) assert.ok(Number.isInteger(index) && index >= 0 && index < geo.positions.length/3, `Bad index ${id}`)
  for(let i=0;i<geo.indices.length;i+=3){
    const [a,b,c]=geo.indices.slice(i,i+3).map(k=>geo.positions.slice(k*3,k*3+3))
    const u=b.map((v,j)=>v-a[j]),v=c.map((v,j)=>v-a[j])
    assert.ok(Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])>1e-10,`Degenerate triangle ${id}:${i/3}`)
    triangleCount++
  }
}
for (const o of Object.values(source.objects)) {
  if(fullLine && (o.tags?.some(t=>bridgeIds.has(t)) || o.name.startsWith('模数式桥梁伸缩缝')))continue
  if (!o.importedGeometryKey || o.name.startsWith('S4-8-') || o.name.startsWith('S4-9-') || o.name.startsWith('S4-7-') || o.name.startsWith('S4-6-') ||
    o.tags?.some(t => ['道路','绿化','树木','车流','照明'].includes(t)) || o.name === '高架路灯与候车亭LED发光灯具' ||
    ['东/西地面辅道与匝道引道路面','辅道路缘石与挡墙防撞护栏','地面主路与路口白色车道线、斑马线及停止线','侧绿化带与路基草皮护坡'].includes(o.name)) continue
  assert.deepEqual(doc.importedGeometries[o.importedGeometryKey], source.importedGeometries[o.importedGeometryKey], `Unexpected change to ${o.name}`)
}
if(fullLine){
  let continuous=0
  for(const b of data.bridges.filter(b=>b.id!=='CONTEXT-RING')){
    const o=Object.values(doc.objects).find(o=>o.name===`${b.code}-桥面沥青铺装`&&o.tags?.includes(b.id))
    assert.ok(o,`Missing deck ${b.id}`)
    const g=doc.importedGeometries[o.importedGeometryKey]
    const contains=p=>{for(let i=0;i<g.positions.length;i+=3)if(Math.hypot(...p.map((v,j)=>g.positions[i+j]+o.transform.position[j]-v))<0.002)return true;return false}
    for(let k=1;k<b.spans.length;k++){
      const p=b.spans[k].pts[0]
      const joint=data.expansion_joints.some(j=>Math.hypot(j.p[0]-p.p[0],j.p[2]-p.p[2])<0.15&&Math.abs(j.p[1]-p.p[1])<0.3)
      if(joint)continue
      // The asymmetric ribbon has an explicit centreline vertex (u=0),
      // rather than a vertex at the midpoint of the overall width.
      assert.ok(contains([p.p[0],p.p[1]+0.045,p.p[2]]),`Unfilled ordinary seam ${b.id}:${p.s}`)
      continuous++
    }
  }
  console.log(`Full line: ${bridgeIds.size} bridges; ${continuous} ordinary span boundaries checked.`)
}
console.log(`Scene references, ${triangleCount} non-degenerate triangles, bridge elevations and preservation checks passed.`)
