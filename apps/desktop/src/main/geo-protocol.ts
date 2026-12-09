import { protocol } from 'electron'
import { randomBytes } from 'node:crypto'
import { createReadStream, statSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, isAbsolute, relative, resolve } from 'node:path'

export const OBLIQUE_PROTOCOL_SCHEME = 'bimvz-oblique'

const tokenToRoot = new Map<string, string>()
const rootKeyToToken = new Map<string, string>()

const MIME_BY_EXT: Record<string, string> = {
  '.json': 'application/json; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.b3dm': 'application/octet-stream',
  '.i3dm': 'application/octet-stream',
  '.pnts': 'application/octet-stream',
  '.cmpt': 'application/octet-stream',
  '.bin': 'application/octet-stream',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.obj': 'text/plain; charset=utf-8',
  '.mtl': 'text/plain; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ktx2': 'image/ktx2',
  '.xml': 'application/xml; charset=utf-8',
  '.prj': 'text/plain; charset=utf-8',
  '.tfw': 'text/plain; charset=utf-8',
  '.jgw': 'text/plain; charset=utf-8',
  '.pgw': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
}

function rootLookupKey(absPath: string): string {
  const normalized = resolve(absPath)
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

export function isPathInsideRoot(rootDir: string, candidatePath: string): boolean {
  const rootNorm = rootLookupKey(rootDir)
  const candNorm = rootLookupKey(candidatePath)
  const rel = relative(rootNorm, candNorm)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/**
 * 必须在 app.whenReady() 之前调用：注册特权流式协议，
 * 支持 Fetch API、CORS、HTTP Range 206 流式读取（支撑几十 GB GeoTIFF / 3D Tiles）。
 */
export function registerObliqueProtocolScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: OBLIQUE_PROTOCOL_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true,
      },
    },
  ])
}

/**
 * 授权一个本地根目录加入内存白名单（同一目录复用同一 token），
 * 仅白名单目录及其子路径可通过 bimvz-oblique:// 访问。
 */
export function authorizeObliqueRoot(rootDir: string): { token: string; rootDir: string } {
  const absRoot = resolve(rootDir)
  let info
  try {
    info = statSync(absRoot)
  } catch {
    throw new Error(`目录不存在或无法访问：${absRoot}`)
  }
  if (!info.isDirectory()) {
    throw new Error(`授权路径不是有效目录：${absRoot}`)
  }

  const key = rootLookupKey(absRoot)
  const existing = rootKeyToToken.get(key)
  if (existing) {
    return { token: existing, rootDir: tokenToRoot.get(existing) ?? absRoot }
  }

  const token = randomBytes(8).toString('hex')
  tokenToRoot.set(token, absRoot)
  rootKeyToToken.set(key, token)
  return { token, rootDir: absRoot }
}

/**
 * 构造可供 3d-tiles-renderer / geotiff / OBJLoader 直接使用的自定义协议 URL。
 * 格式：bimvz-oblique://root/<token>/<encoded-relative-path>
 */
export function buildObliqueUrl(token: string, relativePath: string): string {
  const cleaned = relativePath.replace(/\\/g, '/').replace(/^\/+/, '')
  const encoded = cleaned
    .split('/')
    .filter((seg) => seg.length > 0)
    .map((seg) => encodeURIComponent(seg))
    .join('/')
  return `${OBLIQUE_PROTOCOL_SCHEME}://root/${token}/${encoded}`
}

function getMimeType(filePath: string): string {
  const ext = extname(filePath).toLowerCase()
  return MIME_BY_EXT[ext] ?? 'application/octet-stream'
}

interface ParsedRange {
  valid: boolean
  start: number
  end: number
}

function parseSingleByteRange(rangeHeader: string, totalSize: number): ParsedRange {
  if (totalSize <= 0) return { valid: false, start: 0, end: 0 }
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
  if (!match) return { valid: false, start: 0, end: 0 }

  const startStr = match[1]
  const endStr = match[2]
  if (!startStr && !endStr) return { valid: false, start: 0, end: 0 }

  // 尾字节形式：bytes=-500
  if (!startStr && endStr) {
    const suffix = Number.parseInt(endStr, 10)
    if (!Number.isFinite(suffix) || suffix <= 0) return { valid: false, start: 0, end: 0 }
    const start = Math.max(0, totalSize - suffix)
    return { valid: true, start, end: totalSize - 1 }
  }

  const start = Number.parseInt(startStr, 10)
  if (!Number.isFinite(start) || start < 0 || start >= totalSize) {
    return { valid: false, start: 0, end: 0 }
  }

  if (!endStr) {
    return { valid: true, start, end: totalSize - 1 }
  }

  const rawEnd = Number.parseInt(endStr, 10)
  if (!Number.isFinite(rawEnd) || rawEnd < start) {
    return { valid: false, start: 0, end: 0 }
  }

  return { valid: true, start, end: Math.min(rawEnd, totalSize - 1) }
}

