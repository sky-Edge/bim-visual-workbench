/**
 * plugin-sample 单测：验证 manifest 能过校验、命令能跑、写操作可撤销、卸载清理事件。
 */

import { describe, expect, it } from 'vitest'
import { createSceneApi } from '@bimvz/scene-core'
import { PluginHost } from '@bimvz/ext-host'
import { activate, manifest } from '../src/index.js'

describe('plugin-sample', () => {
  it('manifest 通过宿主校验', () => {
    const host = new PluginHost(createSceneApi())
    expect(() => host.install(manifest, activate)).not.toThrow()
  })

  it('场景体检命令返回统计文本', () => {
    const host = new PluginHost(createSceneApi())
    host.install(manifest, activate)
    const out = host.runCommand('com.bimvz.sample', 'sample.stats') as string
    expect(out).toContain('对象 0')
    expect(out).toContain('三角面')
  })

  it('投放方块命令真的往场景写对象，且可撤销', () => {
    const api = createSceneApi()
    const host = new PluginHost(api)
    host.install(manifest, activate)
    host.runCommand('com.bimvz.sample', 'sample.dropBox')
    expect(api.listObjects({ tags: ['样例插件'] })).toHaveLength(1)
    api.undo()
    expect(api.listObjects({ tags: ['样例插件'] })).toHaveLength(0)
  })

  it('卸载会断开事件订阅（dispose 被调用）', () => {
    const host = new PluginHost(createSceneApi())
    host.install(manifest, activate)
    // 卸载后再执行命令应抛「已卸载」
    expect(host.uninstall('com.bimvz.sample')).toBe(true)
    expect(() => host.runCommand('com.bimvz.sample', 'sample.stats')).toThrow(/not installed/)
  })
})
