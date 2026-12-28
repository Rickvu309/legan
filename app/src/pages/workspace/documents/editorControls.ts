import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { BlockType } from '../../../../../shared/index.ts'
import type { MarkKey } from './richText.ts'

export type TextKind = 'p' | 'h1' | 'h2' | 'h3' | 'li' | 'ol' | 'check' | 'quote' | 'callout' | 'code'

export type EditorView = {
  kind: TextKind | null
  marks: Exclude<MarkKey, 'href'>[]
  link: boolean
  plain: boolean
  canUndo: boolean
  canRedo: boolean
}

type Commands = {
  mark(key: Exclude<MarkKey, 'href'>): void
  turn(kind: TextKind): void
  link(): void
  table(): void
  picture(): void
  undo(): void
  redo(): void
}

export type EditorControls = { view: EditorView; run: Commands }

type Source = Commands & { view(): EditorView; picked(): void }

export function kindName({ type, level }: { type: BlockType | 'cell'; level?: number }): TextKind | null {
  if (type === 'h') return `h${level === 1 || level === 3 ? level : 2}`
  return type === 'cell' || type === 'table' || type === 'picture' || type === 'issue' || type === 'doc' ? null : type
}

export const textKind = (kind: TextKind): { type: BlockType; level?: number } =>
  kind === 'h1' || kind === 'h2' || kind === 'h3' ? { type: 'h', level: Number(kind[1]) } : { type: kind }

export function useReportedControls(report: ((controls: EditorControls | null) => void) | undefined, source: Source, changed: unknown): void {
  const latest = useRef(source)
  const told = useRef('')
  const [run] = useState((): Commands => {
    const now = () => {
      latest.current.picked()
      return latest.current
    }
    return {
      mark: key => now().mark(key),
      turn: kind => now().turn(kind),
      link: () => now().link(),
      table: () => now().table(),
      picture: () => now().picture(),
      undo: () => now().undo(),
      redo: () => now().redo(),
    }
  })
  useLayoutEffect(() => { latest.current = source })
  useEffect(() => {
    if (!report) return undefined
    const tell = () => {
      const view = latest.current.view()
      const text = JSON.stringify(view)
      if (text === told.current) return
      told.current = text
      report({ view, run })
    }
    const read = () => {
      latest.current.picked()
      tell()
    }
    read()
    document.addEventListener('selectionchange', read)
    return () => document.removeEventListener('selectionchange', read)
  }, [report, run, changed])
  useEffect(() => () => {
    told.current = ''
    report?.(null)
  }, [report])
}
