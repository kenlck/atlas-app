import type { Json } from './body-text'

export const DRAWING_MAX_BYTES = 2 * 1024 * 1024
export const BOARD_CONFLICT = 'board changed, reload'
export const WHITEBOARD_PLACEHOLDER = 'Whiteboard, open in Atlas to view'

export type DrawingFile = {
  id: string
  mimeType: string
  dataURL: string
  created: number
  lastRetrieved?: number
  version?: number
}

export type DrawingFiles = Record<string, DrawingFile>

export type DrawingScene = {
  elements: Json[]
  appState: { [key: string]: Json }
  files: DrawingFiles
}

export const emptyScene: DrawingScene = { elements: [], appState: {}, files: {} }

const RASTER_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/x-icon',
  'image/avif',
  'image/jfif',
])

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  ...RASTER_IMAGE_MIME_TYPES,
  'image/svg+xml',
])

const FORBIDDEN_FILE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const BASE64_BODY = /^[A-Za-z0-9+/=]+$/

function decodeBase64Utf8(payload: string): string | null {
  if (!payload || !BASE64_BODY.test(payload)) return null
  try {
    const binary = atob(payload)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i)
    }
    return new TextDecoder().decode(bytes)
  } catch {
    return null
  }
}

function isSafeSvgMarkup(raw: string): boolean {
  const svg = raw.trim().replace(/^\s*<\?xml[^?]*\?>\s*/i, '')
  if (!svg || svg.length > DRAWING_MAX_BYTES) return false
  if (/<!DOCTYPE|<!ENTITY/i.test(svg)) return false
  if (!/^<svg\b/i.test(svg) || !/<\/svg>\s*$/i.test(svg)) return false
  const masked = maskRasterImageHrefs(svg)
  if (
    /<script\b|<iframe\b|<object\b|<embed\b|[\s/]on[a-z]+\s*=|javascript:/i.test(
      masked.text,
    )
  ) {
    return false
  }
  return true
}

function isValidImageDataUrl(dataURL: string, mimeType: string): boolean {
  if (mimeType === 'image/svg+xml') {
    const base64Prefix = 'data:image/svg+xml;base64,'
    if (dataURL.startsWith(base64Prefix)) {
      const decoded = decodeBase64Utf8(dataURL.slice(base64Prefix.length))
      return decoded !== null && isSafeSvgMarkup(decoded)
    }
    const utf8Match = /^data:image\/svg\+xml;charset=utf-8,/i.exec(dataURL)
    if (utf8Match) {
      try {
        const decoded = decodeURIComponent(dataURL.slice(utf8Match[0].length))
        return isSafeSvgMarkup(decoded)
      } catch {
        return false
      }
    }
    return false
  }
  if (!RASTER_IMAGE_MIME_TYPES.has(mimeType)) return false
  const prefix = `data:${mimeType};base64,`
  if (!dataURL.startsWith(prefix)) return false
  const payload = dataURL.slice(prefix.length)
  return payload.length > 0 && BASE64_BODY.test(payload)
}

export function parseDrawingFiles(value: unknown): DrawingFiles | null {
  if (value == null) return {}
  if (typeof value !== 'object' || Array.isArray(value)) return null
  const out: DrawingFiles = {}
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!key || key.length > 256 || FORBIDDEN_FILE_KEYS.has(key)) return null
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const entry = raw as Record<string, unknown>
    if (entry.id !== key) return null
    if (
      typeof entry.mimeType !== 'string' ||
      !ALLOWED_IMAGE_MIME_TYPES.has(entry.mimeType)
    ) {
      return null
    }
    if (
      typeof entry.dataURL !== 'string' ||
      !isValidImageDataUrl(entry.dataURL, entry.mimeType)
    ) {
      return null
    }
    if (typeof entry.created !== 'number' || !Number.isFinite(entry.created)) {
      return null
    }
    if (
      entry.lastRetrieved !== undefined &&
      (typeof entry.lastRetrieved !== 'number' ||
        !Number.isFinite(entry.lastRetrieved))
    ) {
      return null
    }
    if (
      entry.version !== undefined &&
      (typeof entry.version !== 'number' || !Number.isFinite(entry.version))
    ) {
      return null
    }
    const file: DrawingFile = {
      id: key,
      mimeType: entry.mimeType,
      dataURL: entry.dataURL,
      created: entry.created,
    }
    if (entry.lastRetrieved !== undefined) file.lastRetrieved = entry.lastRetrieved
    if (entry.version !== undefined) file.version = entry.version
    out[key] = file
  }
  return out
}

