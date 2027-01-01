import type { Data } from './records.ts'
import { isData } from './stored.ts'

export type TakenOut = {
  learn(collection: string, id: string, before: Data, after: Data, write: string): void
  undoes(collection: string, id: string, before: Data, after: Data): Record<string, string> | undefined
}

const FILES: Readonly<Record<string, { field: string; id: (item: Data) => unknown }>> = {
  issues: { field: 'files', id: file => file['fileId'] },
  projects: { field: 'files', id: file => file['fileId'] ?? file['id'] },
  documents: { field: 'body', id: block => (block['type'] === 'picture' ? block['file'] : null) },
}

function added(collection: string, before: Data, after: Data): string[] {
  const kind = Object.hasOwn(FILES, collection) ? FILES[collection] : undefined
  if (!kind || !Array.isArray(before[kind.field]) && !Array.isArray(after[kind.field])) return []
  const filesOf = (data: Data) => new Set((Array.isArray(data[kind.field]) ? data[kind.field] as unknown[] : []).filter(isData).map(kind.id).filter(id => typeof id === 'string'))
  const had = filesOf(before)
  return [...filesOf(after)].filter(id => !had.has(id))
}

export function createTakenOut(besideOthers: () => boolean): TakenOut {
  const writes = new Map<string, string>()
  const place = (collection: string, id: string, file: string) => JSON.stringify([collection, id, file])
  return {
    learn(collection, id, before, after, write) {
      for (const file of added(collection, after, before)) writes.set(place(collection, id, file), write)
    },
    undoes(collection, id, before, after) {
      if (!besideOthers()) return undefined
      const known = added(collection, before, after).flatMap(file => {
        const write = writes.get(place(collection, id, file))
        return write ? [[file, write]] : []
      })
      return known.length ? Object.fromEntries(known) as Record<string, string> : undefined
    },
  }
}
