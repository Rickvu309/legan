import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { getState } from '../../lib/store.ts'
import type { DraftKey } from './drafts.ts'
import { saveDraft, useDraft } from './drafts.ts'
import { useUploads } from '../../lib/uploads/uploads.ts'
import { fileGone } from './sentFiles.ts'
import type { IssueFile } from '../../../../shared/index.ts'

type Uploads = ReturnType<typeof useUploads>
type Upload = Uploads['files'][number]
type Saved = Omit<Upload, 'progress'>

const UNFINISHED = 'Didn’t finish uploading. Attach it again.'
const GONE = 'No longer in Legan. Attach it again.'

export const filesKey = (draft: DraftKey): DraftKey => `${draft}:files:unsent`

let progress: ReadonlyMap<string, number> = new Map()
const seen = new Set<string>()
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

function change(key: DraftKey, fn: (list: Upload[]) => Upload[]): void {
  const saved = getState().composerDrafts?.[key] ?? ''
  const before = shown(saved, progress)
  const files = fn(before)
  track(files, before)
  const next = files.length ? JSON.stringify(files.map(({ progress: _progress, ...file }) => file)) : ''
  if (next !== saved) saveDraft(key, next)
}

export function useKeptUploads(draft: DraftKey): Uploads {
  const key = filesKey(draft)
  const [saved] = useDraft(key)
  const going = useSyncExternalStore(listen, () => progress)
  const files = useMemo(() => shown(saved, going), [saved, going])
  useEffect(() => {
    for (const file of readKept(saved)) {
      if (file.state !== 'ready' || seen.has(file.key)) continue
      seen.add(file.key)
      void fileGone(file.fileId!).then(gone => { if (gone) change(key, list => list.map(f => (f.key === file.key ? { ...f, state: 'failed', error: GONE } : f))) })
    }
  }, [key, saved, going])
  return useUploads({ kept: { files, change: fn => change(key, fn) } })
}

export function putBackFiles(draft: DraftKey, files: readonly IssueFile[]): void {
  change(filesKey(draft), list => [
    ...files.filter(file => !list.some(f => f.fileId === file.fileId)).map((file): Upload => ({ ...file, key: file.fileId, state: 'ready', progress: 0 })),
    ...list,
  ])
}

export const savedFiles = (saved: string): IssueFile[] => shown(saved, progress).filter(f => f.state === 'ready') as unknown as IssueFile[]

export function forgetProgress(): void {
  progress = new Map()
  seen.clear()
  for (const fn of listeners) fn()
}
