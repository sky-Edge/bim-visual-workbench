/**
 * @bimvz/plugin-sample —— 内置示例插件。
 *
 * 演示宿主插件（ext-host）的完整三件套：
 *   1. manifest 清单（能力声明 + 命令贡献）
 *   2. activate 工厂（订阅事件、注册命令、返回清理函数）
 *   3. 命令处理器（走受限的 ctx.api，写操作包事务可撤销）
 *
 * 照这个结构写，就能被 PluginHost 装载、在插件管理面板里装卸载和执行。
 */
import type { PluginContext, PluginInstance, PluginManifest } from '@bimvz/ext-host'

export const manifest: PluginManifest = {
  id: 'com.bimvz.sample',
  name: '场景体检示例',
  version: '1.0.0',
  apiVersion: '1.0',
  description: '演示宿主插件：场景体检 + 投放标记块',
  author: 'bimvz',
  capabilities: ['scene:read', 'scene:write'],
  entry: 'index.js',
  contributes: {
    commands: [
      { id: 'sample.stats', title: '场景体检' },
      { id: 'sample.dropBox', title: '投放标记方块' },
    ],
    panels: [{ id: 'sample.panel', title: '示例面板', slot: 'right' }],
  },
}

export function activate(ctx: PluginContext): PluginInstance {
  const api = ctx.api

  // 演示事件订阅：场景里每新建一个对象，就记一条插件日志（宿主统一收集）
  const offCreated = api.on('object:created', (e) => {
    ctx.log(`新建对象 ${String(e.id)}`)
  })

  return {
    commands: {
      'sample.stats': () => {
        const s = api.getStats()
        return (
          `对象 ${s.objects} · 网格 ${s.meshes} · 机位 ${s.cameras} · 灯光 ${s.lights} · ` +
          `材质 ${s.materials} · 关键帧 ${s.keyframes} · 三角面 ${s.triangles}`
        )
      },
      'sample.dropBox': () => {
        // 在场景原点投放一个 1m 方块，包一个事务，Ctrl+Z 一次退干净
        let id = ''
        api.transaction('插件：投放标记方块', () => {
          id = api.createObject({
            name: '插件标记块',
            kind: 'mesh',
            component: { kind: 'box', params: { width: 1, height: 1, depth: 1 } },
            tags: ['样例插件'],
            userData: { plugin: 'com.bimvz.sample' },
          }) as string
        })
        return `已在场景原点投放标记块 ${id}，Ctrl+Z 可撤销`
      },
    },
    dispose() {
      offCreated()
    },
  }
}
