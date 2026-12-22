import type { Blueprint, Criterion, SpecPin, SpecRevision, WorkOrder } from '../../../../../shared/index.ts'

export type CriterionChange = { id: string; requirement: string; change: 'added' | 'changed' | 'removed'; before: string | null; after: string | null }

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
    criteria: compared.flatMap(({ id, old, now }) => criteriaChanges((now ?? old)?.key ?? id, old?.criteria ?? [], now?.criteria ?? [])),
  }
}

function criteriaChanges(requirement: string, before: readonly Criterion[], after: readonly Criterion[]): CriterionChange[] {
  const kept = after.flatMap((now): CriterionChange[] => {
    const old = before.find(one => one.id === now.id)
    if (old?.text === now.text) return []
    return [{ id: now.id, requirement, change: old ? 'changed' : 'added', before: old?.text ?? null, after: now.text }]
  })
  const removed = before.filter(old => !after.some(now => now.id === old.id)).map((old): CriterionChange => ({ id: old.id, requirement, change: 'removed', before: old.text, after: null }))
  return [...kept, ...removed]
}

export function takeCriteria(own: readonly Criterion[], changes: readonly CriterionChange[], taken: ReadonlySet<string>): Criterion[] {
  const chosen = changes.filter(change => taken.has(change.id))
  const kept = own.flatMap(one => {
    const change = chosen.find(c => c.id === one.id)
    if (!change) return [one]
    return change.after === null ? [] : [{ id: one.id, text: change.after }]
  })
  const added = chosen.flatMap(({ id, after }) => after !== null && !own.some(one => one.id === id) ? [{ id, text: after }] : [])
  return [...kept, ...added]
}
