import { useCallback } from 'react'
import type { Block, Blueprint, Requirement, SpecPin, SpecRevision, SpecRevisionContent, WorkOrder } from '../../../../../shared/index.ts'
import { Button, openDialog, Spinner } from '../../../design-system/index.ts'
import { useTime } from '../../../lib/presentation.ts'
import { getRoute } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { RevisionDialog } from '../../workspace/documents/index.ts'
import type { RestorePlace } from '../calls.ts'
import { factoryApi } from '../api.ts'
import { useEdits } from '../kit/useEdits.ts'
import { markOf } from '../kit/spec.ts'
import { whenText } from '../kit/clock.ts'
import { blueprintState, type LinkedRequirement } from './state.ts'
import { actorOf, authorWords, newestFirst, specCollection, specText, useHistoryPeople, useSpecVersions, versionRows, type Spec } from './specHistory.ts'
import { useSpecRestore } from './useSpecRestore.ts'

type Entry = { n: number; at: string; note: string }

type Facts = { person: (id: string) => string | undefined; revisions: readonly SpecRevision[]; orders: readonly Pick<WorkOrder, 'key' | 'pins'>[]; time: (text: string) => string }

const approvedBy = (step: Parameters<typeof actorOf>[0], person: Facts['person']): string => ['Approved', actorOf(step, person)].filter(Boolean).join(' by ')

function causeOf(revision: SpecRevision, { revisions, orders, person }: Facts): string {
  if (revision.kind === 'blueprint' && revision.cause === 'approved') return approvedBy(revision, person)
  if (revision.cause === 'proposal') return 'From a review'
  const has = (pins: readonly SpecPin[]) => pins.some(pin => pin.id === revision.of && pin.revision === revision.n)
  const user = revision.cause === 'approved'
    ? revisions.filter(r => r.kind === 'blueprint' && has(r.requirements)).toSorted((a, b) => a.at.localeCompare(b.at))[0]
    : orders.find(o => o.pins && has([o.pins.blueprint, ...o.pins.requirements]))
  return user ? `Frozen for ${user.key}` : 'Frozen'
}

function noteOf(revision: SpecRevision, facts: Facts): string {
  const later = revision.cause !== 'approved' && revision.kind === 'blueprint' ? revision.approved : undefined
  return [
    revision.textBy && authorWords(revision.textBy, facts.person),
    later && `${approvedBy(later, facts.person)}, ${facts.time(whenText(later.at, { day: true }))}`,
    causeOf(revision, facts),
  ].filter(Boolean).join('. ')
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

type Ask = { initial?: number | `v${number}` | undefined; against?: number }

const placeOf = (pick: number | `v${number}`, versionMark: string | undefined): RestorePlace => typeof pick === 'number' ? { revision: pick } : { version: Number(pick.slice(1)), versionMark: versionMark! }

const NONE: never[] = []

const shortTitle = (title: string) => title.trim() || 'Untitled'

function SpecHistoryDialog({ record: original, initial, against, path, close }: Ask & { record: Spec; path: string; close: () => void }) {
  const collection = specCollection(original)
  const saved = useStore(s => s[collection]?.find(one => one.id === original.id)) ?? original
  const record = useEdits(collection, saved).value as Spec
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const orders = useStore(s => s.workOrders) ?? NONE
  const requirements = useStore(s => s.requirements) ?? NONE
  const { person } = useHistoryPeople()
  const time = useTime()
  const kept = entriesOf(record.id, { revisions, orders, person, time })
  const blueprint = 'approved' in record ? record : null
  const base = blueprint?.approved?.revision ?? against ?? null
  const compared = revisions.find(r => r.of === record.id && r.n === (base ?? kept[0]?.n))
  const state = blueprint && blueprintState(blueprint, requirements, revisions)
  const changed = state ? state.state === 'edited' : compared?.mark !== markOf(record)
  const current = specText(record)
  const now = changed || !kept.length ? { ...current, title: shortTitle(current.title), body: covering(state ? nowLines(state.linked) : [], current.body) } : null
  const listing = useSpecVersions(saved, { initial: typeof initial === 'string' ? Number(initial.slice(1)) : undefined })
  const restore = useSpecRestore(record, path, close, listing.refresh)
  const { id } = record
  const load = useCallback(async (n: number, signal: AbortSignal) => {
    const { title, body, criteria }: SpecRevisionContent = await factoryApi().revision(id, n, { signal })
    return { title, body, criteria }
  }, [id])
  const loadVersion = useCallback((n: number, signal: AbortSignal) => factoryApi().version(id, n, { signal }), [id])
  const forNow = useCallback((n: number, content: Awaited<ReturnType<typeof load>>) => ({
    ...content, body: covering(keptLines(revisions.find(one => one.of === id && one.n === n)?.requirements ?? [], revisions), content.body),
  }), [id, revisions])
  const note = (pick: number | `v${number}`) => {
    const before = revisions.find(one => one.of === id && one.n === pick)
    const links = blueprint && (!before || JSON.stringify(blueprint.requirements.toSorted()) !== JSON.stringify(before.requirements.map(pin => pin.id).toSorted()))
    return [
      'Work orders keep the revisions they use now.',
      links && 'Linked requirements stay as they are.',
    ].filter(Boolean).join(' ')
  }
  const heading = `History for ${record.key}`
  return <RevisionDialog title={heading} revisions={kept} approved={base} now={now} {...(initial !== undefined && { initial })} load={load} onClose={restore.dismiss}
    history={{
      current,
      versions: versionRows(listing.versions, kept, person, time).map(version => ({ ...version, kept: false })),
      load: loadVersion,
      order: newestFirst,
      refresh: listing.refresh,
      forNow,
      status: listing.failed ? <div className="ws-vr-load" role="status">Couldn’t load saved versions. <Button kind="secondary" size="sm" onClick={listing.retry}>Try again</Button></div>
        : listing.busy ? <Spinner delayed size="sm" label="Loading saved versions" /> : null,
      more: listing.more && !listing.failed && <Button kind="ghost" size="sm" disabled={listing.busy} onClick={listing.next}>Show more</Button>,
    }}
    {...(!record.archivedAt && { restore: {
      ...restore,
      note,
      same: (_pick, content) => markOf({ ...content, title: content.title.trim() ? content.title : current.title }) === markOf(current),
      blocked: (pick, mark) => restore.blocked(placeOf(pick, mark)),
      retrying: (pick, mark) => restore.matching(placeOf(pick, mark)),
      run: (pick, content, mark) => void restore.run(placeOf(pick, mark), content),
    } })}
  />
}

export function openRevisions(record: Requirement | Blueprint, ask: Ask = {}): void {
  const { path } = getRoute()
  openDialog(close => <SpecHistoryDialog record={record} {...ask} path={path} close={close} />)
}
