import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import type { IssueFile } from '../../../../shared/index.ts'
import { saveDraft, useDraft } from '../drafts.ts'
import { getState } from '../store.ts'
import { fileGone } from './fileGone.ts'
import { createTakenAway } from './takenAway.ts'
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
const cameFrom = new Map<string, DraftKey[]>()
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

const unstored = new Map<DraftKey, string>()
const holds = (name: string | null, stored: string | null, key: DraftKey, text: string): boolean => !!name?.endsWith(`.composerDrafts.${key}`) && !!stored?.includes(JSON.stringify(text))

function isStored(key: DraftKey, text: string): boolean {
  try {
    return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).some(name => name && holds(name, localStorage.getItem(name), key, text))
  } catch {
    return false
  }
}

globalThis.addEventListener?.('storage', ({ key: name, oldValue }) => {
  for (const [key, text] of unstored) if (holds(name, oldValue, key, text)) unstored.delete(key)
})

function save(key: DraftKey, files: readonly Saved[]): void {
  const text = files.length ? JSON.stringify(files) : ''
  unstored.set(key, text)
  saveDraft(key, text)
}

const takenAway = createTakenAway(() => {
  for (const [key, text] of unstored) {
    const files = readKept(text)
    const left = files.filter(file => !takenAway.has(key, file.key))
    if (left.length < files.length && !isStored(key, text)) save(key, left)
  }
  for (const fn of listeners) fn()
})

const filesOf = (key: DraftKey, saved: string): Upload[] => shown(saved, progress).filter(file => !takenAway.has(key, file.key))
const filesIn = (key: DraftKey): Upload[] => filesOf(key, getState().composerDrafts?.[key] ?? '')
const withoutProgress = (files: readonly Upload[]): Saved[] => files.map(({ progress: _progress, ...file }) => file)

export function changeFiles(at: DraftKey, fn: (list: Upload[]) => Upload[], file?: string): void {
  const key = movedTo.get(file ?? '') ?? at
  const before = filesIn(key)
  const files = fn(before)
  track(files, before)
  const [was, now] = [withoutProgress(before), withoutProgress(files)]
  if (JSON.stringify(was) === JSON.stringify(now)) return
  save(key, was)
  save(key, now)
}

function sayTaken(key: DraftKey, files: readonly Pick<Saved, 'key' | 'fileId'>[]): void {
  const earlier = (file: Pick<Saved, 'key'>) => cameFrom.get(file.key) ?? []
  for (const box of new Set([key, ...files.flatMap(earlier)])) takenAway.say(box, files.filter(file => box === key || earlier(file).includes(box)))
}

export function removeFile(at: DraftKey, id: string): void {
  const key = movedTo.get(id) ?? at
  changeFiles(key, list => list.filter(file => file.key !== id))
  sayTaken(key, [{ key: id }])
}

export function clearFiles(at: DraftKey, files: readonly Upload[], sent: readonly { fileId?: string }[] = files): void {
  changeFiles(at, () => [])
  sayTaken(at, files.filter(file => file.state === 'ready' && sent.some(({ fileId }) => fileId === file.fileId)))
}

export function moveFiles(from: DraftKey, to: DraftKey): void {
  if (from === to) return
  const files = filesIn(from)
  changeFiles(from, () => [])
  for (const file of files) cameFrom.set(file.key, [...(cameFrom.get(file.key) ?? []), from])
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

export function useKeptUploads(draft: DraftKey): Omit<Uploads, 'clear'> & { clear: (sent?: readonly IssueFile[]) => void; moveTo: (draft: DraftKey) => void } {
  const key = filesKey(draft)
  const [saved] = useDraft(key)
  const now = useSyncExternalStore(listen, () => JSON.stringify(filesOf(key, saved)))
  const files = useMemo(() => JSON.parse(now) as Upload[], [now])
  const checked = useSyncExternalStore(listen, () => seen)
  useEffect(() => { void nameGone(key, saved) }, [key, saved, checked])
  const uploads = useUploads({ kept: { files, change: (fn, file) => changeFiles(key, fn, file) } })
  const moveTo = useCallback((next: DraftKey) => moveFiles(key, filesKey(next)), [key])
  const remove = (id: string) => {
    uploads.remove(id)
    removeFile(key, id)
  }
  return { ...uploads, remove, clear: sent => clearFiles(key, files, sent), moveTo }
}

export function putBackFiles(draft: DraftKey, files: readonly IssueFile[]): () => void {
  const key = filesKey(draft)
  let added: Upload[] = []
  changeFiles(key, list => {
    added = files.filter(file => !list.some(f => f.fileId === file.fileId)).map((file): Upload => ({ ...file, key: file.fileId, state: 'ready', progress: 0 }))
    return [...added, ...list]
  })
  for (const file of files) {
    cameFrom.delete(file.fileId)
    takenAway.back(key, file.fileId)
  }
  return () => {
    changeFiles(key, list => list.filter(file => !added.some(one => one.key === file.key)))
    takenAway.say(key, added)
  }
}

export const savedFiles = (saved: string): IssueFile[] => shown(saved, progress).filter(f => f.state === 'ready') as unknown as IssueFile[]

export function forgetProgress(): void {
  progress = new Map()
  seen = new Set()
  movedTo.clear()
  cameFrom.clear()
  unstored.clear()
  takenAway.forget()
  for (const fn of listeners) fn()
}
