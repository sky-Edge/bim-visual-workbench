/**
 * @bimvz/ext-host —— 插件宿主（C9）。
 * manifest 校验、能力声明、API 权限裁剪、装卸载。
 */

export {
  ALL_CAPABILITIES,
  HOST_API_VERSION,
  assertManifest,
  checkManifest,
  isApiCompatible,
  type ManifestIssue,
  type PluginCapability,
  type PluginContribution,
  type PluginManifest,
} from './manifest.js'
export { allowedMethods, restrictApi } from './permission.js'
export {
  PluginHost,
  type PluginCommand,
  type PluginContext,
  type PluginFactory,
  type PluginInstance,
  type PluginSummary,
  type PluginSummaryCommand,
  type PluginSummaryPanel,
} from './host.js'
