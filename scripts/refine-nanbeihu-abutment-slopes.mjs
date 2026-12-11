// Trim slope faces to the actual rectangular abutment envelope. Unlike
// deleting an intersecting triangle, polygon clipping preserves its exterior.
import fs from 'node:fs'
import assert from 'node:assert/strict'
const file='scenes/南北湖大道三标段全线模型-图纸校核版.esscene'
const doc=JSON.parse(fs.readFileSync(file,'utf8'))
const data=JSON.parse(fs.readFileSync('tmp/nanbeihu-refined-data.json','utf8'))
const boxes=[]
for(const b of data.bridges.filter(b=>['S4-6','S4-8','S4-9'].includes(b.id))){
  for(const [i,p] of b.piers.entries()){
    if(p.type!=='abutment')continue
    const depth=b.spans[i===0?0:b.spans.length-1].depth
    const h=Math.max(0.1,p.z_deck-depth-0.38-p.z_gnd),dir=i===0?1:-1
    const rx=Math.cos(p.az),rz=Math.sin(p.az),origin=[p.p[0],p.z_gnd,p.p[2]]
    const axes=[[rx,0,rz],[0,1,0],[-rz,0,rx]]
    const limits=[[-p.w/2,p.w/2],[-1.8,h],[dir*0.35-1.3,dir*0.35+1.3]]
    const planes=[]
    for(let k=0;k<3;k++)for(const side of [-1,1]){
      const axis=axes[k],limit=limits[k][side===-1?0:1]
      planes.push(v=>side*(axis.reduce((s,x,j)=>s+x*(v.p[j]-origin[j]),0)-limit))
    }
    boxes.push(planes)
  }
}
const interpolate=(a,b,t)=>({p:a.p.map((v,i)=>v+(b.p[i]-v)*t),n:a.n.map((v,i)=>v+(b.n[i]-v)*t),uv:a.uv.map((v,i)=>v+(b.uv[i]-v)*t)})
function split(poly,plane){
  const inside=[],outside=[]
  for(let i=0;i<poly.length;i++){
    const a=poly[i],b=poly[(i+1)%poly.length],fa=plane(a),fb=plane(b),ia=fa<=0,ib=fb<=0
    ;(ia?inside:outside).push(a)
    if(ia!==ib){const v=interpolate(a,b,fa/(fa-fb));inside.push(v);outside.push(v)}
  }
  return [inside,outside]
}
function subtract(poly,planes){
  if(planes.some(plane=>poly.every(v=>plane(v)>=-1e-8)))return [poly]
  const exterior=[];let interior=poly
  for(const plane of planes){const [a,b]=split(interior,plane);if(b.length>=3)exterior.push(b);interior=a;if(a.length<3)break}
  return exterior
}
const report=[]
for(const name of ['侧绿化带与路基草皮护坡','地面主路与路口白色车道线、斑马线及停止线']){
  const o=Object.values(doc.objects).find(o=>o.name===name),g=doc.importedGeometries[o.importedGeometryKey]
  assert.deepEqual(o.transform.rotation,[0,0,0,1]);assert.deepEqual(o.transform.scale,[1,1,1])
  const result={...g,positions:[],normals:[],uvs:[],indices:[]};let changed=0
  const vertex=i=>({p:g.positions.slice(i*3,i*3+3).map((v,k)=>v+o.transform.position[k]),n:g.normals.slice(i*3,i*3+3),uv:g.uvs.slice(i*2,i*2+2)})
  for(let i=0;i<g.indices.length;i+=3){
    const triangle=g.indices.slice(i,i+3).map(vertex);let polygons=[triangle]
    for(const box of boxes)polygons=polygons.flatMap(p=>subtract(p,box))
    if(polygons.length!==1||polygons[0]!==triangle)changed++
    for(const p of polygons)for(let k=1;k<p.length-1;k++){
      const tri=[p[0],p[k],p[k+1]],u=tri[1].p.map((v,j)=>v-tri[0].p[j]),v=tri[2].p.map((v,j)=>v-tri[0].p[j])
      if(Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])<1e-9)continue
      for(const v of tri){result.indices.push(result.positions.length/3);result.positions.push(...v.p.map((x,j)=>x-o.transform.position[j]));result.normals.push(...v.n);result.uvs.push(...v.uv)}
    }
  }
  if(changed)doc.importedGeometries[o.importedGeometryKey]=result
  report.push({name,clippedSourceTriangles:changed,before:g.indices.length/3,after:result.indices.length/3})
}
fs.writeFileSync(file,JSON.stringify(doc));console.log(JSON.stringify(report))
