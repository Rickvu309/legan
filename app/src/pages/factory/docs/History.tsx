import type { Blueprint, Requirement, SpecRevision } from '../../../../../shared/index.ts'
import { ActivityItem, ActivityTimeline, Button, Icon, PaneSection, Row } from '../../../design-system/index.ts'
import { useDisplayPeople, useTime } from '../../../lib/presentation.ts'
import { useStore } from '../../../lib/store.ts'
import { entriesOf, openRevisions } from '../blueprints/Revisions.tsx'
import { blueprintState } from '../blueprints/state.ts'
import { SpecMark } from '../kit/marks.tsx'
import { specState } from '../kit/spec.ts'
import { useShortList } from '../kit/ShortList.tsx'
import { useEvery } from '../kit/useEdits.ts'
import { whatChanged } from './revisionWords.ts'
import { useSpecVersions, versionRows } from '../blueprints/specHistory.ts'
import { whenText } from '../kit/clock.ts'

const NONE: never[] = []

const FIRST = 20

type HistoryProps = { record: Requirement | Blueprint; events: readonly { id: string; text: string; at: string }[] }

function nowOf(record: Requirement | Blueprint, requirements: readonly Requirement[], revisions: readonly SpecRevision[]): string | null {
  if ('approved' in record) {
    const { textChanged, words } = blueprintState(record, requirements, revisions)
    return textChanged ? words : null
  }
  const { state, words } = specState(record)
  return state === 'edited' ? words : null
}

export function History({ record, events }: HistoryProps) {
  const time = useTime()
  const me = useStore(s => s.session.me)
  const people = useDisplayPeople()
  const person = (id: string) => id === me ? 'you' : people.find(p => p.id === id)?.name || 'Former member'
  const name = people.find(p => p.id === me)?.name ?? 'You'
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const orders = useStore(s => s.workOrders) ?? NONE
  const kept = revisions.filter(one => one.of === record.id)
  const listing = useSpecVersions(record)
  const revisionRows = entriesOf(record.id, { revisions, orders, person })
  const versions = versionRows(listing.versions, revisionRows, person, time)
  const autosave = versions.find(v => v.reason === 'saved')
  const earlier = versions.find(v => v.reason === 'before')
  const entries = [
    ...revisionRows.map(row => ({ ...row, kind: 'revision' as const })),
    ...versions.filter(v => v.reason === 'saved' ? v === autosave : v.reason === 'before' ? v === earlier : true).map(row => ({ ...row, kind: 'version' as const })),
  ].toSorted((a, b) => b.at.localeCompare(a.at) || b.n - a.n)
  const requirements = useEvery('requirements', record.project)
  const now = nowOf(record, requirements, revisions)
  const approved = 'approved' in record ? record.approved?.revision : null
  const { shown, more } = useShortList(entries, { first: FIRST })
  const latest = new Set(events.slice(-FIRST))
  const activity = useShortList(events, { first: 0, keep: one => latest.has(one) })
  return (
    <>
      <PaneSection label="Versions" count={entries.length}>
        {!entries.length && !listing.busy && !listing.failed && <p className="doc-pane-empty">{'approved' in record ? 'Approving keeps the text as revision 1.' : 'Approving a blueprint for this requirement keeps the text as revision 1.'} Legan’s changes are kept here too.</p>}
        {now && <Row title={<>Now<small>{now}</small></>} leading={<SpecMark state="edited" />} onOpen={() => openRevisions(record)} />}
        {shown.map(entry => entry.kind === 'version'
          ? <Row key={`v${entry.n}`} title={<>{entry.name}<small>{entry.note}</small></>}
              leading={<Icon name="clock" />} onOpen={() => openRevisions(record, { initial: `v${entry.n}` })} />
          : <Row key={entry.n} title={<>Revision {entry.n}<small>{whatChanged(kept.find(one => one.n === entry.n - 1), kept.find(one => one.n === entry.n)!)}</small><small>{entry.note}, {time(whenText(entry.at))}</small></>}
              leading={<SpecMark state={entry.n === approved ? 'approved' : 'frozen'} frozen={<Icon name="docRow" />} />} onOpen={() => openRevisions(record, { initial: entry.n })} />)}
        {listing.failed && <div className="doc-pane-more" role="status">Couldn’t load saved versions. <Button kind="secondary" size="sm" onClick={listing.retry}>Try again</Button></div>}
        {more && <div className="doc-pane-more">{more}</div>}
        {listing.more && !listing.failed && <div className="doc-pane-more"><Button kind="ghost" size="sm" disabled={listing.busy} onClick={listing.next}>Show more</Button></div>}
      </PaneSection>
      <PaneSection label="Activity" count={events.length}>
        {activity.more && <div className="doc-pane-more">{activity.more}</div>}
        <ActivityTimeline className="doc-activity">
          {activity.shown.map(e => <ActivityItem key={e.id} actor={me} actorName={name} action={e.text} time={time(whenText(e.at))} />)}
        </ActivityTimeline>
      </PaneSection>
    </>
  )
}
