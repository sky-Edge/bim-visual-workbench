export {
  MAX_OBLIQUE_ZONES,
  MAX_ZONE_VERTICES,
  ZONE_VERT_PAIR_COUNT,
  createObliqueShaderUniforms,
  packObliqueZones,
  updateObliqueShaderUniforms,
  patchObliqueMaterial,
  applyObliqueMaterialStyle,
  applyObliqueObjectStyle,
  enhanceObliqueObjectTextures,
  disposeObjectSubtree,
  type ObliqueShaderUniforms,
  type PackedObliqueZones,
  type ObliqueMaterialStyle,
} from './flatten-cutout-shader'

export {
  IDENTITY_MAT4,
  lodQualityToErrorTarget,
  lodQualityToMaxDomPixels,
  buildUserAdjustmentMatrix,
  buildTranslationMatrix,
  composeObliqueFinalMatrix,
  applyMat4ToObject,
  computeEcefUprightMatrix,
  computeTilesetBaseMatrix,
  detectEcefFromPosition,
  computeGeoOriginKey,
  box3ToTuple,
  type TilesetBaseTransformOptions,
} from './transforms'

export { TilesObliqueLayer, setObliqueAssetUrlResolver, type ObliqueLayerRuntime } from './tiles-layer'
export {
  GeoTiffObliqueLayer,
  selectGeoTiffOverviewAndTargetSize,
  extractEpsgFromGeoKeys,
  rasterToRgbaWithNoData,
  sharpenRgbaUnsharp,
  buildGeoTiffTileGeometry,
  type BlackBorderEdges,
  type GeoTiffImageMeta,
  type GeoTiffSamplingPlan,
} from './geotiff-layer'
export { MeshObliqueLayer } from './mesh-layer'
export {
  ObliqueTerrainManager,
  type ObliqueTerrainManagerOptions,
  type ObliquePickHit,
  type LayerRuntimeFactory,
} from './manager'
