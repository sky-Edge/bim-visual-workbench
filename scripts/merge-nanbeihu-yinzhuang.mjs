// Merge only the regenerated bridge and approach geometry into the user's
// source scene, preserving its cameras, other objects and project settings.
import fs from 'node:fs'
const source = JSON.parse(fs.readFileSync('scenes/南北湖大道三标段全线模型.esscene', 'utf8'))
const generated = JSON.parse(fs.readFileSync('tmp/南北湖-桥位修订生成.esscene', 'utf8'))
const fullLine = process.argv.includes('--refine-full-line')
const bridgeIds = new Set(JSON.parse(fs.readFileSync('scripts/data/nanbeihu_bim_model.json','utf8')).bridges.filter(b=>b.id !== 'CONTEXT-RING').map(b=>b.id))
// The Y and Z bridges deliberately share drawing codes and object names.
// Include bridge tags in the lookup so the two decks cannot be swapped.
const key = o => `${o.name}|${(o.tags || []).join('|')}`
const tagged = new Map(Object.values(generated.objects).map(o => [key(o),o]))
const roads = new Set([
  '东/西地面辅道与匝道引道路面', '辅道路缘石与挡墙防撞护栏',
  '地面主路与路口白色车道线、斑马线及停止线', '侧绿化带与路基草皮护坡',
  '地面主干路6车道沥青路面（S3-3 48m→51m→46m）','S3-3双侧花岗岩人行道与立缘石',
  'S3-3双侧红褐透水非机动车道（3.5m）','地面主路中央绿化隔离带灌木绿篱（6m→10m）',
  '地面人行道无障碍盲道与相交路双黄线',
  '高架与地面镀锌LED路灯杆（344盏）','高架路灯与候车亭LED发光灯具',
  '行道树花岗岩树池石框（173株）','沿线行道乔木树干与一级主枝','香樟常绿乔木深绿树冠','青绿行道乔木树冠','银杏金榄点景树冠',
  '高架与地面车流白色车身（共122辆）','高架与地面车流曜石灰车身','新能源公交与海蓝车身',
  '高架车流酒红车身','车流深色车窗玻璃','车流轮胎与底盘','车辆LED前大灯','车辆LED红色尾灯带',
])
const oldBridge = new Set(['S4-6-混凝土主梁、桥面板与横隔梁','S4-6-地面桥延续S3-3花岗岩人行道','S4-6-地面桥延续中央绿化隔离带','S4-6-防撞护栏与中分带','S4-6-桥墩墩身、盖梁与抗震挡块','S4-6-支座垫石与墩底防撞裙座','S4-6-盆式支座上/下锚固钢板','S4-6-盆式橡胶支座胶鼓','S4-6-钢筋混凝土承台','S4-6-深层钻孔灌注桩'])
const names = new Map(Object.values(generated.objects).map(o => [o.name, o]))
let count = 0
for (const old of Object.values(source.objects)) {
  const isFullLineBridge = fullLine && (old.tags?.some(t=>bridgeIds.has(t)) || old.name.startsWith('模数式桥梁伸缩缝'))
  if (!old.importedGeometryKey || !(isFullLineBridge || old.name.startsWith('S4-7-') || old.name.startsWith('S4-8-') || old.name.startsWith('S4-9-') || oldBridge.has(old.name) || roads.has(old.name))) continue
  if (old.name === 'S4-8-钢筋混凝土承台' || old.name === 'S4-9-钢筋混凝土承台') {
    // Preserve the original object and animation references but disable the
    // generic buried cap; the layout drawing shows pile-supported abutments.
    old.visible = false
    old.name += '（原估算，停用）'
    old.userData = {...old.userData, note:'原参数化估算；桥型图采用桩柱式桥台，已停用。'}
    continue
  }
  const replacement = isFullLineBridge ? tagged.get(key(old)) : names.get(old.name)
  if (!replacement?.importedGeometryKey) throw new Error(`Missing replacement: ${old.name}`)
  source.importedGeometries[old.importedGeometryKey] = generated.importedGeometries[replacement.importedGeometryKey]
  old.transform = replacement.transform
  if (old.name === 'S4-6-混凝土主梁、桥面板与横隔梁') old.userData = {...old.userData, drawing:'S4-6-3', note:'预制空心板示意；板片数、截面尺寸及老桥拼宽分界待详图复核。'}
  if (old.name === 'S4-7-混凝土主梁、桥面板与横隔梁') old.userData = {...old.userData, drawing:'S4-7-3', note:'13+20+13 m 预制空心板示意；板片数、截面和新旧桥边界待详图复核。'}
  count++
}
if (fullLine) {
  for (const gen of Object.values(generated.objects)) {
    const brId = gen.tags?.find(t => bridgeIds.has(t))
    if (!brId || !gen.importedGeometryKey || !gen.name.startsWith(`${brId}-分流鼻端防撞垫`)) continue
    const k = key(gen)
    if (Object.values(source.objects).some(o => key(o) === k)) continue
    const parentId = `grp-bridge-${brId}`
    if (!source.objects[parentId]) continue
    const id = `detail-${brId}-${gen.name.includes('黄') ? 'gore-y' : 'gore-b'}`
    const geoKey = `geo-${id}`
    source.importedGeometries[geoKey] = generated.importedGeometries[gen.importedGeometryKey]
    source.objects[id] = { ...gen, id, parentId, importedGeometryKey: geoKey }
    source.objects[parentId].children.push(id)
  }
}
if (count < 65) throw new Error(`Unexpected replacement count ${count}`)
for (const bridgeId of ['S4-8','S4-9']) {
  const replacement = names.get(`${bridgeId}-护栏顶镀锌钢管扶手`)
  if (!replacement?.importedGeometryKey) throw new Error(`Missing railing ${bridgeId}`)
  const id = `detail-${bridgeId}-railing`, geo = `geo-${id}`, parentId = `grp-bridge-${bridgeId}`
  if (source.objects[id] || !source.objects[parentId]) throw new Error(`Unexpected railing parent ${bridgeId}`)
  source.importedGeometries[geo] = generated.importedGeometries[replacement.importedGeometryKey]
  source.objects[id] = {...replacement,id,parentId,importedGeometryKey:geo,
    name:`${bridgeId}-桥侧金属栏杆（初步示意）`,
    userData:{drawing:bridgeId === 'S4-8' ? 'ST1-1-2' : 'S4-9-3',note:'栏杆外观示意，间距和连接构造待详图复核。'}}
  source.objects[parentId].children.push(id)
}
source.meta.name += ' · 图纸校核中'
source.meta.updatedAt = Date.now()
for (const [id,name,position,target] of [
  ['cam-yinzhuang-east-review','图纸校核 · 尹庄浜东辅道桥',[101,18,-1283],[75,4.8,-1304]],
  ['cam-yinzhuang-west-review','图纸校核 · 尹庄浜西辅道桥',[30,18,-1274],[4,5.6,-1295]],
]) {
  if (source.cameras[id]) throw new Error(`Camera already exists: ${id}`)
  source.cameras[id] = {id,name,projection:'perspective',position,target,fov:42,orthoHeight:40,near:0.1,far:14000}
}
fs.writeFileSync('tmp/南北湖-桥位融合.esscene', JSON.stringify(source))
console.log(`Replaced ${count} existing geometry objects`)
