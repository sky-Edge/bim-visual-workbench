/**
 * sceneApi：B 线和插件唯一能碰的东西。
 *
 * 三条纪律：
 * 1. 所有写操作都是命令，内部 do/undo 成对，可重入。
 * 2. 外部拿到的文档是只读快照，要改必须走过 API。
 * 3. 错误一律抛 SceneError，带 code / message / detail，不含界面文案。
 */
export {};
//# sourceMappingURL=api.js.map