function fileStreamToWebReadable(
  filePath: string,
  options?: { start?: number; end?: number },
): ReadableStream<Uint8Array> {
  const nodeStream = createReadStream(filePath, options)
  return new ReadableStream<Uint8Array>({
    start(controller) {
      nodeStream.on('data', (chunk: string | Buffer) => {
        try {
          const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
          controller.enqueue(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength))
        } catch {
          nodeStream.destroy()
        }
      })
      nodeStream.on('end', () => {
        try {
          controller.close()
        } catch {
          // stream already closed/canceled
        }
      })
      nodeStream.on('error', (err) => {
        try {
          controller.error(err)
        } catch {
          // ignore
        }
      })
    },
    cancel() {
      nodeStream.destroy()
    },
  })
}

function corsHeaders(extra?: Record<string, string>): Headers {
  const headers = new Headers({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range, Content-Type',
    'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
    ...extra,
  })
  return headers
}

/**
 * 在 app.whenReady() 之后调用：挂载 bimvz-oblique:// 安全流式处理器。
 */
export function registerObliqueProtocolHandler(): void {
  protocol.handle(OBLIQUE_PROTOCOL_SCHEME, async (request) => {
    const method = request.method.toUpperCase()
    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() })
    }
    if (method !== 'GET' && method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405, headers: corsHeaders() })
    }

    let url: URL
    try {
      url = new URL(request.url)
    } catch {
      return new Response('Invalid URL', { status: 400, headers: corsHeaders() })
    }

    const rawSegments = url.pathname.split('/').filter((s) => s.length > 0)
    let rootDir: string | undefined
    let pathSegments: string[]

    if (url.hostname === 'root') {
      if (rawSegments.length < 2) {
        return new Response('Invalid Path', { status: 400, headers: corsHeaders() })
      }
      const token = rawSegments[0]
      rootDir = tokenToRoot.get(token)
      if (!rootDir) {
        return new Response('Unauthorized Root Token', { status: 403, headers: corsHeaders() })
      }
      pathSegments = rawSegments.slice(1)
    } else if (url.hostname === 'renderer') {
      if (rawSegments.length < 1) {
        return new Response('Invalid Path', { status: 400, headers: corsHeaders() })
      }
      rootDir = resolve(__dirname, '../renderer')
      pathSegments = rawSegments
    } else {
      return new Response('Forbidden Host', { status: 403, headers: corsHeaders() })
    }

    const decodedSegments: string[] = []
    for (const rawSeg of pathSegments) {
      let seg: string
      try {
        seg = decodeURIComponent(rawSeg)
      } catch {
        return new Response('Malformed Path Encoding', { status: 400, headers: corsHeaders() })
      }
      if (seg.includes('\0')) {
        return new Response('Invalid Path Character', { status: 400, headers: corsHeaders() })
      }
      decodedSegments.push(seg)
    }

    const absFile = resolve(rootDir, ...decodedSegments)
    if (!isPathInsideRoot(rootDir, absFile)) {
      return new Response('Path Traversal Forbidden', { status: 403, headers: corsHeaders() })
    }

    let fileStat
    try {
      fileStat = await stat(absFile)
    } catch {
      return new Response('File Not Found', { status: 404, headers: corsHeaders() })
    }
    if (!fileStat.isFile()) {
      return new Response('Forbidden Target', { status: 403, headers: corsHeaders() })
    }

    const totalSize = fileStat.size
    const contentType = getMimeType(absFile)
    const rangeHeader = request.headers.get('range')

    if (rangeHeader) {
      const parsed = parseSingleByteRange(rangeHeader, totalSize)
      if (!parsed.valid) {
        return new Response('Range Not Satisfiable', {
          status: 416,
          headers: corsHeaders({
            'Content-Range': `bytes */${totalSize}`,
            'Accept-Ranges': 'bytes',
          }),
        })
      }

      const chunkLen = parsed.end - parsed.start + 1
      const headers = corsHeaders({
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${parsed.start}-${parsed.end}/${totalSize}`,
        'Content-Length': String(chunkLen),
      })

      if (method === 'HEAD') {
        return new Response(null, { status: 206, headers })
      }

      return new Response(fileStreamToWebReadable(absFile, { start: parsed.start, end: parsed.end }), {
        status: 206,
        headers,
      })
    }

    const headers = corsHeaders({
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(totalSize),
    })

    if (method === 'HEAD') {
      return new Response(null, { status: 200, headers })
    }

    return new Response(fileStreamToWebReadable(absFile), {
      status: 200,
      headers,
    })
  })
}
