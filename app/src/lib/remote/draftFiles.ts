import { fileEdits } from '../drafts.ts'
import type { Data } from './records.ts'
import type { DraftStorage } from './stored.ts'
import { isData, keyOf, readDraft, readDrafts, same } from './stored.ts'

function files(value: unknown): Map<string, Data> {
  const list = new Map<string, Data>()
  if (typeof value !== 'string') return list
  try {
    const entries: unknown = JSON.parse(value)
    if (Array.isArray(entries)) for (const file of entries) {
      if (isData(file) && typeof file['key'] === 'string') list.set(file['key'], file)
    }
  } catch {
    return list
  }
  return list
}

export function removedFiles(storage: DraftStorage, key: string): string[] {
  try {
    const saved = JSON.parse(storage.getItem(key) ?? 'null') as { composerDrafts?: { removedFiles?: unknown } } | null
    const marks = saved?.composerDrafts?.removedFiles
    return Array.isArray(marks) ? marks.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

export function draftFiles(storage: DraftStorage, account: string) {
  const read = (id: string) => readDraft(storage, account, 'composerDrafts', id)
  const elsewhere = (id: string) => {
    const keys = new Set<string>()
    for (const [box, text] of Object.entries(readDrafts(storage, account).composerDrafts)) {
      if (box === id || !box.startsWith('issue:') || !box.endsWith(':files:unsent')) continue
      for (const key of files(text).keys()) keys.add(key)
    }
    return keys
  }
  const marksOf = (id: string) => new Set(removedFiles(storage, keyOf(account, 'composerDrafts', id)))
  const droppable = new Map<string, Set<string>>()
  const before = new Map<string, Map<string, Data>>()
  const taken = new Map<string, (key: string) => boolean>()
  const moved = new Map<string, Set<string>>()
  const arrivals = new Map<string, Set<string>>()
  const live = new Map<string, Set<string>>()
  const removed = new Set<string>()
  return {
    change(id: string, old: unknown, after: Data) {
      if (!id.endsWith(':files:unsent')) return
      if (!before.has(id)) before.set(id, files(old))
      const edit = fileEdits.get(after)
      if (!edit) return
      if (edit.moving) moved.set(id, new Set([...(moved.get(id) ?? []), ...files(old).keys()]))
      else if (moved.has(id)) for (const key of files(after[id]).keys()) moved.get(id)!.delete(key)
      if (edit.arrival) {
        const keys = arrivals.get(id) ?? new Set<string>()
        for (const key of edit.arrival.keys) keys.add(key)
        arrivals.set(id, keys)
      }
      taken.set(id, edit.taken)
      droppable.set(id, new Set([...(droppable.get(id) ?? []), ...edit.dropUploads]))
    },
    prepare() {
      const ready = new Set<string>()
      for (const [id, keys] of moved) {
        const stored = files(read(id))
        for (const key of keys) if (stored.get(key)?.['state'] === 'ready') ready.add(key)
      }
      for (const [id, keys] of arrivals) live.set(id, new Set([...keys].filter(key => ready.has(key))))
      for (const [id, was] of before) {
        if (!id.startsWith('issue:')) continue
        const stored = files(read(id))
        const missing = [...was].filter(([key, file]) => !stored.has(key) && file['state'] === 'ready')
        if (!missing.length) continue
        const copies = elsewhere(id)
        const marks = marksOf(id)
        for (const [key] of missing) if (marks.has(key) || !copies.has(key)) removed.add(key)
      }
    },
    merge(id: string, value: unknown, marks: string[]) {
      const was = before.get(id)
      if (!was) return value
      const issue = id.startsWith('issue:')
      const retired = issue ? marksOf(id) : new Set<string>()
      const skip = taken.get(id)
      const now = files(value)
      const stored = files(read(id))
      for (const [key, old] of was) {
        if (now.has(key) || skip?.(key)) continue
        if (old['state'] === 'uploading' && (!droppable.get(id)?.has(key) || stored.get(key)?.['state'] !== 'uploading')) continue
        if (issue && old['state'] === 'ready' && !moved.get(id)?.has(key)) retired.add(key)
        stored.delete(key)
      }
      for (const [key, file] of now) {
        const old = was.get(key)
        if (skip?.(key)) continue
        if (live.get(id)?.has(key)) {
          retired.delete(key)
          stored.set(key, file)
          continue
        }
        if (same(old, file)) continue
        if (old && old['state'] !== 'uploading' && !stored.has(key)) continue
        if (!old && issue && (removed.has(key) || retired.has(key))) continue
        stored.set(key, file)
      }
      if (retired.size) for (const key of elsewhere(id)) if (retired.has(key)) marks.push(key)
      return stored.size ? JSON.stringify([...stored.values()]) : undefined
    },
    saved(id: string) {
      arrivals.delete(id)
      live.delete(id)
      moved.delete(id)
      droppable.delete(id)
      taken.delete(id)
      before.delete(id)
      if (!before.size) removed.clear()
    },
  }
}
