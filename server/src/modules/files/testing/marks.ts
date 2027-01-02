import { readFile } from 'node:fs/promises'
import type { FileId, Queryable } from '../../../platform/index.ts'

export const fixtureOf = (name: string): Promise<Uint8Array> => readFile(new URL(`../fixtures/${name}`, import.meta.url))

export async function markOutside(q: Queryable, id: FileId, isOutside = true): Promise<void> {
  await q.query('update files_files set outside = $2 where id = $1', [id, isOutside])
}
