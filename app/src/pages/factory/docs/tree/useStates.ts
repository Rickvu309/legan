import { useMemo } from 'react'
import type { Blueprint, Requirement, SpecRevision } from '../../../../../../shared/index.ts'
import type { TreeItem } from '../../../../design-system/index.ts'
import { useStore } from '../../../../lib/store.ts'
import { blueprintState } from '../../blueprints/state.ts'
import { specState, type DocKind } from '../../kit/spec.ts'
import { useRecords } from '../../kit/useEdits.ts'

export type Status = NonNullable<TreeItem['status']>

const NONE: never[] = []

export function requirementStatus(record: Requirement, revisions: readonly SpecRevision[]): Status {
  const { state, words } = specState(record, revisions)
  if (state === 'draft') return { icon: '', label: words, attention: false }
  return state === 'edited' ? { icon: 'edit', tone: 'info', label: words, attention: false } : { icon: 'checkCircle', tone: 'success', label: words, attention: false }
}

export function blueprintStatus(record: Blueprint, requirements: readonly Requirement[], revisions: readonly SpecRevision[]): Status {
  const { state, words, blocked } = blueprintState(record, requirements, revisions)
  if (state === 'approved') return { icon: 'checkCircle', tone: 'success', label: words, attention: false }
  if (blocked) return state === 'draft' ? { icon: '', label: words, attention: false } : { icon: 'edit', tone: 'info', label: words, attention: false }
  return state === 'draft'
    ? { icon: 'clock', tone: 'warning', label: 'Waiting for your approval', attention: true, priority: true }
    : { icon: 'edit', tone: 'info', label: `${words}, waiting for your approval`, attention: true, priority: true }
}

export function useStates(kind: DocKind, project: string): Map<string, Status> {
  const requirements = useRecords('requirements', project)
  const blueprints = useRecords('blueprints', project)
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  return useMemo(() => new Map(kind === 'requirement'
    ? requirements.map(one => [one.id, requirementStatus(one, revisions)])
    : blueprints.map(one => [one.id, blueprintStatus(one, requirements, revisions)])), [kind, requirements, blueprints, revisions])
}
