import { useEffect, useRef, useState } from 'react'
import type { ComponentType } from 'react'
import { exportToCanvas, exportToSvg } from '@excalidraw/excalidraw'
import {
  DRAWING_MAX_BYTES,
  canonicalElements,
  cleanPreviewSvg,
  drawingLabelText,
  parseDrawingFiles,
  plainAppState,
  sameDrawingFiles,
  sceneFollowup,
  userSceneChanged,
} from '#/lib/drawing'
import type { DrawingFiles } from '#/lib/drawing'
import {
  browserDrawingSaveTransport,
  deliverDrawingSave,
} from '#/lib/drawing-keepalive'

type SaveState = 'saved' | 'saving' | 'error' | 'conflict' | 'too-big'

type CanvasProps = {
  elements: unknown[]
  appState: Record<string, unknown>
  files: DrawingFiles
  viewMode: boolean
  onScene: (
    elements: unknown[],
    appState: Record<string, unknown>,
    files: DrawingFiles,
  ) => void
}

export type DiagramEditorProps = {
  drawingId: string
  pageId: string
  onClose: () => void
  onPreview: (svg: string | null) => void
}

const SAVE_URL = '/api/drawings'
const PREVIEW_COMPACT_THRESHOLD = 400_000
const TOO_BIG_COPY =
  'This drawing is too big to save (over 2 MB). Remove or resize some images.'

function fallbackSvg(elements: unknown[]) {
  const label = drawingLabelText(elements)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="160"><text x="16" y="32">${label}</text></svg>`
}

async function renderCompactPreview(
  elements: unknown[],
  appState: Record<string, unknown>,
  files: DrawingFiles,
) {
  try {
    const canvas = await exportToCanvas({
      elements: elements as never,
      appState: appState as never,
      files: files as never,
      maxWidthOrHeight: 960,
    })
    if (canvas.width <= 0 || canvas.height <= 0) return null
    let dataUrl = canvas.toDataURL('image/webp', 0.82)
    if (!dataUrl || dataUrl.length > PREVIEW_COMPACT_THRESHOLD) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.8)
    }
    const wrapped = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${canvas.width} ${canvas.height}" width="${canvas.width}" height="${canvas.height}"><image href="${dataUrl}" width="${canvas.width}" height="${canvas.height}" /></svg>`
    return cleanPreviewSvg(wrapped)
  } catch {
    return null
  }
}

async function renderPreview(
  elements: unknown[],
  appState: Record<string, unknown>,
  files: DrawingFiles,
) {
  try {
    const svg = await exportToSvg({
      elements: elements as never,
      appState: appState as never,
      files: files as never,
      skipInliningFonts: true,
    })
    const cleaned = cleanPreviewSvg(svg.outerHTML)
    if (cleaned && cleaned.length <= PREVIEW_COMPACT_THRESHOLD) return cleaned
    const compact = await renderCompactPreview(elements, appState, files)
    if (compact && (!cleaned || compact.length < cleaned.length)) return compact
    return cleaned ?? cleanPreviewSvg(fallbackSvg(elements))
  } catch {
    return (
      (await renderCompactPreview(elements, appState, files)) ??
      cleanPreviewSvg(fallbackSvg(elements))
    )
  }
}

