/**
 * 文件系统适配器。
 *
 * 为什么用接口而不是直接 import fs：
 * 引擎要能在 Electron 主进程、渲染进程、纯 Node 单测三种环境里跑。
 * 主进程用 Node fs，渲染进程可以换成 IPC 转发或 IndexedDB，
 * 引擎本身不关心底下是什么。
 */

export interface FileIo {
  read(path: string): Promise<string>
  write(path: string, data: string): Promise<void>
  exists(path: string): Promise<boolean>
  rename(from: string, to: string): Promise<void>
  remove(path: string): Promise<void>
}

/**
 * Node 环境的实现。
 * 用动态 import：浏览器打包时不会把 node:fs 打进产物。
 */
export async function createNodeFileIo(): Promise<FileIo> {
  const fs = await import('node:fs/promises')
  const path = await import('node:path')
  return {
    read: (p) => fs.readFile(p, 'utf8'),
    async write(p, data) {
      await fs.mkdir(path.dirname(p), { recursive: true })
      await fs.writeFile(p, data, 'utf8')
    },
    async exists(p) {
      try {
        await fs.access(p)
        return true
      } catch {
        return false
      }
    },
    rename: (a, b) => fs.rename(a, b),
    async remove(p) {
      try {
        await fs.unlink(p)
      } catch {
        // 文件本来就不在，当作删掉了
      }
    },
  }
}

/**
 * 原子写：先写临时文件 → 读回校验 → rename 覆盖。
 * 断电发生在任何一步，原文件都还是完整的旧版本，不会留下打不开的半截文件。
 *
 * verify 回调负责把内容解析一遍，返回错误字符串表示不合法。
 */
export async function writeAtomic(
  io: FileIo,
  target: string,
  data: string,
  verify: (text: string) => string | null,
): Promise<void> {
  const tmp = `${target}.tmp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  try {
    await io.write(tmp, data)
    // 读回来再校验一次：写盘成功不等于内容正确（磁盘满、编码问题都可能在写的时候出错）
    const back = await io.read(tmp)
    const err = verify(back)
    if (err) throw new Error(`临时文件校验失败：${err}`)
    await io.rename(tmp, target)
  } catch (e) {
    await io.remove(tmp)
    throw e
  }
}
