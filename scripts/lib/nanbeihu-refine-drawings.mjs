/** Preliminary corrections from bridge layout sheets S4-8-3 and S4-9-3.
 * Coordinates and vertical road transitions between known drawing points are
 * interpolations for review; they are not a replacement for road profiles.
 */
export function applyYinzhuangDrawingCorrections(data) {
  // S4-7-3 bridge elevations. Intermediate values are interpolated between
  // the four printed control stations; approaches use provisional transitions.
  const shuangqiao = data.bridges.find(b => b.id === 'S4-7')
  const controls = [[1297.873,5.022],[1312.873,5.074],[1332.873,5.071],[1347.873,5.014]]
  const targetZ = s => {
    let i=0
    while(i<controls.length-2 && controls[i+1][0]<s)i++
    const a=controls[i],b=controls[i+1],t=Math.max(0,Math.min(1,(s-a[0])/(b[0]-a[0])))
    return a[1]+(b[1]-a[1])*t
  }
  const oldEnds=[shuangqiao.spans[0].pts[0].p[1],shuangqiao.spans.at(-1).pts.at(-1).p[1]]
  for (const span of shuangqiao.spans) {
    span.depth=span.depth_start=span.depth_end=span.depth_pier=0.92
    for (const pt of span.pts) pt.p[1]=targetZ(pt.s)-0.045
  }
  for (const pier of shuangqiao.piers) {
    const z=targetZ(pier.s)-0.045
    pier.p[1]+=z-pier.z_deck; pier.z_deck=z
  }
  const approachCorrections=[]
  for (const [roadId, side] of [['ROAD-MAIN-GND-2',0],['ROAD-MAIN-GND-3',1]]) {
    const road=data.roads.find(r=>r.id===roadId), station=controls[side ? 3 : 0][0]
    const change=controls[side ? 3 : 0][1]-0.03-oldEnds[side]
    approachCorrections.push({road,station,change})
    for (const pt of road.pts) {
      const x=Math.max(0,1-Math.abs(pt.s-station)/100),factor=x*x*(3-2*x)
      pt.p[1]+=change*factor
    }
  }
  for (const light of data.streetlights || []) {
    if (light.type !== 'ground') continue
    let nearest=null
    for (const {road,station,change} of approachCorrections) for(let i=0;i<road.pts.length-1;i++){
      const a=road.pts[i],b=road.pts[i+1],dx=b.p[0]-a.p[0],dz=b.p[2]-a.p[2],len2=dx*dx+dz*dz
      if(len2<1e-8)continue
      const t=Math.max(0,Math.min(1,((light.p[0]-a.p[0])*dx+(light.p[2]-a.p[2])*dz)/len2))
      const dist=Math.hypot(light.p[0]-(a.p[0]+t*dx),light.p[2]-(a.p[2]+t*dz))
      if(!nearest || dist<nearest.dist)nearest={dist,s:a.s+(b.s-a.s)*t,station,change}
    }
    if(nearest && nearest.dist<30){
      const x=Math.max(0,1-Math.abs(nearest.s-nearest.station)/100)
      light.p[1]+=nearest.change*x*x*(3-2*x)
    }
  }
  for (const bridgeId of ['S4-6','S4-7']) {
   const oldBridge = data.bridges.find(b => b.id === bridgeId)
   for (let side=0; side<2; side++) {
    const oldSpan = side === 0 ? oldBridge.spans[0] : oldBridge.spans.at(-1)
    const pier = side === 0 ? oldBridge.piers[0] : oldBridge.piers.at(-1)
    const station = side === 0 ? oldSpan.s0+2 : oldSpan.s1-2
    let i=0
    while (i < oldSpan.pts.length-2 && oldSpan.pts[i+1].s < station) i++
    const a=oldSpan.pts[i],b=oldSpan.pts[i+1],t=(station-a.s)/(b.s-a.s)
    const deck=a.p[1]+(b.p[1]-a.p[1])*t
    pier.p[0]=a.p[0]+(b.p[0]-a.p[0])*t
    pier.p[2]=a.p[2]+(b.p[2]-a.p[2])*t
    pier.p[1]+=deck-pier.z_deck
    pier.z_deck=deck; pier.s=station
   }
  }
  const definitions = [
    { id: 'S4-8', z0: 4.573, z1: 4.993, road0:'ROAD-EK-1', road1:'ROAD-EK-2' },
    { id: 'S4-9', z0: 5.466, z1: 5.638, road0:'ROAD-WK-1', road1:'ROAD-WK-2' },
  ]
  for (const def of definitions) {
    const bridge = data.bridges.find(b => b.id === def.id)
    const span = bridge.spans[0]
    const ends = [span.pts[0], span.pts.at(-1)]
    const oldY = ends.map(p => p.p[1])
    // Builder places asphalt 45 mm above span point.
    const newY = [def.z0 - 0.045, def.z1 - 0.045]
    for (const pt of span.pts) {
      const t = (pt.s - span.s0) / (span.s1 - span.s0)
      pt.p[1] = newY[0] + t * (newY[1] - newY[0])
      pt.w = 6.5; pt.lw = 3.25; pt.rw = 3.25
    }
    span.girder_count = 2
    for (let i = 0; i < bridge.piers.length; i++) {
      const pier = bridge.piers[i]
      // The drawing's bearing/abutment axes are 0.5 m inside each bridge end.
      const station = i === 0 ? span.s0 + 0.5 : span.s1 - 0.5
      const t = (station - span.s0) / (span.s1 - span.s0)
      const deckY = newY[0] + t * (newY[1] - newY[0])
      const dy = deckY - pier.z_deck
      pier.z_deck = deckY
      pier.p[1] += dy
      pier.p[0] = ends[0].p[0] + t * (ends[1].p[0] - ends[0].p[0])
      pier.p[2] = ends[0].p[2] + t * (ends[1].p[2] - ends[0].p[2])
      pier.s = station
      pier.w = 6.5; pier.lw = pier.rw = 3.25
      pier.cap_l = pier.cap_r = 2.7
      pier.pile_d = 1.2
    }
    // The lengths of the approach transitions are assumptions, not survey
    // data. Taper them smoothly to preserve visual continuity at bridge ends.
    for (const [roadId, endIndex] of [[def.road0,0],[def.road1,1]]) {
      const road = data.roads.find(r => r.id === roadId)
      const endpoint = endIndex === 0 ? span.s0 : span.s1
      // Road surface is 30 mm above point. Match the bridge surface.
      const dz = newY[endIndex] + 0.015 - oldY[endIndex]
      for (const pt of road.pts) {
        const distance = Math.abs(pt.s - endpoint)
        if (distance > 100) continue
        const x = 1 - distance / 100
        const f = x*x*(3 - 2*x)
        pt.p[1] += dz*f
        pt.w -= 1*f; pt.lw -= 0.5*f; pt.rw -= 0.5*f
      }
    }
  }
}
