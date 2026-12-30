import { useId, useMemo, useState, type RefObject } from 'react'
import { Button, EmptyState, Icon, SkeletonRow, Tooltip, WorkSessionMark, toast, useCut } from '../../../design-system/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { ago } from '../../../lib/triage.ts'
import { whenText } from '../../../lib/when.ts'
import { moreLabel, shownAtFirst, shownNext, todayGroups, type TodayGroup, type TodayReason, type TodayRow } from './needs.ts'
import { HomeSection } from './Section.tsx'
import type { Needs } from './useNeeds.ts'

const MARKS = { waiting: 'needs-review', finished: 'done', failed: 'failed' } as const

const dueText = (day: string): string => `Due ${whenText(`${day}T00:00:00`, { day: true, mid: true })}`

function Mark({ reason }: { reason: TodayReason }) {
  return <span className="home-need-mark" aria-hidden="true">{reason === 'due' ? <Icon name="calendar" /> : <WorkSessionMark status={MARKS[reason]} done={reason === 'finished'} />}</span>
}

function Row({ row }: { row: TodayRow }) {
  const project = useStore(s => s.projects.find(one => one.id === row.project)?.name)
  const title = row.title.trim() || 'Untitled'
  const [titleRef, cut] = useCut()
  return (
    <li>
      <Tooltip label={cut ? title : ''} align="start">
        <a href={hrefTo(row.path)}>
          <span className="home-need-name"><strong ref={titleRef}>{title}</strong>{row.key && <> <span className="home-need-about">{row.key}</span></>}{project && <> <span className="home-need-about">{project}</span></>}</span>
          <span className="home-need-step">{row.step}{row.reason !== 'due' && row.due && <> <span className="home-need-due">{dueText(row.due)}</span></>}</span>
          <span className="home-date">{row.reason === 'due' && row.due ? dueText(row.due) : ago(row.since)}</span>
        </a>
      </Tooltip>
    </li>
  )
}

function Group({ group: { reason, label, rows, count }, onChecked }: { group: TodayGroup; onChecked: (rows: TodayRow[]) => void }) {
  const id = useId()
  const first = shownAtFirst(rows.length)
  const [more, setMore] = useState(0)
  const shown = Math.max(first, Math.min(more, rows.length))
  return (
    <div className="home-need-group" role="group" aria-labelledby={id}>
      <div className="home-need-head">
        <h3 id={id}><Mark reason={reason} />{label} <span className="home-need-count">{count.toLocaleString('en-US')}</span></h3>
        {reason === 'finished' && rows.length > first && <Button kind="ghost" size="sm" onClick={() => onChecked(rows)}>Mark all as checked</Button>}
      </div>
      <ul className="home-needs">{rows.slice(0, shown).map(row => <Row key={row.id} row={row} />)}</ul>
      {rows.length > first && (
        <div className="home-need-more">
          {shown < rows.length && <Button kind="ghost" size="sm" onClick={() => setMore(shownNext(shown, rows.length))}>{moreLabel(shown, rows.length)}</Button>}
          {shown > first && <Button kind="ghost" size="sm" onClick={() => setMore(0)}>Show fewer</Button>}
        </div>
      )}
    </div>
  )
}

export function Today({ status, needs, retry, check, heading }: Needs & { heading: RefObject<HTMLButtonElement | null> }) {
  const issues = useStore(s => s.issues)
  const groups = useMemo(() => todayGroups(needs, issues), [needs, issues])
  const checked = (rows: TodayRow[]) => {
    const undo = check(rows)
    heading.current?.focus()
    toast(`${rows.length.toLocaleString('en-US')} marked as checked`, { action: 'Undo', onAction: undo })
  }
  return (
    <HomeSection title="Today" headingRef={heading}>
      {status === 'loading' ? <div role="status" aria-label="Loading what needs you">{[0, 1, 2].map(n => <SkeletonRow key={n} className="home-need-wait" />)}</div>
        : status === 'error' ? <div role="alert"><EmptyState variant="inline" title="Couldn’t load what needs you" action={<Button kind="secondary" onClick={retry}>Try again</Button>} /></div>
        : groups.length ? groups.map(group => <Group key={group.reason} group={group} onChecked={checked} />)
        : <EmptyState variant="inline" title="Nothing needs you right now" />}
    </HomeSection>
  )
}
