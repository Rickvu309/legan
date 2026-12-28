import { takenFiles } from '../drafts.ts'
import type { Data } from './records.ts'
import { isData, same } from './stored.ts'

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

export function draftFiles(read: (id: string) => unknown) {
  const before = new Map<string, Map<string, Data>>()
  const taken = new Map<string, (key: string) => boolean>()
  const removed = new Set<string>()
  return {
    change(id: string, old: unknown, after: Data) {
      if (!id.endsWith(':files:unsent')) return
      if (!before.has(id)) before.set(id, files(old))
      const skip = takenFiles.get(after)
      if (skip) taken.set(id, skip)
    },
    prepare() {
      for (const [id, was] of before) {
        if (!id.startsWith('issue:')) continue
        const stored = files(read(id))
        for (const [key, file] of was) {
          if (!stored.has(key) && file['state'] === 'ready') removed.add(key)
        }
      }
    },
    merge(id: string, value: unknown) {
      const was = before.get(id)
      if (!was) return value
      const skip = taken.get(id)
      const now = files(value)
      const stored = files(read(id))
      for (const [key, old] of was) {
        if (now.has(key) || skip?.(key)) continue
        if (old['state'] === 'uploading' && stored.get(key)?.['state'] !== 'uploading') continue
        stored.delete(key)
      }
      for (const [key, file] of now) {
        const old = was.get(key)
        if (skip?.(key) || same(old, file)) continue
        if (old && old['state'] !== 'uploading' && !stored.has(key)) continue
        if (!old && id.startsWith('issue:') && removed.has(key)) continue
        stored.set(key, file)
      }
      return stored.size ? JSON.stringify([...stored.values()]) : undefined
    },
    saved(id: string) {
      taken.delete(id)
      before.delete(id)
      if (!before.size) removed.clear()
    },
  }
}
