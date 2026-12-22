import type { Doc } from '../../../../shared/index.ts'

export type Saved = { status?: string; version?: { n?: number } } | null | undefined

export type SaveDocument = (id: string) => Promise<Saved> | null

type Named = Pick<Doc, 'id' | 'title'>

const unsaved = (doc: Named, message: string): Error => Object.assign(new Error(message), { code: 'document_unsaved', documentId: doc.id })
const named = (doc: Named): string => `“${doc.title?.trim() || 'Untitled'}”`

export function saveAll(docs: readonly Named[], save: SaveDocument): Promise<unknown> | null {
  const saves = docs.flatMap(doc => save(doc.id)?.then(
    result => { if (result?.status === 'conflict') throw unsaved(doc, `Your edits to ${named(doc)} were kept as version ${result.version?.n ?? 'a new version'}.`) },
    error => { throw error?.network ? error : unsaved(doc, `Your edits to ${named(doc)} weren’t saved.`) },
  ) ?? [])
  return saves.length ? Promise.all(saves) : null
}

export const runAfter = <T>(saving: () => Promise<unknown> | null, call: () => Promise<T>) => (): Promise<T> => saving()?.then(call) ?? call()
