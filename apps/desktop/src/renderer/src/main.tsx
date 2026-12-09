import { createRoot } from 'react-dom/client'
import '@bimvz/panels/panels.css'
import './styles.css'
import './studio-theme.css'
import { setObliqueAssetUrlResolver } from '@bimvz/viewport'
import App from './App'
import {
  getFrame,
  getSceneFilePath,
  listCameraOptions,
  newScene,
  openScene,
  openScenePath,
  pluginHost,
  recoverSceneFromAutoSave,
  saveScene,
  saveSceneAs,
  saveSceneToPath,
  scanAndInstallDiskPlugins,
  sceneApi,
  showAllObjects,
  findAutoSaveCandidate,
} from './scene'
import { useWorkbench } from './store'
import { exportCurrentImage, getViewportSurface } from './viewport-bridge'
import {
  renderImageBytes,
  runBatchImages,
  runVideoJob,
  totalFramesFor,
} from './export-runner'

/**
 * 故意不开 StrictMode：它会把 effect 跑两遍，
 * 而我们的视口 effect 里要 new 一个 WebGL 渲染器并绑同一个 canvas，
 * 双跑会导致上下文被提前释放。等 W2 视口改成「复用单例适配器」再考虑开。
 */

if (window.location.protocol === 'file:') {
  const rendererBaseUrl = new URL('./', window.location.href).href
  setObliqueAssetUrlResolver((url) =>
    url.startsWith(rendererBaseUrl)
      ? `bimvz-oblique://renderer/${url.slice(rendererBaseUrl.length)}`
      : url
  )
}

const container = document.getElementById('root')
if (!container) throw new Error('找不到根节点 #root，检查 index.html')

createRoot(container).render(<App />)

// 启动后异步装载磁盘插件（plugins/ 目录），失败不阻塞界面
void scanAndInstallDiskPlugins().catch(() => {})

// 开发期自动化/调试入口：只读探针，不参与业务
if (import.meta.env.DEV) {
  ;(window as unknown as Record<string, unknown>)['__bv'] = {
    useWorkbench,
    sceneApi,
    exportCurrentImage,
    getFrame,
    listCameraOptions,
    pluginHost,
    showAllObjects,
    viewport: { getSurface: getViewportSurface },
    sceneFiles: {
      getPath: getSceneFilePath,
      newScene,
      openScene,
      openScenePath,
      findAutoSaveCandidate,
      recoverSceneFromAutoSave,
      saveScene,
      saveSceneAs,
      saveSceneToPath,
    },
    exportTest: { renderImageBytes, runBatchImages, runVideoJob, totalFramesFor },
  }
}
