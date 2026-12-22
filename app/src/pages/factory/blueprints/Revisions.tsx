import type { Block, Blueprint, Requirement, SpecPin, SpecRevision, SpecRevisionContent, WorkOrder } from '../../../../../shared/index.ts'
import { openDialog } from '../../../design-system/index.ts'
import { getState } from '../../../lib/store.ts'
import { RevisionDialog } from '../../workspace/documents/index.ts'
import { factoryApi } from '../api.ts'
import { markOf } from '../kit/spec.ts'
import { blueprintState, type LinkedRequirement } from './state.ts'

type Entry = { n: number; at: string; note: string }

type Facts = { revisions: readonly SpecRevision[]; orders: readonly Pick<WorkOrder, 'key' | 'pins'>[] }

function noteOf(revision: SpecRevision, { revisions, orders }: Facts): string {
  if (revision.kind === 'blueprint' && revision.cause === 'approved') return 'Approved by you'
  if (revision.cause === 'proposal') return 'From a review'
  const has = (pins: readonly SpecPin[]) => pins.some(pin => pin.id === revision.of && pin.revision === revision.n)
  const user = revision.cause === 'approved'
    ? revisions.filter(r => r.kind === 'blueprint' && has(r.requirements)).toSorted((a, b) => a.at.localeCompare(b.at))[0]
    : orders.find(o => o.pins && has([o.pins.blueprint, ...o.pins.requirements]))
  return user ? `Frozen for ${user.key}` : 'Frozen'
}

export const entriesOf = (id: string, facts: Facts): Entry[] =>
  facts.revisions.filter(r => r.of === id).toSorted((a, b) => b.n - a.n).map(r => ({ n: r.n, at: r.at, note: noteOf(r, facts) }))

const line = (id: string, text: string): Block => ({ id: `requirement-${id}`, type: 'li', text })

const covering = (lines: Block[], body: Block[]): Block[] =>
  lines.length ? [{ id: 'requirements', type: 'h', level: 3, text: 'Requirements' }, ...lines, ...body] : body

const nowLines = (linked: readonly LinkedRequirement[]): Block[] => linked.map(r => {
  const name = r.record ? `${r.record.key} ${r.record.title.trim()}` : 'A requirement that is gone'
  return line(r.id, r.revision !== null && !r.changed ? `${name}, revision ${r.revision}` : `${name}, ${r.revision === null ? 'not approved yet' : `edited since revision ${r.revision}`}`)
})

const keptLines = (pins: readonly SpecPin[], revisions: readonly SpecRevision[]): Block[] => pins.map(pin => {
  const kept = revisions.find(r => r.of === pin.id && r.n === pin.revision)
  return line(pin.id, `${kept ? `${kept.key} ${kept.title}` : 'A requirement'}, revision ${pin.revision}`)
})

const load = async (id: string, n: number, signal: AbortSignal) => {
  const { title, body, criteria, requirements }: SpecRevisionContent = await factoryApi().revision(id, n, { signal })
  return { title, criteria, body: covering(keptLines(requirements, getState().factoryRevisions ?? []), body) }
}

type Ask = { initial?: number | undefined; against?: number }

export function openRevisions(record: Requirement | Blueprint, { initial, against }: Ask = {}): void {
  const { factoryRevisions: revisions = [], workOrders: orders = [], requirements = [] } = getState()
  const kept = entriesOf(record.id, { revisions, orders })
  if (!kept.length) return
  const blueprint = 'approved' in record ? record : null
  const base = blueprint?.approved?.revision ?? against ?? null
  const compared = revisions.find(r => r.of === record.id && r.n === (base ?? kept[0]!.n))
  const state = blueprint && blueprintState(blueprint, requirements, revisions)
  const changed = state ? state.state === 'edited' : compared?.mark !== markOf(record)
  const lines = state ? nowLines(state.linked) : []
  const criteria = 'criteria' in record ? record.criteria.filter(c => c.text.trim()) : []
  const now = changed ? { title: record.title, body: covering(lines, record.body), criteria } : null
  openDialog(close => (
    <RevisionDialog title={`Revisions of ${record.key}`} revisions={kept} approved={base} now={now} {...(initial && { initial })} load={(n, signal) => load(record.id, n, signal)} onClose={close} />
  ))
}
