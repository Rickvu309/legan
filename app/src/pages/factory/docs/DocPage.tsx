import { cloneElement, useCallback, useEffect, useId, useMemo, useRef, useState, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import type { Blueprint, Criterion, Requirement } from '../../../../../shared/index.ts'
import {
  Button, Callout, Crumbs, IconButton, Menu, Panel, PropertyList, SidePane, ToolbarSelect, Tooltip, useHotkey, usePopover,
} from '../../../design-system/index.ts'
import { FACTORY_START } from '../frame/paths.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { AgentButton } from '../../../shell/AgentButton.tsx'
import '../../issue/issue.css'
import { openRevisions } from '../blueprints/Revisions.tsx'
import { CommentLayer } from '../comments/CommentLayer.tsx'
import { CommentsList } from '../comments/CommentsList.tsx'
import { scrollToThread } from '../comments/passage.ts'
import { useDocComments } from '../comments/useDocComments.ts'
import { TestedCriteria } from '../tests/TestedCriteria.tsx'
import { KINDS, listPath, recordPath } from '../kit/kinds.ts'
import { RecordCrumb } from '../kit/RecordCrumb.tsx'
import { RecordBody, Title, archiveRecord } from '../kit/RecordPage.tsx'
import { recordMenu, useCopyKeys } from '../kit/recordMenu.ts'
import { SaveNote, SaveProblem } from '../kit/SaveNote.tsx'
import { editRecord, type Edits } from '../kit/useEdits.ts'
import { useSuggestions } from '../suggest/index.ts'
import { ReviewBar, ReviewOffer } from './changes/ReviewBar.tsx'
import { ReviewText } from './changes/ReviewText.tsx'
import { useReview } from './changes/useReview.ts'
import type { DocKind } from '../kit/spec.ts'
import { DocsAbove } from './DocsAbove.tsx'
import { FormatBar, type Bar } from './FormatBar.tsx'
import { LinkedBeside, Relations, type RelationGroup } from './Relations.tsx'
import { rememberOpen } from './tree/lastOpen.ts'
import { holdersOf, treeOrder } from './tree/place.ts'
import { useDrawer } from './tree/useDrawer.ts'
import { useSpecs } from './tree/useSpecs.ts'
import { useRoom } from './useRoom.ts'
import './icons.ts'
import './doc.css'

type MenuItems = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, unknown[]>

type PaneId = 'relations' | 'comments' | 'history'

type DocPageProps = {
  kind: DocKind
  record: Requirement | Blueprint
  edits: Edits
  isNew: boolean
  placeholder: string
  primary?: ReactElement<{ variant?: 'primary' | 'secondary'; reason?: string | null; 'aria-describedby'?: string }> | false | null
  hint?: string | null
  note?: ReactNode
  callout?: ReactNode
  properties: ReactNode
  menu?: MenuItems
  after?: ReactNode
  relations: RelationGroup[]
  history: ReactNode
}

type Mode = 'edit' | 'review'

const MODES = [{ value: 'review', label: 'Reviewing', icon: 'edit' }, { value: 'edit', label: 'Editing', icon: 'pencil' }]

const NONE: Criterion[] = []

export function DocPage({ kind, record, edits, isNew, placeholder, primary: nextStep, hint, note, callout, properties, menu = [], after, relations, history }: DocPageProps) {
  const { name, plural, collection } = KINDS[kind]
  const { id, key } = record
  const project = useStore(s => s.projects.find(p => p.id === record.project))
  const row = useRef<HTMLDivElement>(null)
  const column = useRef<HTMLDivElement>(null)
  const { room, beside } = useRoom(row)
  const [bar, setBar] = useState<Bar>(null)
  const [pane, setPane] = useState<PaneId | null>(null)
  const [whole, setWhole] = useState<string | null>(null)
  const criteria = 'criteria' in record ? record.criteria : NONE
  const content = useMemo(() => ({ title: record.title, body: record.body, criteria }), [record.title, record.body, criteria])
  const { changes } = useSuggestions(kind, id)
  const review = useReview({ kind, id, recordKey: key, value: content, changes })
  const [mode, setMode] = useState<Mode>(() => changes.length ? 'review' : 'edit')
  const reviewing = mode === 'review' && changes.length > 0
  const deciding = changes.length > 0 && (mode === 'edit' || !!review.active)
  const primary = nextStep && cloneElement(nextStep, { variant: deciding ? 'secondary' : 'primary' })
  const on = useMemo(() => ({ kind, id }), [kind, id])
  const comments = useDocComments(on, content)
  const [thread, setThread] = useState<string | null>(null)
  const { records, sections } = useSpecs(kind, record.project)
  const order = useMemo(() => treeOrder(sections), [sections])
  const at = order.indexOf(id)
  const keyOf = (one: string | undefined) => records.find(r => r.id === one)?.key
  const step = (by: number) => { const next = keyOf(order[at + by]); if (next) navigate(recordPath(kind, next)) }
  const inTree = at >= 0 && order.length > 1
  useHotkey('j', () => step(1), { enabled: inTree })
  useHotkey('k', () => step(-1), { enabled: inTree })
  useEffect(() => { if (!record.archivedAt) rememberOpen(kind, record.project, key) }, [kind, record.project, key, record.archivedAt])
  useEffect(() => { if (isNew) navigate(recordPath(kind, key), { replace: true }) }, [isNew, kind, key])
  const [selectTitle] = useState(isNew)

  useCopyKeys(kind, key)
  const options = usePopover<HTMLButtonElement>()
  const close = useCallback(() => { setPane(null); setThread(null) }, [])
  const toggle = (next: PaneId) => { setWhole(null); setPane(now => now === next ? null : next) }
  const paneButton = (next: PaneId, icon: string, label: string, count = 0) => (
    <IconButton icon={icon} label={label} pressed={pane === next} className={count ? 'doc-counted' : ''} onClick={() => toggle(next)}>
      {count > 0 && <span className="doc-count" aria-hidden="true">{count}</span>}
    </IconButton>
  )

  const drawer = useDrawer()
  const parents = holdersOf(records, id)
  const above = parents.slice(0, -1), parent = parents.at(-1)
  const showsDetails = beside && !pane
  const hintId = useId()
  const hintLine = primary && hint && <p className="fac-note doc-hint">{hint}</p>
  const headerPrimary = primary && hint && !primary.props.reason
    ? <Tooltip label={hint}><span className="doc-primary">{cloneElement(primary, { 'aria-describedby': hintId })}<span id={hintId} hidden>{hint}</span></span></Tooltip>
    : primary
  const details = <PropertyList className="iss-props">{properties}<LinkedBeside groups={relations} onAll={label => { setWhole(label); setPane('relations') }} /></PropertyList>
  const head = <>
    {!beside && (
      <div className="doc-facts">
        {room === 'small' && primary}
        {room === 'small' && hintLine}
        <PropertyList className="iss-inline">{properties}</PropertyList>
        {note && <p className="fac-note">{note}</p>}
      </div>
    )}
    <SaveProblem edits={edits} recordKey={key} />
    {record.archivedAt && (
      <Callout size="sm" title={`${key} is archived`}>
        <p>It’s hidden from the project’s list. Everything in it is kept.</p>
        <Button size="sm" onClick={() => editRecord(collection, id, { archivedAt: null })}>Restore</Button>
      </Callout>
    )}
    {!project && <Callout tone="pending" size="sm" icon="alert" title="This project was deleted"><p>{key} is kept, and you can still read, edit and copy it. Nothing new can start from it.</p></Callout>}
    {callout}
  </>
  return (
    <Panel className="doc-page" bodyClassName="doc-body" title={(
      <Crumbs
        items={[
          project ? { label: plural, ...(drawer && { to: listPath(kind, project.id) }) } : { label: 'Factory', to: FACTORY_START },
          ...(above.length && parent ? [{ label: <DocsAbove kind={kind} above={above} below={parent.title || parent.key} /> }] : []),
          ...(parent ? [{ label: parent.title, to: recordPath(kind, parent.key) }] : []),
          { label: <RecordCrumb record={record} /> },
        ]}
        after={<IconButton ref={options.ref} icon="more" label={`${name} options`} pressed={options.open} onClick={options.toggle} />} />
    )} actions={<>
      <SaveNote edits={edits} />
      {room !== 'small' && !showsDetails && headerPrimary}
      <div className="doc-panes" role="group" aria-label="Beside the text">
        {paneButton('relations', 'docRelations', 'Relations')}
        {paneButton('comments', 'chat', comments.open ? `Comments, ${comments.open} open` : 'Comments', comments.open)}
        {paneButton('history', 'clock', 'History')}
      </div>
      <AgentButton context={{ type: 'project', id: record.project }} />
    </>}>
      {options.open && (
        <Menu anchor={options.anchor} onClose={options.close} width={237} items={recordMenu({
          kind, record, open: true, archive: record.archivedAt ? null : () => archiveRecord(kind, record),
          own: [{ id: 'history', label: 'See history', icon: 'clock', onSelect: () => openRevisions(record) }, ...menu, ...(inTree ? [
            { id: 'next', label: `Next ${name.toLowerCase()}`, icon: 'chevronDown', shortcut: 'J', disabled: at >= order.length - 1, onSelect: () => step(1) },
            { id: 'previous', label: `Previous ${name.toLowerCase()}`, icon: 'chevronUp', shortcut: 'K', disabled: at <= 0, onSelect: () => step(-1) },
          ] : [])],
        })} />
      )}
      <FormatBar bar={bar} end={changes.length > 0 && <ToolbarSelect shrink label="Mode" value={mode} options={MODES} onChange={value => setMode(value as Mode)} />} />
      <div ref={row} className="doc-row" data-room={room ?? undefined}>
        <div className="doc-main">
          <div className="doc-scroll">
            <div ref={column} className="doc-column">
              {reviewing ? <ReviewText review={review} value={content}>{head}</ReviewText> : <>
                <Title className="doc-title type-title" label={`${name} title`} value={record.title} selected={selectTitle} onChange={title => edits.edit({ title })} />
                {head}
                <RecordBody id={id} value={record.body} placeholder={placeholder} controls={setBar} onChange={body => edits.edit({ body })} />
                {kind === 'requirement' && <TestedCriteria id={id} project={record.project} criteria={criteria} onChange={criteria => edits.edit({ criteria } as never)} />}
              </>}
              {after}
              {!reviewing && <CommentLayer on={on} project={record.project} content={content} column={column} comments={comments} active={thread} onActive={setThread} paneOpen={pane === 'comments'} onPane={room === 'small' ? undefined : () => setPane('comments')} onLink={bar && !bar.view.plain ? bar.run.link : undefined}
                onAsk={({ text }) => void actions.askLegan?.(undefined, { type: 'project', id: record.project, quote: { label: record.title, text } })} />}
            </div>
          </div>
          {mode === 'review' ? <ReviewBar review={review} /> : changes.length > 0 && <ReviewOffer count={changes.length} onReview={() => setMode('review')} />}
        </div>
        {showsDetails && (
          <aside className="doc-details" aria-label={`${name} details`}>
            {(primary || note) && <div className="fac-next">{primary}{hintLine}{note && <p className="fac-note">{note}</p>}</div>}
            {details}
          </aside>
        )}
        {pane && (
          <SidePane id="factory" initial={300} title={{ relations: 'Relations', comments: 'Comments', history: 'History' }[pane]} onClose={close}>
            {pane === 'relations' && <Relations groups={relations} whole={whole} empty="" />}
            {pane === 'comments' && <CommentsList comments={comments} content={content} active={thread} onActive={setThread} onQuote={one => { setThread(one.comment.id); scrollToThread(column.current, one) }} />}
            {pane === 'history' && history}
          </SidePane>
        )}
      </div>
    </Panel>
  )
}
