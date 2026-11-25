/**
 * Node 环境的 FileIo 实现。
 *
 * 刻意放在单独入口：渲染进程打包时不能碰 node:*，
 * 否则会被 vite externalize 成空模块，调用时才炸。
 * 渲染进程请用 IPC 或 IndexedDB 自己实现 FileIo 注入进来。
 */
export async function createNodeFileIo() {
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    return {
        read: (p) => fs.readFile(p, 'utf8'),
        async write(p, data) {
            await fs.mkdir(path.dirname(p), { recursive: true });
            await fs.writeFile(p, data, 'utf8');
        },
        async exists(p) {
            try {
                await fs.access(p);
                return true;
            }
            catch {
                return false;
            }
        },
        rename: (a, b) => fs.rename(a, b),
        async remove(p) {
            try {
                await fs.unlink(p);
            }
            catch {
                // 文件本来就不在，当作删掉了
            }
        },
    };
}
//# sourceMappingURL=node-io.js.map