import type { Blueprint, Requirement } from '../../../../../shared/index.ts'
import { ActivityItem, ActivityTimeline, Icon, PaneSection, Row } from '../../../design-system/index.ts'
import { useDisplayPeople, useTime } from '../../../lib/presentation.ts'
import { useStore } from '../../../lib/store.ts'
import { whenText } from '../../../lib/when.ts'
import { entriesOf, openRevisions } from '../blueprints/Revisions.tsx'
import { SpecMark } from '../kit/marks.tsx'
import { specState } from '../kit/spec.ts'
import { whatChanged } from './revisionWords.ts'

const NONE: never[] = []

type HistoryProps = { record: Requirement | Blueprint; events: readonly { id: string; text: string; at: string }[] }

export function History({ record, events }: HistoryProps) {
  const time = useTime()
  const me = useStore(s => s.session.me)
  const name = useDisplayPeople().find(p => p.id === me)?.name ?? 'You'
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const orders = useStore(s => s.workOrders) ?? NONE
  const kept = revisions.filter(one => one.of === record.id)
  const entries = entriesOf(record.id, { revisions, orders })
  const { state, words } = specState(record, revisions)
  const approved = 'approved' in record ? record.approved?.revision : null
  return (
    <>
      <PaneSection label="Revisions" count={entries.length}>
        {!entries.length && <p className="doc-pane-empty">{'approved' in record ? 'Approving keeps the text as revision 1.' : 'Approving a blueprint for this requirement keeps the text as revision 1.'}</p>}
        {state === 'edited' && <Row title={<>Now<small>{words}</small></>} leading={<SpecMark state="edited" />} onOpen={() => openRevisions(record)} />}
        {entries.map(({ n, at, note }) => (
          <Row key={n} title={<>Revision {n}<small>{whatChanged(kept.find(one => one.n === n - 1), kept.find(one => one.n === n)!)}</small><small>{note}, {time(whenText(at))}</small></>}
            leading={<SpecMark state={n === approved ? 'approved' : 'frozen'} frozen={<Icon name="docRow" />} />} onOpen={() => openRevisions(record, { initial: n })} />
        ))}
      </PaneSection>
      <PaneSection label="Activity" count={events.length}>
        <ActivityTimeline className="doc-activity">
          {events.map(e => <ActivityItem key={e.id} actor={me} actorName={name} action={e.text} time={time(whenText(e.at))} />)}
        </ActivityTimeline>
      </PaneSection>
    </>
  )
}
