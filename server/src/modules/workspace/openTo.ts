import type { Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import type { Reader, WorkspaceRecord } from './index.ts'
import { visibleIn } from './visible.ts'

export async function openTo(tx: Tx, people: Pick<IdentityHandle, 'membershipIn' | 'membersIn'>, reader: Reader, documents: readonly string[]): Promise<ReadonlySet<string>> {
  if (reader.person === reader.workspace && !(await people.membersIn(tx, reader.workspace)).length) return new Set(documents)
  const rows = documents.map((id): WorkspaceRecord => ({ collection: 'documents', id, data: {}, rev: 1, deleted: false }))
  return new Set((await visibleIn(tx, reader, people.membershipIn, rows)).map(({ id }) => id))
}
