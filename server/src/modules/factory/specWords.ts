import type { Blueprint, Requirement } from '../../../../shared/index.ts'
import { approvalOf, type Approval } from './approval.ts'
import { markOf, revisionId } from './revisions.ts'

type Text = Pick<Requirement, 'title' | 'body'>
type Kept = Partial<Pick<Requirement, 'revision' | 'revisionMark'>>

export type Texts = { requirements: ReadonlyMap<string, string>; revisions: ReadonlyMap<string, string> }

export function requirementWords(data: Partial<Text & Pick<Requirement, 'criteria'>> & Kept): string {
  const { revision } = data
  if (!revision) return 'draft'
  return markOf(data) === data.revisionMark ? `revision ${revision}` : `edited since revision ${revision}`
}

type Drafted = Partial<Text> & Kept & Pick<Blueprint, 'approved' | 'requirements'>

export function blueprintApproval(id: string, data: Drafted, { requirements, revisions }: Texts): Approval {
  return approvalOf(data, {
    text: markOf(data),
    keptText: revision => revision === data.revision ? data.revisionMark : revisions.get(revisionId(id, revision)),
    requirement: one => requirements.get(one) ?? null,
    keptRequirement: (one, revision) => revisions.get(revisionId(one, revision)),
  })
}

export function blueprintWords(id: string, data: Drafted, texts: Texts): string {
  const { state } = blueprintApproval(id, data, texts)
  if (state === 'draft') return 'draft'
  return state === 'approved' ? `approved, revision ${data.approved!.revision}` : `edited since revision ${data.approved!.revision}`
}
