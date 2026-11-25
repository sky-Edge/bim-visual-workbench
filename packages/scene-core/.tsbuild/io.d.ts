/**
 * 文件系统适配器。
 *
 * 为什么用接口而不是直接 import fs：
 * 引擎要能在 Electron 主进程、渲染进程、纯 Node 单测三种环境里跑。
 * 主进程用 Node fs，渲染进程可以换成 IPC 转发或 IndexedDB，
 * 引擎本身不关心底下是什么。
 */
export interface FileIo {
    read(path: string): Promise<string>;
    write(path: string, data: string): Promise<void>;
    exists(path: string): Promise<boolean>;
    rename(from: string, to: string): Promise<void>;
    remove(path: string): Promise<void>;
}
/**
 * 原子写：先写临时文件 → 读回校验 → rename 覆盖。
 * 断电发生在任何一步，原文件都还是完整的旧版本，不会留下打不开的半截文件。
 *
 * verify 回调负责把内容解析一遍，返回错误字符串表示不合法。
 */
export declare function writeAtomic(io: FileIo, target: string, data: string, verify: (text: string) => string | null): Promise<void>;
//# sourceMappingURL=io.d.ts.map