import { useMemo } from 'react'
import { ActivityItem, Avatar, Button, Callout, IconButton, PriorityIcon, PropertyList, priorityLabel } from '../../../design-system/index.ts'
import { useDisplayPeople, useTime } from '../../../lib/presentation.ts'
import { hrefTo } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { recordPath } from '../kit/kinds.ts'
import { RecordComments, type RecordEvent } from '../kit/RecordComments.tsx'
import { RecordBody, Section, Title } from '../kit/RecordPage.tsx'
import { useShortList } from '../kit/ShortList.tsx'
import { SaveNote, SaveProblem } from '../kit/SaveNote.tsx'
import { editRecord, useEdits } from '../kit/useEdits.ts'
import { setThemeStatus, takeOut } from './actions.ts'
import { openMakeWork } from './MakeWork.tsx'
import { PlaceTag, TypeTag } from './marks.tsx'
import { labelItems, personItems, priorityItems, statusItems, typeItems } from './menus.tsx'
import { counted, saidBy, type ThemeRow } from './model.ts'
import { ThemeNext } from './ThemeNext.tsx'
import { Quote } from './Quote.tsx'
import { AddWork, ArchivedNote, ConnectedWork, Labels, PickRow } from './SheetParts.tsx'
import { whenText } from '../kit/clock.ts'
import { useProgress } from './useProgress.ts'

const FIRST_QUOTES = 10

export function ThemeRecord({ theme: saved }: { theme: ThemeRow }) {
  const edits = useEdits('feedbackThemes', saved)
  const theme = { ...saved, ...edits.value }
  const { said, back } = saved
  const quotes = useShortList(said, { first: FIRST_QUOTES })
  const labels = useStore(s => s.labels)
  const people = useDisplayPeople()
  const assignee = people.find(one => one.id === theme.assignee)
  const { step } = useProgress(theme.project)(theme)
  const make = () => openMakeWork({ project: theme.project, from: { kind: 'theme', id: theme.id, key: theme.key }, title: theme.title, make: 'requirement', quotes: said })
  return (
    <div className="fb-record">
      <div className="fb-main">
        <Title label="Theme title" value={theme.title} onChange={title => edits.edit({ title })} />
        <p className="fb-sum">{saidBy(saved)}</p>
        <SaveNote edits={edits} />
        <SaveProblem edits={edits} recordKey={theme.key} />
        <ArchivedNote kind="theme" record={theme} />
        {back > 0 && (
          <Callout tone="pending" size="sm" icon="alert" title={`${counted(back, 'quote')} came in after this was done`}>
            <Button size="sm" onClick={() => setThemeStatus([theme], 'new')}>Reopen theme</Button>
          </Callout>
        )}
        {!theme.archivedAt && (step.at !== 'nothing' || said.length > 0 && (theme.status === 'new' || theme.status === 'planned')) && <ThemeNext theme={theme} step={step} onWrite={make} />}
        <RecordBody key={theme.id} id={theme.id} value={theme.body} placeholder="What is the problem, and for whom?" onChange={body => edits.edit({ body })} />
        <Section title="Quotes" count={said.length}>
          {said.length ? (
            <ul className="fb-quotes">
              {quotes.shown.map(item => (
                <li key={item.id} className="fb-quote-row">
                  <a className="fb-quote-link press-row" href={hrefTo(recordPath('feedback', item.key))}><Quote item={item} /></a>
                  <IconButton size="sm" icon="close" label={`Take ${item.key} out of this theme`} onClick={() => takeOut([item])} />
                </li>
              ))}
            </ul>
          ) : <p className="fb-quiet">Add feedback to this theme from the inbox.</p>}
          {quotes.more}
        </Section>
        <ConnectedWork from={{ kind: 'theme', record: theme }} quotes={said} />
        <div className="fb-more"><AddWork from={{ kind: 'theme', record: theme }} quotes={said} /></div>
        <Activity theme={saved} />
      </div>
      <aside className="fb-side" aria-label="Theme details">
        <PropertyList>
          <PickRow label="Status" items={statusItems(theme.status, status => setThemeStatus([theme], status))}><PlaceTag place={theme.status} /></PickRow>
          <PickRow label="Type" items={typeItems(theme.type, type => edits.edit({ type }))}><TypeTag type={theme.type} /></PickRow>
          <PickRow label="Priority" items={priorityItems(theme.priority, priority => edits.edit({ priority }))}><span className="fb-inline"><PriorityIcon priority={theme.priority} />{priorityLabel(theme.priority)}</span></PickRow>
          <PickRow label="Assignee" icon={assignee && <span aria-hidden="true"><Avatar person={assignee} size={16} /></span>} search="Find a person…" placeholder="Add assignee" items={personItems(people, theme.assignee, next => edits.edit({ assignee: next }))}>{assignee?.name}</PickRow>
          <PickRow label="Labels" search="Find or name a label…" placeholder="Add labels" checkboxes items={labelItems(labels, theme.labels, next => editRecord('feedbackThemes', theme.id, { labels: next }))}>{theme.labels.length ? <Labels ids={theme.labels} /> : ''}</PickRow>
        </PropertyList>
      </aside>
    </div>
  )
}

function Activity({ theme }: { theme: ThemeRow }) {
  const time = useTime()
  const { id, project, createdAt } = theme
  const events = useMemo((): RecordEvent[] => [{ id: 'made', at: createdAt, node: <ActivityItem icon="views" action="Theme made" time={time(whenText(createdAt))} /> }], [createdAt, time])
  return <RecordComments on={{ kind: 'theme', id }} project={project} events={events} />
}
