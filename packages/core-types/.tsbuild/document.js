/**
 * 场景文档：一个 .esscene 文件对应一个 SceneDocument。
 * 全部是纯数据，JSON.stringify 后可以直接落盘。
 */
/** 文档格式版本。读旧文件时按它做迁移。 */
export const SCENE_FORMAT_VERSION = '1.0';
/** 默认氛围：晴天偏冷，工程图看着干净 */
export const DEFAULT_ATMOSPHERE = {
    id: 'clear',
    skyTop: [0.09, 0.24, 0.45],
    skyHorizon: [0.55, 0.68, 0.8],
    skyGround: [0.34, 0.35, 0.36],
    sunDir: [0.36, 0.75, 0.55],
    sunColor: [1, 0.95, 0.88],
    sunIntensity: 2.3,
    ambientIntensity: 0.35,
    fog: { color: [0.62, 0.7, 0.78], near: 520, far: 2400 },
    exposure: 1.06,
    technical: false,
};
export const SCENE_SETTINGS_DEFAULTS = {
    unit: 'm',
    gridSize: 10,
    gridDivisions: 60,
    backgroundColor: [0.09, 0.12, 0.16],
    upAxis: 'y',
    defaultMaterialId: null,
};
/** 新建一份空文档 */
export function createEmptyDocument(name, projectName = '') {
    const now = Date.now();
    return {
        formatVersion: SCENE_FORMAT_VERSION,
        meta: {
            id: `scene-${now.toString(36)}`,
            name,
            projectName,
            createdAt: now,
            updatedAt: now,
            author: 'bimvz-core',
        },
        settings: { ...SCENE_SETTINGS_DEFAULTS },
        objects: {},
        rootIds: [],
        materials: {},
        cameras: {},
        lights: {},
        animations: {},
        layers: {},
    };
}
//# sourceMappingURL=document.js.map