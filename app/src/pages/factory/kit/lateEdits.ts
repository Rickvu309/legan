import type { EditStore } from './edits.ts'
import type { DraftCollection } from './kinds.ts'

const KEPT = /^factory:edit:([^:]+):(.+)$/

export function lateEdits(edits: Pick<EditStore, 'view'>): (drafts: Readonly<Record<string, string>>) => boolean {
  const tried = new Map<string, string>()
  return drafts => Object.entries(drafts).some(([key, text]) => {
    const [, collection, id] = KEPT.exec(key) ?? []
    if (!id || tried.get(key) === text || Object.keys(edits.view(collection as DraftCollection, id).mine).length) return false
    tried.set(key, text)
    return true
  })
}