export function DiagramEditor({ drawingId, pageId, onClose, onPreview }: DiagramEditorProps) {
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [narrow, setNarrow] = useState(false)
  const [ready, setReady] = useState(false)
  const [Canvas, setCanvas] = useState<ComponentType<CanvasProps> | null>(null)
  const [initial, setInitial] = useState<{
    elements: unknown[]
    appState: Record<string, unknown>
    files: DrawingFiles
  } | null>(null)
  const elementsRef = useRef<unknown[]>([])
  const appStateRef = useRef<Record<string, unknown>>({})
  const filesRef = useRef<DrawingFiles>({})
  const versionRef = useRef(1)
  const savedCanon = useRef('')
  const savedFiles = useRef<DrawingFiles>({})
  const baselineElements = useRef<unknown[]>([])
  const baselineFiles = useRef<DrawingFiles>({})
  const baselineReady = useRef(false)
  const saveStateRef = useRef(saveState)
  saveStateRef.current = saveState
  const previewRef = useRef<string | null>(null)
  const dirtyRef = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const followSave = useRef<() => void>(() => {})
  const drawingIdRef = useRef(drawingId)
  const previewToken = useRef(0)

  const clearTimer = () => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
  }

  const payload = (via: 'autosave' | 'flush') => {
    const body: {
      drawingId: string
      version: number
      elements: unknown[]
      appState: Record<string, unknown>
      files: DrawingFiles
      via: 'autosave' | 'flush'
      previewSvg?: string
    } = {
      drawingId: drawingIdRef.current,
      version: versionRef.current,
      elements: elementsRef.current,
      appState: appStateRef.current,
      files: filesRef.current,
      via,
    }
    if (previewRef.current) {
      body.previewSvg = previewRef.current
      if (new TextEncoder().encode(JSON.stringify(body)).length > DRAWING_MAX_BYTES) {
        const fallback = cleanPreviewSvg(fallbackSvg(elementsRef.current))
        if (fallback) body.previewSvg = fallback
        else delete body.previewSvg
        if (new TextEncoder().encode(JSON.stringify(body)).length > DRAWING_MAX_BYTES) {
          delete body.previewSvg
        }
      }
    }
    return body
  }

  const queuePreview = () => {
    const token = previewToken.current + 1
    previewToken.current = token
    const elements = elementsRef.current
    const appState = appStateRef.current
    const files = filesRef.current
    void renderPreview(elements, appState, files).then((svg) => {
      if (token !== previewToken.current || !svg) return
      previewRef.current = svg
      onPreview(svg)
    })
  }

  const adopt = (elements: unknown[], files: DrawingFiles) => {
    baselineElements.current = elements
    baselineFiles.current = files
    savedCanon.current = canonicalElements(elements)
    savedFiles.current = files
    baselineReady.current = true
  }

  const applyResult = async (
    response: Response,
    sentElements: unknown[],
    sentFiles: DrawingFiles,
  ) => {
    if (response.status === 409) {
      dirtyRef.current = false
      setSaveState('conflict')
      return false
    }
    if (response.status === 413) {
      dirtyRef.current = true
      setSaveState('too-big')
      return false
    }
    if (!response.ok) {
      dirtyRef.current = true
      setSaveState('error')
      return false
    }
    const body = (await response.json()) as { version?: number }
    if (typeof body.version === 'number') versionRef.current = body.version
    const follow = sceneFollowup(sentElements, elementsRef.current)
    if (follow === 'save' || !sameDrawingFiles(sentFiles, filesRef.current)) {
      baselineElements.current = sentElements
      baselineFiles.current = sentFiles
      savedCanon.current = canonicalElements(sentElements)
      savedFiles.current = sentFiles
      followSave.current()
    } else if (follow === 'adopt') {
      adopt(elementsRef.current, filesRef.current)
      dirtyRef.current = false
      setSaveState('saved')
    } else {
      adopt(sentElements, sentFiles)
      dirtyRef.current = false
      setSaveState('saved')
    }
    if (previewRef.current) onPreview(previewRef.current)
    return true
  }

  const flushSave = async () => {
    clearTimer()
    if (saveStateRef.current === 'conflict') return false
    if (!dirtyRef.current) {
      return saveStateRef.current !== 'error' && saveStateRef.current !== 'too-big'
    }
    const sentElements = elementsRef.current
    const sentFiles = filesRef.current
    const body = JSON.stringify(payload('autosave'))
    dirtyRef.current = false
    setSaveState('saving')
    try {
      const response = await fetch(SAVE_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'include',
        body,
      })
      return await applyResult(response, sentElements, sentFiles)
    } catch {
      dirtyRef.current = true
      setSaveState('error')
      return false
    }
  }
  const flushSaveRef = useRef(flushSave)
  flushSaveRef.current = flushSave

  const schedule = () => {
    if (saveStateRef.current === 'conflict') return
    dirtyRef.current = true
    setSaveState('saving')
    clearTimer()
    timer.current = setTimeout(() => {
      void flushSaveRef.current()
    }, 800)
  }
  followSave.current = schedule

  useEffect(() => {
    const cancel = { current: false }
    void (async () => {
      const response = await fetch(
        `/api/drawings?drawingId=${encodeURIComponent(drawingId)}`,
        { credentials: 'include' },
      )
      if (cancel.current) return
      if (!response.ok) return
      const data = (await response.json()) as {
        pageId?: string
        version?: number
        elements?: unknown[]
        appState?: Record<string, unknown>
        files?: unknown
        previewSvg?: string | null
      }
      if (data.pageId !== pageId) return
      const elements = Array.isArray(data.elements) ? data.elements : []
      const appState = data.appState ?? {}
      const files = parseDrawingFiles(data.files) ?? {}
      elementsRef.current = elements
      appStateRef.current = appState
      filesRef.current = files
      versionRef.current = typeof data.version === 'number' ? data.version : 1
      savedCanon.current = ''
      savedFiles.current = {}
      baselineElements.current = []
      baselineFiles.current = {}
      baselineReady.current = false
      previewRef.current = typeof data.previewSvg === 'string' ? data.previewSvg : null
      setInitial({ elements, appState, files })
      setReady(true)
    })()
    return () => {
      cancel.current = true
    }
  }, [drawingId, pageId])

  useEffect(() => {
    if (!ready) return
    let cancelled = false
    void import('./WhiteboardCanvas').then((mod) => {
      if (!cancelled) setCanvas(() => mod.WhiteboardCanvas)
    })
    return () => {
      cancelled = true
    }
  }, [ready])

  useEffect(() => {
    return () => {
      if (!dirtyRef.current || saveStateRef.current === 'conflict') return
      clearTimer()
      const snapshot = payload('flush')
      dirtyRef.current = false
      versionRef.current += 1
      deliverDrawingSave(snapshot, browserDrawingSaveTransport())
    }
  }, [])

  useEffect(() => {
    const query = window.matchMedia('(max-width: 700px)')
    const apply = () => setNarrow(query.matches)
    apply()
    query.addEventListener('change', apply)
    return () => query.removeEventListener('change', apply)
  }, [])

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState !== 'hidden') return
      clearTimer()
      if (!dirtyRef.current || saveState === 'conflict') return
      const snapshot = payload('flush')
      dirtyRef.current = false
      versionRef.current += 1
      deliverDrawingSave(snapshot, browserDrawingSaveTransport())
    }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [saveState])

  const done = async () => {
    const token = previewToken.current + 1
    previewToken.current = token
    const svg = await renderPreview(
      elementsRef.current,
      appStateRef.current,
      filesRef.current,
    )
    if (svg && token === previewToken.current) {
      previewRef.current = svg
      onPreview(svg)
    }
    const next = canonicalElements(elementsRef.current)
    if (
      baselineReady.current &&
      (next !== savedCanon.current ||
        !sameDrawingFiles(savedFiles.current, filesRef.current))
    ) {
      dirtyRef.current = true
    }
    const ok = await flushSaveRef.current()
    if (ok) onClose()
  }

  return (
    <div className="diagram-screen" role="dialog" aria-label="Drawing">
      <div className="diagram-bar">
        <button type="button" onClick={() => void done()}>
          Done
        </button>
        <span className="save">
          {saveState === 'saving'
            ? 'Saving'
            : saveState === 'saved'
              ? 'Saved'
              : saveState === 'too-big'
                ? 'Not saved'
                : ''}
        </span>
      </div>
      {saveState === 'error' || saveState === 'too-big' ? (
        <div className="retry">
          <span className="retry-copy">
            {saveState === 'too-big' ? TOO_BIG_COPY : "Couldn't save."}
          </span>
          {saveState === 'too-big' ? null : (
            <button type="button" onClick={() => void flushSave()}>
              Retry
            </button>
          )}
        </div>
      ) : null}
      {saveState === 'conflict' ? (
        <div className="retry" role="alert">
          board changed, reload
          <button type="button" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      ) : null}
      <div className="board-canvas">
        {Canvas && initial ? (
          <Canvas
            key={drawingId}
            elements={initial.elements}
            appState={initial.appState}
            files={initial.files}
            viewMode={narrow}
            onScene={(elements, appState, files) => {
              elementsRef.current = elements
              appStateRef.current = plainAppState(appState)
              filesRef.current = files
              // The first scene is the restore, even if a click landed first.
              if (!baselineReady.current) {
                adopt(elements, files)
                return
              }
              // Auto-sized font measurement, a filled-in index, and an image status are not edits.
              // A status that belongs to an edit already in flight stays dirty.
              if (
                !userSceneChanged(baselineElements.current, elements) &&
                sameDrawingFiles(baselineFiles.current, files)
              ) {
                if (!dirtyRef.current) adopt(elements, files)
                return
              }
              const next = canonicalElements(elements)
              if (
                next === savedCanon.current &&
                sameDrawingFiles(savedFiles.current, files)
              ) {
                return
              }
              queuePreview()
              schedule()
            }}
          />
        ) : (
          <div className="diagram-spin-wrap">
            <div className="diagram-spin" role="status" aria-label="Loading drawing" />
          </div>
        )}
      </div>
    </div>
  )
}
