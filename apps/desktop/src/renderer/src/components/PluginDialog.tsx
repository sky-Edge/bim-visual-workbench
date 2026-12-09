import { useMemo, useState, type ReactElement } from 'react'
import { pluginHost, reloadAllPlugins, scanAndInstallDiskPlugins } from '../scene'
import { useWorkbench } from '../store'

interface LogLine {
  pluginId: string
  message: string
}

export default function PluginDialog({ onClose }: { onClose: () => void }): ReactElement {
  const [tick, setTick] = useState(0)
  const [logs, setLogs] = useState<LogLine[]>([])
  const reload = useWorkbench((s) => s.reload)
  const notify = useWorkbench((s) => s.notify)

  const plugins = useMemo(() => pluginHost.list(), [tick])

  const refresh = (): void => setTick((n) => n + 1)

  const collectLogs = (): void => {
    const next = pluginHost.drainLogs()
    if (next.length) setLogs((prev) => [...prev, ...next].slice(-100))
  }

  const runCommand = (pluginId: string, commandId: string): void => {
    try {
      const result = pluginHost.runCommand(pluginId, commandId)
      if (typeof result === 'string' && result) notify(result)
      // 命令可能改了场景，刷新大纲与状态栏快照
      reload()
    } catch (e) {
      notify(`命令执行失败：${(e as Error).message}`)
    }
    collectLogs()
    refresh()
  }

  const uninstall = (pluginId: string): void => {
    pluginHost.uninstall(pluginId)
    collectLogs()
    refresh()
  }

  const rescan = async (): Promise<void> => {
    const r = await scanAndInstallDiskPlugins()
    if (r.errors.length) {
      notify(`${r.errors.length} 个磁盘插件出错：${r.errors[0]}`)
    } else if (r.installed.length) {
      notify(`已装载磁盘插件：${r.installed.join('、')}`)
    } else {
      notify('没有发现新的磁盘插件。')
    }
    collectLogs()
    refresh()
  }

  const reloadAll = async (): Promise<void> => {
    const r = await reloadAllPlugins()
    notify(`已重装全部插件，当前 ${pluginHost.list().length} 个。`)
    if (r.errors.length) notify(`${r.errors.length} 个磁盘插件出错：${r.errors[0]}`)
    collectLogs()
    refresh()
  }

  return (
    <div className="cmp-backdrop" onPointerDown={onClose}>
      <div className="cmp-dialog plug-dialog" role="dialog" aria-label="插件管理" onPointerDown={(e) => e.stopPropagation()}>
        <div className="cmp-head">
          <div>
            <b>插件管理</b>
            <span>宿主 API 1.0 · 已装载 {plugins.length} 个插件（内置 + 磁盘）</span>
          </div>
          <button className="cmp-close" onClick={onClose} title="关闭">
            ×
          </button>
        </div>

        <div className="cmp-scroll">
          {plugins.length ? (
            <div className="plug-panel">
              {plugins.map((plugin) => (
                <div key={plugin.id} className="plug-card">
                  <div className="plug-card-head">
                    <span className="cmp-item-name">
                      {plugin.name} <small>v{plugin.version}</small>
                    </span>
                    <span className="plug-badge">{plugin.capabilities.length} 项能力</span>
                  </div>
                  <div className="cmp-item-params">{plugin.id}</div>
                  <div className="plug-cap">{plugin.capabilities.join(' · ')}</div>

                  {plugin.commands.length > 0 && (
                    <div className="plug-row">
                      <span className="plug-label">命令</span>
                      <div className="plug-commands">
                        {plugin.commands.map((cmd) => (
                          <button
                            key={cmd.id}
                            className="tl-action"
                            title={cmd.id}
                            onClick={() => runCommand(plugin.id, cmd.id)}
                          >
                            {cmd.title}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {plugin.panels.length > 0 && (
                    <div className="plug-row">
                      <span className="plug-label">面板</span>
                      <span className="cmp-item-params">
                        {plugin.panels.map((p) => `${p.title}（${p.slot}）`).join('、')} · 登记生效，渲染待接
                      </span>
                    </div>
                  )}

                  <div className="plug-row">
                    <button className="tl-action is-off" onClick={() => uninstall(plugin.id)}>
                      卸载
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="plug-empty">
              <b>暂无插件</b>
              <span>内置插件已被卸载，点右下角「重装全部插件」恢复。</span>
            </div>
          )}

          {logs.length > 0 && (
            <div className="plug-log">
              <div className="plug-log-head">插件日志</div>
              {logs.map((l, i) => (
                <div key={i} className="plug-log-line">
                  <span className="plug-log-src">{l.pluginId}</span>
                  {l.message}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="cmp-foot plug-actions">
          <span style={{ flex: '1 1 auto', color: '#6f8195' }}>
            磁盘插件放项目根 plugins/ 目录 · 命令执行后自动刷新场景
          </span>
          <button className="tl-action" onClick={() => void rescan()} title="重新扫描 plugins/ 目录并装载新插件">
            扫描磁盘插件
          </button>
          <button className="tl-action" onClick={() => void reloadAll()} title="卸载全部后重装内置并重扫磁盘">
            重装全部插件
          </button>
        </div>
      </div>
    </div>
  )
}
