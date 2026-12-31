import { validatedSharing } from './documentSharing.ts'

type Revision = {
  workspace: string
  collection: string
  id: string
  rev: number
  deleted: boolean
  data: Readonly<Record<string, unknown>> | null
}

const grants = ['owner', 'access'] as const
const protectedFields = [...grants, 'draft', 'visibility', 'team', 'project'] as const

function projected({ data, deleted }: Revision, fields: readonly string[], workspaceOwner: string) {
  if (deleted !== false || !data || Array.isArray(data)) return null
  const selected: Record<string, unknown> = {}
  for (const key of fields) {
    if (!Object.hasOwn(data, key)) return null
    if (data[key] !== undefined) selected[key] = data[key]
  }
  return validatedSharing(selected, workspaceOwner)
}

function validRevision(rev: unknown): rev is number {
  return typeof rev === 'number' && Number.isSafeInteger(rev) && rev > 0
}

export function sharingBase(locked: Revision & { workspaceOwner: string }, requestedRev: unknown, committed: readonly Revision[], pending: readonly Revision[]) {
  const { workspace, collection, id, workspaceOwner, rev } = locked
  if (collection !== 'documents' || !workspace.trim() || !id.trim() || !workspaceOwner.trim()) return null
  if (!validRevision(rev) || !validRevision(requestedRev) || requestedRev > rev) return null
  if (committed.length + pending.length !== rev - requestedRev) return null
  const current = projected(locked, protectedFields, workspaceOwner)
  if (!current) return null
  const intervening: { owner: unknown; access: unknown }[] = []
  let data = current
  let expected = requestedRev
  for (const rows of [committed, pending]) {
    for (const row of rows) {
      if (row.workspace !== workspace || row.collection !== collection || row.id !== id || row.rev !== expected) return null
      const first = expected === requestedRev
      const fields = projected(row, first ? protectedFields : grants, workspaceOwner)
      if (!fields) return null
      if (first) data = fields
      else intervening.push({ owner: fields.owner, access: fields.access })
      expected++
    }
  }
  return { data, intervening }
}
