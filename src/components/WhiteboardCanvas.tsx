import { useRef } from 'react'
import { Excalidraw } from '@excalidraw/excalidraw'
import '@excalidraw/excalidraw/index.css'
import {
  canonicalElements,
  extractActiveFiles,
  hasPendingImage,
  plainAppState,
  sameDrawingFiles,
} from '#/lib/drawing'
import type { DrawingFiles } from '#/lib/drawing'

export function WhiteboardCanvas({
  elements,
  appState,
  files,
  viewMode,
  onScene,
}: {
  elements: unknown[]
  appState: Record<string, unknown>
  files: DrawingFiles
  viewMode: boolean
  onScene: (
    elements: unknown[],
    appState: Record<string, unknown>,
    files: DrawingFiles,
  ) => void
}) {
  const seen = useRef(false)
  const last = useRef('')
  const lastFiles = useRef<DrawingFiles>({})
  return (
    <div className="board-frame">
      <Excalidraw
        initialData={{
          elements: elements as never,
          appState: appState,
          files: files as never,
        }}
        viewModeEnabled={viewMode}
        UIOptions={{
          tools: { image: true },
          canvasActions: {
            export: false,
            loadScene: false,
            saveAsImage: true,
            saveToActiveFile: false,
          },
        }}
        onChange={(nextElements, nextState, nextFiles) => {
          const elementsJson = JSON.parse(JSON.stringify(nextElements)) as unknown[]
          const rawFiles = nextFiles as Record<string, unknown> | undefined
          const filesJson = extractActiveFiles(elementsJson, rawFiles)
          if (import.meta.env.DEV) {
            const sink = window as Window & {
              __atlasScene?: unknown[]
              __atlasFiles?: DrawingFiles
              __atlasEmitScene?: (elements: unknown[], nextFilesArg?: DrawingFiles) => void
            }
            sink.__atlasScene = elementsJson
            sink.__atlasFiles = filesJson
            sink.__atlasEmitScene = (measured, nextFilesArg) => {
              onScene(
                JSON.parse(JSON.stringify(measured)) as unknown[],
                plainAppState(nextState),
                nextFilesArg ?? filesJson,
              )
            }
          }
          const next = canonicalElements(elementsJson)
          if (!seen.current) {
            seen.current = true
            last.current = next
            lastFiles.current = filesJson
            onScene(elementsJson, plainAppState(nextState), filesJson)
            return
          }
          if (hasPendingImage(elementsJson, rawFiles)) return
          if (next === last.current && sameDrawingFiles(filesJson, lastFiles.current)) {
            return
          }
          last.current = next
          lastFiles.current = filesJson
          onScene(elementsJson, plainAppState(nextState), filesJson)
        }}
      />
    </div>
  )
}
