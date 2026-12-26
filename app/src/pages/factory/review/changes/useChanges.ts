import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ChangedFile } from '../../../../../../shared/index.ts'
import { buildEntries, type ChangeEntry } from './entries.ts'
import { parsePatch, type Patch } from './parse.ts'

export type PatchSource =
  | { state: 'loading' }
  | { state: 'missing' }
  | { state: 'failed'; retry: () => void }
  | { state: 'ready'; text: string }

export type ChangesInput = { files: readonly ChangedFile[]; patch: PatchSource; truncated: boolean; left?: number }

export type ChangesRequest = { key: string; align: 'start' | 'nearest'; focus: boolean }

export type ChangesState = {
  entries: readonly ChangeEntry[]
  total: number
  patch: PatchSource['state']
  retry: (() => void) | null
  cut: boolean
  whole: boolean
  active: string | null
  request: ChangesRequest | null
  isOpen: (entry: ChangeEntry) => boolean
  toggle: (key: string) => void
  setAll: (open: boolean) => void
  go: (key: string, options?: { open?: boolean }) => void
  setActive: (key: string) => void
}

const AT_ONCE = 100_000
const LONG_FILE = 400
export const MANY_FILES = 20

type Parsed = { text: string; truncated: boolean; patch: Patch }

function usePatch(source: PatchSource, truncated: boolean): Patch | null {
  const text = source.state === 'ready' ? source.text : null
  const small = useMemo(() => text != null && text.length <= AT_ONCE ? parsePatch(text, truncated) : null, [text, truncated])
  const [large, setLarge] = useState<Parsed | null>(null)
  useEffect(() => {
    if (text == null || text.length <= AT_ONCE) {
      setLarge(null)
      return
    }
    const timer = setTimeout(() => setLarge({ text, truncated, patch: parsePatch(text, truncated) }))
    return () => clearTimeout(timer)
  }, [text, truncated])
  return small ?? (large && large.text === text && large.truncated === truncated ? large.patch : null)
}

export function useChanges({ files, patch: source, truncated, left = 0 }: ChangesInput): ChangesState {
  const patch = usePatch(source, truncated)
  const entries = useMemo(() => buildEntries(files, patch, left), [files, patch, left])
  const total = useMemo(() => Math.max(entries.length, new Set(files.map(file => file.path)).size + left), [entries, files, left])
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(() => new Map())
  const [active, setActive] = useState<string | null>(null)
  const [request, setRequest] = useState<ChangesRequest | null>(null)

  const many = entries.length > MANY_FILES
  const isOpen = useCallback((entry: ChangeEntry) => folds.get(entry.key) ?? !(many || entry.lines + entry.hunks.length > LONG_FILE || entry.change === 'deleted'), [folds, many])
  const toggle = useCallback((key: string) => {
    const entry = entries.find(item => item.key === key)
    if (!entry) return
    setFolds(known => new Map(known).set(key, !isOpen(entry)))
    setActive(key)
    setRequest({ key, align: 'nearest', focus: false })
  }, [entries, isOpen])
  const setAll = useCallback((open: boolean) => setFolds(new Map(entries.map(entry => [entry.key, open]))), [entries])
  const go = useCallback((key: string, { open = false }: { open?: boolean } = {}) => {
    if (open) setFolds(known => new Map(known).set(key, true))
    setActive(key)
    setRequest({ key, align: 'start', focus: true })
  }, [])

  return {
    entries, total,
    patch: source.state === 'ready' && !patch ? 'loading' : source.state,
    retry: source.state === 'failed' ? source.retry : null,
    cut: patch?.cut ?? false,
    whole: !!patch && !patch.cut && entries.length === total && entries.every(entry => entry.whole),
    active, request, isOpen, toggle, setAll, go, setActive,
  }
}
