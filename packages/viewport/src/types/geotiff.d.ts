/**
 * geotiff@2.1.3 的 package.json exports["."] 未列 "types"，
 * 在 moduleResolution: "Bundler" 下补轻量化模块类型声明。
 */
declare module 'geotiff' {
  export type TypedArray =
    | Uint8Array
    | Int8Array
    | Uint16Array
    | Int16Array
    | Uint32Array
    | Int32Array
    | Float32Array
    | Float64Array

  export type Dimensions = {
    height: number
    width: number
  }

  export type TypedArrayWithDimensions = TypedArray & Dimensions
  export type TypedArrayArrayWithDimensions = TypedArray[] & Dimensions
  export type ReadRasterResult = TypedArrayWithDimensions | TypedArrayArrayWithDimensions

  export interface ReadRasterOptions {
    window?: number[]
    bbox?: number[]
    samples?: number[]
    interleave?: boolean
    pool?: unknown
    width?: number
    height?: number
    resampleMethod?: string
    signal?: AbortSignal
    fillValue?: number | number[]
  }

  export interface ReadRGBOptions {
    window?: number[]
    interleave?: boolean
    pool?: unknown
    width?: number
    height?: number
    resampleMethod?: string
    enableAlpha?: boolean
    signal?: AbortSignal
  }

  export interface GeoTIFFImage {
    getFileDirectory(): Record<string, unknown>
    getGeoKeys(): Record<string, unknown> | null | undefined
    getWidth(): number
    getHeight(): number
    getSamplesPerPixel(): number
    getTileWidth(): number
    getTileHeight(): number
    getBitsPerSample(sampleIndex?: number): number[] | number
    getGDALNoData(): number | null
    getOrigin(): number[]
    getResolution(referenceImage?: GeoTIFFImage): number[]
    getBoundingBox(tilegrid?: boolean): number[]
    readRasters(options?: ReadRasterOptions): Promise<ReadRasterResult>
    readRGB(options?: ReadRGBOptions): Promise<ReadRasterResult>
  }

  export interface GeoTIFF {
    getImage(index?: number): Promise<GeoTIFFImage>
    getImageCount(): Promise<number>
    readRasters(options?: ReadRasterOptions): Promise<ReadRasterResult>
    close(): unknown
  }

  export function fromUrl(url: string, options?: Record<string, unknown>, signal?: AbortSignal): Promise<GeoTIFF>
  export function fromArrayBuffer(arrayBuffer: ArrayBuffer, signal?: AbortSignal): Promise<GeoTIFF>
  export function fromBlob(blob: Blob | File, signal?: AbortSignal): Promise<GeoTIFF>
}
