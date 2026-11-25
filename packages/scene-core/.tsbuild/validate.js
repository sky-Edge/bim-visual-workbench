/**
 * 文档校验：装载前跑一遍，宁可拒绝也不要把坏文档放进内存。
 * 报错带出错的位置（哪个对象的哪个字段），方便定位。
 */
import { SCENE_FORMAT_VERSION, SceneError, } from '@bimvz/core-types';
function fail(message, detail = {}) {
    throw new SceneError('E_SERIALIZE_INVALID', message, detail);
}
/** 校验文档结构；返回空数组表示通过 */
export function checkDocument(doc) {
    const errs = [];
    if (!doc || typeof doc !== 'object')
        return ['文档不是对象'];
    const d = doc;
    if (d.formatVersion !== SCENE_FORMAT_VERSION) {
        errs.push(`formatVersion 期望 ${SCENE_FORMAT_VERSION}，实际 ${String(d.formatVersion)}`);
    }
    if (!d.meta || typeof d.meta !== 'object')
        errs.push('缺少 meta');
    if (!d.objects || typeof d.objects !== 'object')
        errs.push('缺少 objects');
    if (!Array.isArray(d.rootIds))
        errs.push('rootIds 不是数组');
    if (!d.materials || typeof d.materials !== 'object')
        errs.push('materials 缺失');
    if (!d.cameras || typeof d.cameras !== 'object')
        errs.push('cameras 缺失');
    if (!d.lights || typeof d.lights !== 'object')
        errs.push('lights 缺失');
    if (!d.animations || typeof d.animations !== 'object')
        errs.push('animations 缺失');
    if (!d.layers || typeof d.layers !== 'object')
        errs.push('layers 缺失');
    if (errs.length)
        return errs;
    const objects = d.objects;
    const ids = new Set(Object.keys(objects));
    // 1) 每个对象自身字段
    for (const [id, o] of Object.entries(objects)) {
        if (o.id !== id)
            errs.push(`对象 ${id} 的 id 字段与键不一致`);
        if (!o.transform || !Array.isArray(o.transform.position))
            errs.push(`对象 ${id} 缺少 transform`);
        if (!Array.isArray(o.children))
            errs.push(`对象 ${id} 的 children 不是数组`);
        if (o.parentId !== null && !ids.has(o.parentId)) {
            errs.push(`对象 ${id} 的父级 ${o.parentId} 不存在`);
        }
        for (const c of o.children ?? []) {
            if (!ids.has(c))
                errs.push(`对象 ${id} 的子对象 ${c} 不存在`);
        }
        if (o.materialId && !d.materials[o.materialId]) {
            errs.push(`对象 ${id} 引用的材质 ${o.materialId} 不存在`);
        }
        if (o.kind === 'camera' && o.cameraId && !d.cameras[o.cameraId]) {
            errs.push(`对象 ${id} 引用的相机 ${o.cameraId} 不存在`);
        }
        if (o.kind === 'light' && o.lightId && !d.lights[o.lightId]) {
            errs.push(`对象 ${id} 引用的灯光 ${o.lightId} 不存在`);
        }
    }
    // 2) 父子关系对称
    for (const [id, o] of Object.entries(objects)) {
        for (const c of o.children ?? []) {
            const child = objects[c];
            if (child && child.parentId !== id) {
                errs.push(`父子不一致：${id}.children 含 ${c}，但 ${c}.parentId 是 ${child.parentId}`);
            }
        }
    }
    // 3) 根列表
    for (const id of d.rootIds) {
        if (!ids.has(id))
            errs.push(`rootIds 里的 ${id} 不存在`);
        else if (objects[id].parentId !== null)
            errs.push(`rootIds 里的 ${id} 却有父级`);
    }
    // 4) 动画关键帧
    for (const [aid, anim] of Object.entries(d.animations)) {
        for (const kf of anim.keyframes ?? []) {
            if (!ids.has(kf.targetId))
                errs.push(`动画 ${aid} 的关键帧指向不存在的对象 ${kf.targetId}`);
        }
    }
    return errs;
}
/** 校验并抛错 */
export function assertDocument(doc) {
    const errs = checkDocument(doc);
    if (errs.length)
        fail('场景文档校验失败', { errors: errs.slice(0, 20), total: errs.length });
}
//# sourceMappingURL=validate.js.map