import { BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'

/** 菜单只做两件事：转发命令给渲染进程，或者纯粹的视图动作。所有业务动作都在渲染进程里跑。 */
export function buildMenu(getWindow: () => BrowserWindow | null, appName: string): Menu {
  const send = (id: string) => {
    const win = getWindow()
    win?.webContents.send('menu:command', id)
  }

  const fileMenu: MenuItemConstructorOptions = {
    label: '文件',
    submenu: [
      { label: '新建场景', accelerator: 'CmdOrCtrl+N', click: () => send('scene.new') },
      { label: '打开场景…', accelerator: 'CmdOrCtrl+O', click: () => send('scene.open') },
      { type: 'separator' },
      { label: '保存', accelerator: 'CmdOrCtrl+S', click: () => send('scene.save') },
      { label: '另存为…', accelerator: 'CmdOrCtrl+Shift+S', click: () => send('scene.saveAs') },
      { type: 'separator' },
      { label: '退出', role: 'quit' },
    ],
  }

  const editMenu: MenuItemConstructorOptions = {
    label: '编辑',
    submenu: [
      { label: '撤销', accelerator: 'CmdOrCtrl+Z', click: () => send('edit.undo') },
      { label: '重做', accelerator: 'CmdOrCtrl+Y', click: () => send('edit.redo') },
      { type: 'separator' },
      { label: '删除选中', accelerator: 'Delete', click: () => send('edit.delete') },
      { label: '取消选择', accelerator: 'Escape', click: () => send('edit.deselect') },
    ],
  }

  const viewMenu: MenuItemConstructorOptions = {
    label: '视图',
    submenu: [
      { label: '透视视图', accelerator: 'F3', click: () => send('view.persp') },
      { label: '正交视图', accelerator: 'F4', click: () => send('view.ortho') },
      { label: '四视图', accelerator: 'F5', click: () => send('view.quad') },
      { type: 'separator' },
      { label: '全部显示（解冻）', click: () => send('view.showAll') },
      { type: 'separator' },
      { label: '重新加载界面', role: 'reload' },
      { label: '开发者工具', role: 'toggleDevTools' },
      { label: '全屏', role: 'togglefullscreen' },
    ],
  }

  const insertMenu: MenuItemConstructorOptions = {
    label: '插入',
    submenu: [
      { label: '参数化构件…', click: () => send('insert.component') },
      { label: '机位', accelerator: 'CmdOrCtrl+Shift+C', click: () => send('insert.camera') },
      { label: '太阳光', click: () => send('insert.sun') },
      { label: '尺寸标注', click: () => send('insert.dimension') },
    ],
  }

  const renderMenu: MenuItemConstructorOptions = {
    label: '渲染',
    submenu: [
      { label: '当前机位出图', accelerator: 'CmdOrCtrl+E', click: () => send('render.image') },
      { label: '时间段出片', accelerator: 'CmdOrCtrl+Shift+E', click: () => send('render.video') },
      { label: '批量机位出图…', click: () => send('render.batch') },
      { type: 'separator' },
      { label: '导出 PPT…', click: () => send('render.pptx') },
    ],
  }

  const pluginMenu: MenuItemConstructorOptions = {
    label: '插件',
    submenu: [
      { label: '插件管理…', click: () => send('plugin.manage') },
      { label: '刷新插件列表', click: () => send('plugin.refresh') },
    ],
  }

  const helpMenu: MenuItemConstructorOptions = {
    label: '帮助',
    submenu: [
      { label: '快捷键一览', click: () => send('help.keys') },
      { label: `关于 ${appName}`, click: () => send('help.about') },
    ],
  }

  const template: MenuItemConstructorOptions[] = [
    fileMenu,
    editMenu,
    viewMenu,
    insertMenu,
    renderMenu,
    pluginMenu,
    helpMenu,
  ]

  return Menu.buildFromTemplate(template)
}