function referencedFileIds(elements: unknown[]): Set<string> {
  const ids = new Set<string>()
  for (const element of elements) {
    const record = elementRecord(element)
    if (!record || record.isDeleted === true || record.type !== 'image') continue
    if (typeof record.fileId === 'string' && record.fileId.length > 0) {
      ids.add(record.fileId)
    }
  }
  return ids
}

export function activeDrawingFiles(
  elements: unknown[],
  files: DrawingFiles,
): DrawingFiles {
  const ids = referencedFileIds(elements)
  if (ids.size === 0) return {}
  const out: DrawingFiles = {}
  for (const id of ids) {
    if (Object.prototype.hasOwnProperty.call(files, id)) {
      out[id] = files[id]
    }
  }
  return out
}

// Fast client-side extraction for onChange without re-scanning base64 bodies.
export function extractActiveFiles(
  elements: unknown[],
  files: Record<string, unknown> | undefined,
): DrawingFiles {
  if (!files) return {}
  const ids = referencedFileIds(elements)
  if (ids.size === 0) return {}
  const out: DrawingFiles = {}
  for (const id of ids) {
    if (FORBIDDEN_FILE_KEYS.has(id)) continue
    if (!Object.prototype.hasOwnProperty.call(files, id)) continue
    const raw = files[id]
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const entry = raw as Record<string, unknown>
    if (
      typeof entry.id !== 'string' ||
      typeof entry.mimeType !== 'string' ||
      typeof entry.dataURL !== 'string' ||
      typeof entry.created !== 'number'
    ) {
      continue
    }
    const file: DrawingFile = {
      id: entry.id,
      mimeType: entry.mimeType,
      dataURL: entry.dataURL,
      created: entry.created,
    }
    if (typeof entry.lastRetrieved === 'number') {
      file.lastRetrieved = entry.lastRetrieved
    }
    if (typeof entry.version === 'number') {
      file.version = entry.version
    }
    out[id] = file
  }
  return out
}

export function hasPendingImage(
  elements: unknown[],
  files: Record<string, unknown> | undefined,
): boolean {
  for (const element of elements) {
    const record = elementRecord(element)
    if (!record || record.isDeleted === true || record.type !== 'image') continue
    const fileId = typeof record.fileId === 'string' ? record.fileId : ''
    if (!fileId || !files || !Object.prototype.hasOwnProperty.call(files, fileId)) {
      return true
    }
  }
  return false
}

export function sameDrawingFiles(a: DrawingFiles, b: DrawingFiles): boolean {
  const aKeys = Object.keys(a)
  const bKeys = Object.keys(b)
  if (aKeys.length !== bKeys.length) return false
  for (const key of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false
    const left = a[key]
    const right = b[key]
    if (
      left.id !== right.id ||
      left.mimeType !== right.mimeType ||
      left.dataURL !== right.dataURL
    ) {
      return false
    }
  }
  return true
}

export function drawingLabelText(elements: unknown[]) {
  const parts: string[] = []
  for (const element of elements) {
    if (!element || typeof element !== 'object') continue
    const record = element as Record<string, unknown>
    if (record.isDeleted === true) continue
    if (record.type !== 'text') continue
    const text = typeof record.text === 'string' ? record.text.trim() : ''
    if (text) parts.push(text)
  }
  return parts.join('\n')
}

export function plainAppState(value: unknown): { [key: string]: Json } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const copy: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (key === 'collaborators' || typeof item === 'function') continue
    copy[key] = item
  }
  try {
    const parsed = JSON.parse(JSON.stringify(copy)) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      return {}
    return parsed as { [key: string]: Json }
  } catch {
    return {}
  }
}

export function plainElements(value: unknown): Json[] | null {
  if (!Array.isArray(value)) return null
  try {
    const parsed = JSON.parse(JSON.stringify(value)) as unknown
    return Array.isArray(parsed) ? (parsed as Json[]) : null
  } catch {
    return null
  }
}

