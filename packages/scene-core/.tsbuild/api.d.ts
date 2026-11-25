/**
 * sceneApi 的内存实现。
 *
 * 第一周只做内存：serialize / deserialize / snapshot 可用，
 * saveTo / loadFrom 未接文件系统，调用会抛 E_NOT_IMPLEMENTED（第二周接 Electron 主进程）。
 */
import { type SceneApi, type SceneDocument, type SceneSettings } from '@bimvz/core-types';
import { type FileIo } from './io.js';
export interface SceneApiOptions {
    /** 历史栈深度，默认 200 */
    historyLimit?: number;
    /** 装载时是否校验，默认 true */
    validateOnLoad?: boolean;
    /**
     * 文件读写实现。不传则在第一次落盘时懒加载 Node fs。
     * 渲染进程里请传入基于 IPC 或 IndexedDB 的实现。
     */
    io?: FileIo;
}
export declare function createSceneApi(initial?: SceneDocument, options?: SceneApiOptions): SceneApi;
/** 由外部（测试或 B 线）提供的设置补丁，用于替换默认场景设置 */
export declare function withSettings(doc: SceneDocument, patch: Partial<SceneSettings>): SceneDocument;
//# sourceMappingURL=api.d.ts.map