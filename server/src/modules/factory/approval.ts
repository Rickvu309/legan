import type { Blueprint } from '../../../../shared/index.ts'

export type Approval = { state: 'draft' | 'approved' | 'edited'; textChanged: boolean; moved: string[] }

type Known = {
  text: string
  keptText: (revision: number) => string | null | undefined
  requirement: (id: string) => string | null
  keptRequirement: (id: string, revision: number) => string | null | undefined
}

export function approvalOf({ approved, requirements }: Pick<Blueprint, 'approved' | 'requirements'>, { text, keptText, requirement, keptRequirement }: Known): Approval {
  if (!approved) return { state: 'draft', textChanged: false, moved: [] }
  const linked = new Set(Array.isArray(requirements) ? requirements : [])
  const textChanged = keptText(approved.revision) !== text
  const moved = approved.requirements.filter(({ id, revision }) => linked.has(id) && (requirement(id) ?? null) !== keptRequirement(id, revision)).map(({ id }) => id)
  return { state: textChanged || moved.length ? 'edited' : 'approved', textChanged, moved }
}
