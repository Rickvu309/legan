import type { Blueprint, Criterion, SpecPin, SpecRevision, WorkOrder } from '../../../../../shared/index.ts'
import { carries, lastingId } from '../lasting.ts'

export type CriterionChange = { id: string; of: string; criterion: string; requirement: string; change: 'added' | 'changed' | 'removed'; before: string | null; after: string | null }

export type NewerRevision = {
  blueprint: { id: string; key: string; from: number; to: number; at: string }
  requirements: { id: string; key: string; from: number | null; to: number | null }[]
  criteria: CriterionChange[]
}

type Facts = { blueprints: readonly Blueprint[]; revisions: readonly SpecRevision[] }

const revisionOf = (revisions: readonly SpecRevision[], pin: SpecPin | undefined) => pin && revisions.find(revision => revision.of === pin.id && revision.n === pin.revision)

export function newerRevision({ pins }: Pick<WorkOrder, 'pins'>, { blueprints, revisions }: Facts): NewerRevision | null {
  if (!pins) return null
  const blueprint = blueprints.find(one => one.id === pins.blueprint.id)
  const approved = blueprint?.approved
  if (!blueprint || !approved || approved.revision <= pins.blueprint.revision) return null
  const ids = [...new Set([...pins.requirements, ...approved.requirements].map(pin => pin.id))]
  const compared = ids.map(id => {
    const before = pins.requirements.find(pin => pin.id === id)
    const after = approved.requirements.find(pin => pin.id === id)
    return { id, before, after, old: revisionOf(revisions, before), now: revisionOf(revisions, after) }
  }).filter(({ before, after }) => before?.revision !== after?.revision)
  return {
    blueprint: { id: blueprint.id, key: blueprint.key, from: pins.blueprint.revision, to: approved.revision, at: approved.at },
    requirements: compared.map(({ id, before, after, old, now }) => ({ id, key: (now ?? old)?.key ?? id, from: before?.revision ?? null, to: after?.revision ?? null })),
    criteria: compared.flatMap(({ id, old, now }) => criteriaChanges(id, (now ?? old)?.key ?? id, old?.criteria ?? [], now?.criteria ?? [])),
  }
}

function criteriaChanges(of: string, requirement: string, before: readonly Criterion[], after: readonly Criterion[]): CriterionChange[] {
  const change = (criterion: string, old: string | null, now: string | null): CriterionChange =>
    ({ id: `${of}:${criterion}`, of, criterion, requirement, change: old === null ? 'added' : now === null ? 'removed' : 'changed', before: old, after: now })
  const kept = after.flatMap(now => {
    const old = before.find(one => one.id === now.id)
    return old?.text === now.text ? [] : [change(now.id, old?.text ?? null, now.text)]
  })
  return [...kept, ...before.filter(old => !after.some(now => now.id === old.id)).map(old => change(old.id, old.text, null))]
}

const sourceOf = ({ of, criterion }: CriterionChange, text: string) => ({ requirement: of, criterion: { id: criterion, text } })

const heldBy = (own: readonly Criterion[], change: CriterionChange): Criterion | undefined => {
  const { before } = change
  return before === null ? undefined : own.find(one => carries(one, sourceOf(change, before)))
}

export const untouched = (own: readonly Criterion[], change: CriterionChange): boolean => change.change === 'added' || heldBy(own, change)?.text === change.before

export function takeCriteria(own: readonly Criterion[], changes: readonly CriterionChange[], taken: ReadonlySet<string>): Criterion[] {
  return changes.filter(change => taken.has(change.id)).reduce<Criterion[]>((now, change) => {
    const { after } = change
    const held = heldBy(now, change)
    if (after === null) return now.filter(one => one !== held)
    if (held) return now.map(one => (one === held ? { id: one.id, text: after } : one))
    const source = sourceOf(change, after)
    return now.some(one => carries(one, source)) ? now : [...now, { id: lastingId(source), text: after }]
  }, [...own])
}