export function parseWhiteboardElements(value: unknown): Json[] | null {
  const parsed = plainElements(value)
  if (!parsed) return null
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null
    const record = item as Record<string, unknown>
    if (typeof record.type !== 'string' || record.type.trim().length === 0) {
      return null
    }
    if (
      record.id !== undefined &&
      (typeof record.id !== 'string' || record.id.trim().length === 0)
    ) {
      return null
    }
  }
  return parsed
}

export function sceneFromStored(value: unknown): DrawingScene {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return emptyScene
  const record = value as Record<string, unknown>
  return {
    elements: Array.isArray(record.elements) ? (record.elements as Json[]) : [],
    appState: plainAppState(record.appState),
    files: parseDrawingFiles(record.files) ?? {},
  }
}

// Validates embedded image files and ensures active image elements reference a file.
export function sceneRejection(input: {
  files: unknown
  elements: unknown[]
}): 'files' | 'image' | null {
  const files = parseDrawingFiles(input.files)
  if (!files) return 'files'
  if (hasPendingImage(input.elements, files)) return 'image'
  return null
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue)
  if (!value || typeof value !== 'object') return value
  const copy = { ...(value as Record<string, unknown>) }
  delete copy.version
  delete copy.versionNonce
  delete copy.updated
  delete copy.seed
  const sorted: Record<string, unknown> = {}
  for (const key of Object.keys(copy).sort())
    sorted[key] = stableValue(copy[key])
  return sorted
}

export function canonicalElements(elements: unknown[]) {
  return JSON.stringify(stableValue(elements))
}

function elementRecord(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

// Font measurement on auto-sized text, a filled-in index, and an image file
// finishing its load are Excalidraw's own work. A person did not edit the scene.
// Wrapped `text` is the lines that fit the box. `originalText` is what was typed.
// Fixed-width text keeps its box, so a side-handle drag still counts.
function textWords(record: Record<string, unknown>) {
  if (typeof record.originalText === 'string') return record.originalText
  if (typeof record.text === 'string') return record.text
  return undefined
}

function comparableElement(
  value: unknown,
  dropIndex: boolean,
  dropTextMetrics: boolean,
) {
  const record = elementRecord(value)
  if (!record) return value
  const copy: Record<string, unknown> = { ...record }
  if (dropIndex) delete copy.index
  if (copy.type === 'text') {
    const words = textWords(copy)
    delete copy.text
    if (words === undefined) delete copy.originalText
    else copy.originalText = words
    if (dropTextMetrics) {
      delete copy.width
      delete copy.height
      delete copy.baseline
      delete copy.lineHeight
    }
  }
  if (copy.type === 'image') delete copy.status
  return stableValue(copy)
}

function fontMeasuredText(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
) {
  if (!before || !after) return false
  if (before.type !== 'text' || after.type !== 'text') return false
  return before.autoResize !== false && after.autoResize !== false
}

export function userSceneChanged(previous: unknown[], next: unknown[]) {
  if (previous.length !== next.length) return true
  for (let i = 0; i < previous.length; i += 1) {
    const before = elementRecord(previous[i])
    const after = elementRecord(next[i])
    const indexFilled =
      !!before &&
      !!after &&
      (before.index === undefined || before.index === null) &&
      after.index !== undefined &&
      after.index !== null
    const dropTextMetrics = fontMeasuredText(before, after)
    const beforeComparable = comparableElement(previous[i], indexFilled, dropTextMetrics)
    const afterComparable = comparableElement(next[i], indexFilled, dropTextMetrics)
    if (JSON.stringify(beforeComparable) !== JSON.stringify(afterComparable)) {
      return true
    }
  }
  return false
}

function imageStatusMoved(previous: unknown[], next: unknown[]) {
  const statuses = new Map<string, unknown>()
  for (const element of previous) {
    const record = elementRecord(element)
    if (record?.type === 'image' && typeof record.id === 'string')
      statuses.set(record.id, record.status ?? null)
  }
  for (const element of next) {
    const record = elementRecord(element)
    if (record?.type !== 'image' || typeof record.id !== 'string') continue
    if (!statuses.has(record.id)) continue
    if ((record.status ?? null) !== statuses.get(record.id)) return true
  }
  return false
}

// After a save leaves the browser, a later image status is still that edit.
// A font measurement that landed in the same gap is not.
export function sceneFollowup(sent: unknown[], current: unknown[]) {
  if (canonicalElements(sent) === canonicalElements(current)) return 'same' as const
  if (userSceneChanged(sent, current) || imageStatusMoved(sent, current))
    return 'save' as const
  return 'adopt' as const
}

export function sceneChanged(stored: unknown[], incoming: unknown[]) {
  return canonicalElements(stored) !== canonicalElements(incoming)
}

function uniqueSentinel(source: string): string {
  let token = '__ATLAS_IMG_DATA_'
  while (source.includes(token)) token += 'X'
  return token
}

function maskRasterImageHrefs(svg: string): {
  text: string
  tokens: Array<[string, string]>
} {
  const sentinel = uniqueSentinel(svg)
  const tokens: Array<[string, string]> = []
  const text = svg.replace(
    /(\s(?:href|xlink:href)\s*=\s*)(?:"(data:image\/(?:png|jpeg|gif|webp|bmp|x-icon|avif|jfif);base64,[A-Za-z0-9+/=]+)"|'(data:image\/(?:png|jpeg|gif|webp|bmp|x-icon|avif|jfif);base64,[A-Za-z0-9+/=]+)')/gi,
    (match, prefix: string, dq?: string, sq?: string) => {
      const url = dq ?? sq ?? ''
      const quote = dq !== undefined ? '"' : "'"
      const mime = url.slice(5, url.indexOf(';')).toLowerCase()
      if (!isValidImageDataUrl(url, mime)) return match
      const placeholder = `${sentinel}${tokens.length}__`
      tokens.push([placeholder, `${prefix}${quote}${url}${quote}`])
      return placeholder
    },
  )
  return { text, tokens }
}

function maskSafeImageHrefs(svg: string): {
  text: string
  tokens: Array<[string, string]>
  unsafe: boolean
} {
  const sentinel = uniqueSentinel(svg)
  const tokens: Array<[string, string]> = []
  let unsafe = false
  const text = svg.replace(
    /(\s(?:href|xlink:href)\s*=\s*)(?:"(data:image\/[^"]+)"|'(data:image\/[^']+)')/gi,
    (match, prefix: string, dq?: string, sq?: string) => {
      const url = dq ?? sq ?? ''
      const quote = dq !== undefined ? '"' : "'"
      const sep = url.search(/[;,]/)
      const mime = sep > 5 ? url.slice(5, sep).toLowerCase() : ''
      if (mime === 'image/svg+xml') {
        if (!isValidImageDataUrl(url, mime)) {
          unsafe = true
          return match
        }
        const placeholder = `${sentinel}${tokens.length}__`
        tokens.push([placeholder, `${prefix}${quote}${url}${quote}`])
        return placeholder
      }
      if (isValidImageDataUrl(url, mime)) {
        const placeholder = `${sentinel}${tokens.length}__`
        tokens.push([placeholder, `${prefix}${quote}${url}${quote}`])
        return placeholder
      }
      return match
    },
  )
  return { text, tokens, unsafe }
}

