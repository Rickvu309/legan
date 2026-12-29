import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import type { IssueFile } from '../../../../shared/index.ts'
import { saveDraft, useDraft } from '../drafts.ts'
import { getState } from '../store.ts'
import { newRequestId } from '../remote/index.ts'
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

const takenAway = createTakenAway(() => {
  for (const fn of listeners) fn()
})

const filesOf = (key: DraftKey, saved: string): Upload[] => shown(saved, progress).filter(file => !takenAway.has(key, file.key))
const filesIn = (key: DraftKey): Upload[] => filesOf(key, getState().composerDrafts?.[key] ?? '')
const withoutProgress = (files: readonly Upload[]): Saved[] => files.map(({ progress: _progress, ...file }) => file)

export function changeFiles(at: DraftKey, fn: (list: Upload[]) => Upload[], file?: string, move?: true | { keys: string[] }): void {
  const key = movedTo.get(file ?? '') ?? at
  const before = filesIn(key)
  const files = fn(before)
  track(files, before)
  const [was, now] = [withoutProgress(before), withoutProgress(files)]
  if (JSON.stringify(was) === JSON.stringify(now)) return
  const saved = now.map(item => item.error === UNFINISHED ? { key: item.key, name: item.name, state: 'uploading' } : item)
  saveDraft(key, saved.length ? JSON.stringify(saved) : '', {
    moving: move === true,
    arrival: move === true ? undefined : move,
    taken: id => takenAway.has(key, id),
    dropUploads: before.filter(item => item.state === 'uploading' || (item.error === UNFINISHED && item.key === file)).map(item => item.key),
  })
}

function sayTaken(key: DraftKey, files: readonly Pick<Saved, 'key' | 'fileId'>[]): void {
  const earlier = (file: Pick<Saved, 'key'>) => cameFrom.get(file.key) ?? []
  for (const box of new Set([key, ...files.flatMap(earlier)])) takenAway.say(box, files.filter(file => box === key || earlier(file).includes(box)))
}

export function removeFile(at: DraftKey, id: string): void {
  const key = movedTo.get(id) ?? at
  const removed = filesIn(key).find(file => file.key === id)
  changeFiles(key, list => list.filter(file => file.key !== id), id)
  if (removed && removed.state !== 'uploading' && removed.error !== UNFINISHED) sayTaken(key, [removed])
}

export function clearFiles(at: DraftKey, files: readonly Upload[], sent: readonly { fileId?: string }[] = files): void {
  changeFiles(at, () => [])
  sayTaken(at, files.filter(file => file.state === 'ready' && sent.some(({ fileId }) => fileId === file.fileId)))
}

export function moveFiles(from: DraftKey, to: DraftKey, { unfinished = false }: { unfinished?: boolean } = {}): void {
  if (from === to) return
  const all = filesIn(from)
  const files = all.flatMap(file => file.error !== UNFINISHED ? [file] : unfinished ? [{ ...file, key: newRequestId('upload') }] : [])
  if (unfinished) for (const file of all) if (file.error === UNFINISHED) removeFile(from, file.key)
  changeFiles(from, () => [], undefined, true)
  for (const file of files) cameFrom.set(file.key, [...(cameFrom.get(file.key) ?? []), from])
  for (const file of files) {
    if (file.state === 'uploading') movedTo.set(file.key, to)
    if (file.state === 'ready') takenAway.returnTo(to, file.key)
  }
  changeFiles(to, list => [...list, ...files.filter(file => !list.some(kept => kept.key === file.key))], undefined, {
    keys: files.filter(file => file.state === 'ready').map(file => file.key),
  })
}

export async function nameGone(key: DraftKey, saved: string): Promise<void> {
  const unseen = readKept(saved).filter(file => file.state === 'ready' && !seen.has(file.key))
  for (const file of unseen) seen.add(file.key)
  await Promise.all(unseen.map(async file => {
    if (await fileGone(file.fileId!)) changeFiles(key, list => list.map(f => (f.key === file.key ? { ...f, state: 'failed', error: GONE } : f)))
  }))
}

export function useKeptUploads(draft: DraftKey): Omit<Uploads, 'clear'> & { clear: (sent?: readonly IssueFile[]) => void; moveTo: (draft: DraftKey, also?: Parameters<typeof moveFiles>[2]) => void } {
  const key = filesKey(draft)
  const [saved] = useDraft(key)
  const now = useSyncExternalStore(listen, () => JSON.stringify(filesOf(key, saved)))
  const files = useMemo(() => JSON.parse(now) as Upload[], [now])
  const checked = useSyncExternalStore(listen, () => seen)
  useEffect(() => { void nameGone(key, saved) }, [key, saved, checked])
  const uploads = useUploads({ kept: { files, remove: id => removeFile(key, id), change: (fn, file) => changeFiles(key, fn, file) } })
  const moveTo = useCallback((next: DraftKey, also?: Parameters<typeof moveFiles>[2]) => moveFiles(key, filesKey(next), also), [key])
  return { ...uploads, clear: sent => clearFiles(key, files, sent), moveTo }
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
  takenAway.forget()
  for (const fn of listeners) fn()
}
