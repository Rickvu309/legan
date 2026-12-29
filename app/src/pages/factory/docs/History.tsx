import type { Blueprint, Requirement, SpecRevision } from '../../../../../shared/index.ts'
import { ActivityItem, ActivityTimeline, Icon, PaneSection, Row } from '../../../design-system/index.ts'
import { useDisplayPeople, useTime } from '../../../lib/presentation.ts'
import { useStore } from '../../../lib/store.ts'
import { entriesOf, openRevisions } from '../blueprints/Revisions.tsx'
import { blueprintState } from '../blueprints/state.ts'
import { SpecMark } from '../kit/marks.tsx'
import { specState } from '../kit/spec.ts'
import { useShortList } from '../kit/ShortList.tsx'
import { useEvery } from '../kit/useEdits.ts'
import { whatChanged } from './revisionWords.ts'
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
  const name = useDisplayPeople().find(p => p.id === me)?.name ?? 'You'
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const orders = useStore(s => s.workOrders) ?? NONE
  const kept = revisions.filter(one => one.of === record.id)
  const entries = entriesOf(record.id, { revisions, orders })
  const requirements = useEvery('requirements', record.project)
  const now = nowOf(record, requirements, revisions)
  const approved = 'approved' in record ? record.approved?.revision : null
  const { shown, more } = useShortList(entries, { first: FIRST })
  const latest = new Set(events.slice(-FIRST))
  const activity = useShortList(events, { first: 0, keep: one => latest.has(one) })
  return (
    <>
      <PaneSection label="Revisions" count={entries.length}>
        {!entries.length && <p className="doc-pane-empty">{'approved' in record ? 'Approving keeps the text as revision 1.' : 'Approving a blueprint for this requirement keeps the text as revision 1.'}</p>}
        {now && <Row title={<>Now<small>{now}</small></>} leading={<SpecMark state="edited" />} onOpen={() => openRevisions(record)} />}
        {shown.map(({ n, at, note }) => (
          <Row key={n} title={<>Revision {n}<small>{whatChanged(kept.find(one => one.n === n - 1), kept.find(one => one.n === n)!)}</small><small>{note}, {time(whenText(at))}</small></>}
            leading={<SpecMark state={n === approved ? 'approved' : 'frozen'} frozen={<Icon name="docRow" />} />} onOpen={() => openRevisions(record, { initial: n })} />
        ))}
        {more && <div className="doc-pane-more">{more}</div>}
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