// Stored previews are SVG text on the drawing row. Scripts and handlers are removed.
export function cleanPreviewSvg(value: unknown): string | null {
  if (typeof value !== 'string') return null
  let svg = value.trim().replace(/^\s*<\?xml[^?]*\?>\s*/i, '')
  if (!svg || svg.length > DRAWING_MAX_BYTES) return null
  if (/<!DOCTYPE|<!ENTITY/i.test(svg)) return null
  if (!/^<svg\b/i.test(svg) || !/<\/svg>\s*$/i.test(svg)) return null
  const masked = maskSafeImageHrefs(svg)
  if (masked.unsafe) return null
  svg = masked.text
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, '')
    .replace(/<embed\b[^>]*\/?>/gi, '')
    .replace(/[\s/]on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, (match) =>
      match.startsWith('/') ? '/' : '',
    )
    .replace(
      /\s(?:href|xlink:href)\s*=\s*("\s*javascript:[^"]*"|'\s*javascript:[^']*'|javascript:[^\s>]+)/gi,
      '',
    )
    .replace(/javascript:/gi, '')
  if (/<script\b|[\s/]on[a-z]+\s*=|javascript:/i.test(svg)) return null
  for (const [placeholder, original] of masked.tokens) {
    svg = svg.replace(placeholder, () => original)
  }
  if (!/^<svg\b/i.test(svg) || !/<\/svg>\s*$/i.test(svg)) return null
  return svg
}
