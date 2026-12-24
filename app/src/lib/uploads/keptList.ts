import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import type { IssueFile } from '../../../../shared/index.ts'
import { saveDraft, useDraft } from '../drafts.ts'
import { getState } from '../store.ts'
import { fileGone } from './fileGone.ts'
import { useUploads } from './uploads.ts'

type DraftKey = Parameters<typeof saveDraft>[0]
type Uploads = ReturnType<typeof useUploads>
type Upload = Uploads['files'][number]
type Saved = Omit<Upload, 'progress'>

const UNFINISHED = 'Didn’t finish uploading. Attach it again.'
const GONE = 'No longer in Legan. Attach it again.'

export const filesKey = (draft: DraftKey): DraftKey => `${draft}:files:unsent`

let progress: ReadonlyMap<string, number> = new Map()
const movedTo = new Map<string, DraftKey>()
let seen: Set<string> = new Set()
const listeners = new Set<() => void>()
const listen = (fn: () => void) => {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

function track(files: readonly Upload[], before: readonly Upload[]): void {
  const next = new Map(progress)
  for (const file of before) next.delete(file.key)
  for (const file of files) {
    if (file.state === 'uploading') next.set(file.key, file.progress)
    else seen.add(file.key)
  }
  for (const file of before) if (!next.has(file.key)) movedTo.delete(file.key)
  progress = next
  for (const fn of listeners) fn()
}

function readKept(saved: string): Saved[] {
  try {
    const list: unknown = JSON.parse(saved || '[]')
    return Array.isArray(list) ? list.filter(file => typeof file?.key === 'string' && typeof file.name === 'string' && (file.state !== 'ready' || typeof file.fileId === 'string')) : []
  } catch {
    return []
  }
}

const shown = (saved: string, going: ReadonlyMap<string, number>): Upload[] => readKept(saved).map(file => {
  const at = going.get(file.key)
  if (file.state !== 'uploading' || at !== undefined) return { ...file, progress: at ?? 0 }
  return { ...file, state: 'failed', progress: 0, error: UNFINISHED }
})

export function changeFiles(at: DraftKey, fn: (list: Upload[]) => Upload[], file?: string): void {
  const key = movedTo.get(file ?? '') ?? at
  const saved = getState().composerDrafts?.[key] ?? ''
  const before = shown(saved, progress)
  const files = fn(before)
  track(files, before)
  const next = files.length ? JSON.stringify(files.map(({ progress: _progress, ...file }) => file)) : ''
  if (next !== saved) saveDraft(key, next)
}

export function moveFiles(from: DraftKey, to: DraftKey): void {
  if (from === to) return
  const files = shown(getState().composerDrafts?.[from] ?? '', progress)
  changeFiles(from, () => [])
  for (const file of files) if (file.state === 'uploading') movedTo.set(file.key, to)
  changeFiles(to, () => files)
}

export async function nameGone(key: DraftKey, saved: string): Promise<void> {
  const unseen = readKept(saved).filter(file => file.state === 'ready' && !seen.has(file.key))
  for (const file of unseen) seen.add(file.key)
  await Promise.all(unseen.map(async file => {
    if (await fileGone(file.fileId!)) changeFiles(key, list => list.map(f => (f.key === file.key ? { ...f, state: 'failed', error: GONE } : f)))
  }))
}

export function useKeptUploads(draft: DraftKey): Uploads & { moveTo: (draft: DraftKey) => void } {
  const key = filesKey(draft)
  const [saved] = useDraft(key)
  const now = useSyncExternalStore(listen, () => JSON.stringify(shown(saved, progress)))
  const files = useMemo(() => JSON.parse(now) as Upload[], [now])
  const checked = useSyncExternalStore(listen, () => seen)
  useEffect(() => { void nameGone(key, saved) }, [key, saved, checked])
  const uploads = useUploads({ kept: { files, change: (fn, file) => changeFiles(key, fn, file) } })
  const moveTo = useCallback((next: DraftKey) => moveFiles(key, filesKey(next)), [key])
  return { ...uploads, moveTo }
}

export function putBackFiles(draft: DraftKey, files: readonly IssueFile[]): void {
  changeFiles(filesKey(draft), list => [
    ...files.filter(file => !list.some(f => f.fileId === file.fileId)).map((file): Upload => ({ ...file, key: file.fileId, state: 'ready', progress: 0 })),
    ...list,
  ])
}

export const savedFiles = (saved: string): IssueFile[] => shown(saved, progress).filter(f => f.state === 'ready') as unknown as IssueFile[]

export function forgetProgress(): void {
  progress = new Map()
  seen = new Set()
  movedTo.clear()
  for (const fn of listeners) fn()
}
