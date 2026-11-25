/**
 * Node 环境的 FileIo 实现。
 *
 * 刻意放在单独入口：渲染进程打包时不能碰 node:*，
 * 否则会被 vite externalize 成空模块，调用时才炸。
 * 渲染进程请用 IPC 或 IndexedDB 自己实现 FileIo 注入进来。
 */
import type { FileIo } from './io.js';
export declare function createNodeFileIo(): Promise<FileIo>;
//# sourceMappingURL=node-io.d.ts.map