import type { Blueprint, Requirement } from '../../../../shared/index.ts'
import { markOf } from './revisions.ts'

type Spec = Partial<Pick<Requirement, 'title' | 'body' | 'criteria' | 'revision' | 'revisionMark'> & Pick<Blueprint, 'requirements' | 'approved'>>

export function specState(data: Spec): string {
  const revision = data.approved?.revision ?? data.revision
  if (!revision) return 'draft'
  if (revision !== data.revision || markOf(data) !== data.revisionMark) return `edited since revision ${revision}`
  return data.approved ? `approved, revision ${revision}` : `revision ${revision}`
}
