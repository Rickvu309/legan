import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ActionMenu, Avatar, Button, DURATION, EmptyState, Icon, IconButton, Popover, SegmentedControl, StatusIcon, Textarea, Tooltip, WorkSessionMark, WorkSpinner, confirmDialog, reduced, useCut, usePopover } from '../../../design-system'
import { hrefTo } from '../../../lib/router.ts'
import { getState, patch, useStore } from '../../../lib/store.ts'
import { AgentButton } from '../../../shell/AgentButton.tsx'
import { actions } from '../../../shell/actions.ts'
import { STATE_LABEL, latestRun, sessionMark, sessionState } from '../../../lib/agent/agentSession.ts'
import { documentRun } from './documentRun.js'
import { availableTeam } from '../../../lib/teamState.ts'
import { available } from '../../../lib/available.ts'
import { flushDocument, remote, same } from '../../../lib/remote/index.ts'
import { holdEdits } from './openEdits.js'
import { Editor, newBlock } from './Editor.jsx'
import { DocLayout, DocRail, rememberPosition, restorePosition } from './DocViews.jsx'
import { DocHistory } from './DocHistory.jsx'
import { KeptNote } from './KeptNote.jsx'
import { exportItems } from './documentMenu.js'
import { DeckBody, Presenter, SaveVersionControls } from './DeckDoc.jsx'
import { DeckReading } from './DeckReading.jsx'
import { isDeck, setSlides, versionsOf } from './deckModel.js'
import { addDocumentPage, cloneBlocks, setDocumentOwner, touch } from './DocumentActions.jsx'
import { canEditDocument, documentLocationChange, documentRole, documentTeam } from './documentState.js'
import { editorIdOf, ownerIdOf, personOf } from './documentPeople.js'
import { daysSince, editStamp, editedWhen, timeNow, todayLong, updatedDay } from './documentDates.js'
import { templateOf } from './documentWork.js'
import { threadTitle, workOf } from './documentMadeBy.js'
import { AskLeganButton, TemplateFields } from './TemplateDoc.jsx'
import { PickButton } from '../kit/pick.jsx'
import { editClaims } from './editClaims.js'
import { openLink } from './links.js'
import { slideReference, textReference } from './askAbout.js'
import { bringIntoView, useRunReview } from './RunReview.jsx'
import { changesText } from './runChanges.js'
import { markReviewed, useReviewRequest, useRunChanges } from './runReview.js'
import './DocumentSurface.css'

const bodyKey = bl => JSON.stringify(bl.map(({ id, ...rest }) => rest))

export function commitRevision(id) {
  if (!available('localDocuments')) return
  const d = getState().documents.find(x => x.id === id)
  if (!d?.revisions?.length) return
  if (bodyKey(d.body) === bodyKey(d.revisions[0].body)) return
  const n = d.revisions[0].n + 1
  const state = getState()
  if (!canEditDocument(d, state.session.me)) return
  const previous = state.settings.features?.documents?.history === false ? [] : d.revisions
  patch('documents', id, { revision: n, revisions: [{ n, who: state.session.me, date: todayLong(), time: d.saved || timeNow(), body: cloneBlocks(d.body) }, ...previous] })
}

export function settleDocument(id) {
  if (!id) return
  if (available('localDocuments')) commitRevision(id)
  else void flushDocument(id).catch(() => {})
}

export const canShowHistory = (doc, preferences) => !!doc && preferences?.history !== false
  && (isDeck(doc) || !available('localDocuments') || !!doc.revisions?.length)

const VIEW_LABELS = { reading: 'Reading', layout: 'Layout' }
const VIEW_ICONS = { reading: 'book', layout: 'dkLayoutColumns' }

const VIEWS = ['reading', 'layout']

export const defaultViewOf = doc => (isDeck(doc) ? 'layout' : 'reading')

export const READ_ONLY_ELSEWHERE = 'Read-only here. It’s open for editing elsewhere on this page.'

export const LEGAN_WORKING = 'Legan is working on this. Changes show when it finishes.'

function useLeaving(on) {
  const [leaving, setLeaving] = useState(false)
  const [was, setWas] = useState(on)
  if (was !== on) {
    setWas(on)
    setLeaving(!on && !reduced())
  }
  useEffect(() => {
    if (!leaving) return undefined
    const timer = setTimeout(() => setLeaving(false), DURATION.base)
    return () => clearTimeout(timer)
  }, [leaving])
  return leaving
}

const LEGAN_WORKING_SHORT = 'Legan is working'

function WorkingText() {
  const box = useRef(null)
  const short = useRef(null)
  const long = useRef(null)
  const [fit, setFit] = useState('long')
  useLayoutEffect(() => {
    const node = box.current
    const strip = node?.parentElement
    if (!strip) return undefined
    const measure = () => {
      const style = getComputedStyle(strip)
      const gap = parseFloat(style.columnGap) || 0
      const others = [...strip.children].filter(child => child !== node).reduce((sum, child) => sum + child.offsetWidth + gap, 0)
      const room = strip.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd) - others
      setFit(long.current.offsetWidth <= room ? 'long' : short.current.offsetWidth <= room ? 'short' : 'none')
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(strip)
    return () => observer.disconnect()
  }, [])
  return (
    <span ref={box} className="ds-working-text" title={LEGAN_WORKING} data-fit={fit}>
      <span ref={short} className="ds-working-short" aria-hidden={fit !== 'short' || undefined}>{LEGAN_WORKING_SHORT}</span>
      <span ref={long} className="ds-working-long" aria-hidden={fit === 'short' || undefined}>{LEGAN_WORKING}</span>
    </span>
  )
}

const DECK_STEPS = ['saved', 'present', 'ask', 'views', 'more', 'count', 'tight']
const DOCUMENT_STEPS = ['saved', 'ask', 'views', 'pages', 'count', 'tight']

function rowItems(parent) {
  return [...parent.children].flatMap(el => {
    const style = getComputedStyle(el)
    if (style.display === 'contents') return rowItems(el)
    return style.display !== 'none' && style.position !== 'absolute' && !el.classList.contains('spacer') && el.offsetWidth > 0 ? [el] : []
  })
}

function oneRow(bar) {
  const rects = rowItems(bar).map(el => el.getBoundingClientRect())
  if (rects.some(rect => rect.right > bar.getBoundingClientRect().right + 0.5)) return false
  const top = Math.min(...rects.map(rect => rect.bottom))
  return rects.every(rect => rect.top < top)
}

function useOneRow(anchor, shown, steps) {
  const [fitted, setFitted] = useState('')
  useLayoutEffect(() => {
    const bar = anchor.current?.parentElement
    if (!bar) return undefined
    const fit = () => {
      delete bar.dataset.fit
      let taken = 0
      while (taken < steps.length && !oneRow(bar)) {
        taken += 1
        bar.dataset.fit = steps.slice(0, taken).join(' ')
      }
      setFitted(bar.dataset.fit ?? '')
    }
    let frame = 0
    const later = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(fit)
    }
    fit()
    const resize = new ResizeObserver(later)
    resize.observe(bar)
    const change = new MutationObserver(later)
    change.observe(bar, { childList: true, subtree: true, characterData: true })
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      change.disconnect()
      delete bar.dataset.fit
      setFitted('')
    }
  }, [anchor, shown, steps])
  return fitted.split(' ')
}

function useRunLock(id, { stop }) {
  const working = useStore(s => documentRun(s, id))
  const runId = working ? latestRun(working).id : null
  const session = useRef(null)
  if (working) session.current = working.id
  const [atOpen] = useState(runId)
  const box = useRef(null)
  const [unlocked, setUnlocked] = useState(null)
  const locked = !!runId && unlocked !== runId
  const leaving = useLeaving(locked)
  const editAnyway = async () => {
    const yes = await confirmDialog({
      title: 'Edit while Legan is working?',
      body: 'Your edits save as usual. When Legan finishes, its result is kept as a separate version in Version history and does not replace your text.',
      confirm: 'Edit anyway',
      cancel: 'Keep waiting',
    })
    if (yes) setUnlocked(runId)
  }
  const line = (locked || leaving) && (
    <div ref={box} className={'ds-working' + (runId && runId !== atOpen ? ' fade-in' : '')} role="status" data-leaving={leaving ? '' : undefined} inert={leaving ? true : undefined}>
      <span className="ds-working-mark" aria-hidden="true"><WorkSpinner /></span>
      <WorkingText />
      {stop && actions.stopWork && <Button size="sm" onClick={() => actions.stopWork(session.current)}>Stop</Button>}
      <Button size="sm" onClick={editAnyway}>Edit anyway</Button>
    </div>
  )
  return { locked, line, busy: locked || leaving, box }
}

function updatedAgo(doc) {
  const at = editStamp(doc)
  const minutes = at && Math.floor((Date.now() - at) / 60000)
  if (at && minutes < 24 * 60) return minutes < 1 ? 'just now' : minutes < 60 ? minutes + 'min ago' : Math.floor(minutes / 60) + 'h ago'
  const days = daysSince(updatedDay(doc), at)
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days < 7 ? days + ' days ago' : days < 14 ? '1 week ago'
    : days < 30 ? Math.floor(days / 7) + ' weeks ago' : days < 60 ? '1 month ago' : Math.floor(days / 30) + ' months ago'
}

function useMinuteClock() {
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tick(n => n + 1), 30000)
    return () => clearInterval(timer)
  }, [])
}

const capital = text => text.charAt(0).toUpperCase() + text.slice(1)

const ownerItems = doc => getState().people.map(p => ({
  id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, checked: doc.owner === p.id, onSelect: () => setDocumentOwner(doc, p.id),
}))

function DocWork({ doc, onOpen }) {
  const sessions = useStore(s => s.agentSessions)
  const issues = useStore(s => s.issues)
  const { threads, items } = workOf(doc, sessions, issues)
  return (
    <>
      {items.length > 0 && (
        <div className="ws-mp-row">
          <span className="ws-mp-k">{items.length > 1 ? 'Linked issues' : 'Linked issue'}</span>
          <div className="ws-mp-list">
            {items.map(issue => (
              <a key={issue.id} className="ws-mp-v" href={hrefTo('/issue/' + issue.id)} onClick={onOpen('/issue/' + issue.id)}>
                <StatusIcon status={issue.status} /><b>{issue.id}</b><small className="ws-mp-cut">{issue.title}</small>
              </a>
            ))}
          </div>
        </div>
      )}
      {threads.length > 0 && (
        <div className="ws-mp-row">
          <span className="ws-mp-k">{threads.length > 1 ? 'Threads' : 'Thread'}</span>
          <div className="ws-mp-list">
            {threads.map(t => (
              <a key={t.id} className="ws-mp-v" href={hrefTo('/workbench/' + t.id)} onClick={onOpen('/workbench/' + t.id)}>
                <WorkSessionMark status={sessionMark(t)} done={!!t.doneAt} icon="server" /><b className="ws-mp-cut">{threadTitle(t, issues)}</b><small>{STATE_LABEL[sessionState(t)]}</small>
              </a>
            ))}
          </div>
        </div>
      )}
    </>
  )
}

function DocMeta({ doc, readOnly, onHistory, onOpenPage }) {
  const pop = usePopover()
  const open = path => e => { pop.close(); openLink(path, onOpenPage)(e) }
  const people = useStore(s => s.people)
  const me = useStore(s => s.session.me)
  useMinuteClock()
  const last = doc.revisions?.[0]
  const { person: owner, name: ownerName } = personOf(ownerIdOf(doc), people, me)
  const { person: editor, name: editorName } = personOf(editorIdOf(doc), people, me)
  const editedAt = doc.touched ? `${updatedDay(doc)}, ${doc.saved || timeNow()}` : last ? last.date.replace(/, \d{4}$/, '') + (last.time ? ', ' + last.time : '') : editedWhen(doc)
  const when = updatedAgo(doc)
  return (
    <>
      {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
      <button ref={pop.ref} type="button" className="ws-doc-meta" aria-haspopup="dialog" aria-expanded={pop.open} onClick={pop.toggle}>
        <span className="ws-doc-meta-face" aria-hidden="true">{doc.draft ? <Icon name="shield" /> : <Avatar person={editor} size={14} />}</span>
        <span className="sr-only">Document metadata; </span>
        <span>{doc.draft ? `Private draft, updated ${when}` : `Updated ${when}`}</span>
        <span className="sr-only">; Owned by {ownerName}</span>
      </button>
      {pop.open && (
        <Popover anchor={pop.anchor} onClose={pop.close} className="ws-metapop" label="Document metadata">
          <div className="ws-mp-row">
            <span className="ws-mp-k">Owned by</span>
            {readOnly
              ? <span className="ws-mp-v"><Avatar person={owner} size={14} /><b>{owner ? ownerName : capital(ownerName)}</b></span>
              : <PickButton className="ws-mp-v" items={ownerItems(doc)} search placeholder="Change owner…" width={220} label="Owned by:">
                <Avatar person={owner} size={14} /><b>{owner ? ownerName : capital(ownerName)}</b><Icon name="chevronDown" />
              </PickButton>}
          </div>
          <div className="ws-mp-row">
            <span className="ws-mp-k">Last edit by</span>
            {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
            <button type="button" className="ws-mp-v" disabled={!onHistory} onClick={() => { pop.close(); onHistory() }}>
              <span className="sr-only">Last edit by </span><Avatar person={editor} size={14} /><b>{editor ? editorName : capital(editorName)}</b><small>{editedAt}</small>
              {onHistory && <span className="sr-only">. Open document history</span>}
            </button>
          </div>
          <DocWork doc={doc} onOpen={open} />
        </Popover>
      )}
    </>
  )
}

function CutTip({ name, whole = '', children }) {
  const [ref, cut] = useCut()
  return <Tooltip label={cut ? name : whole}>{children(ref)}</Tooltip>
}

function ScopeChip({ icon, label, items, readOnly, className = '' }) {
  return (
    <CutTip name={label}>
      {ref => {
        const inner = <><Icon name={icon} /><span ref={ref} className="ws-chip-cut">{label}</span></>
        if (readOnly) return <span className="ws-chip">{inner}</span>
        return <PickButton className={'ws-chip ' + className} items={items} width={216} search placeholder="Search…">{inner}</PickButton>
      }}
    </CutTip>
  )
}

function DeckChips({ doc, readOnly, onOpenPage }) {
  const sessions = useStore(s => s.agentSessions)
  const issues = useStore(s => s.issues)
  const work = workOf(doc, sessions, issues)
  const { items } = work
  const chat = !items.length && work.chat
  const project = useStore(s => doc.project ? s.projects.find(p => p.id === doc.project) : undefined)
  const teamId = useStore(s => documentTeam(doc, s.projects))
  const team = useStore(s => s.teams.find(t => t.id === teamId && availableTeam(t)))
  const place = changes => patch('documents', doc.id, current => documentLocationChange(current, changes, getState().projects))
  const { projects, teams: allTeams } = getState()
  const teams = allTeams.filter(availableTeam)
  const projectItems = [
    { id: 'none', label: 'No project', checked: !doc.project, onSelect: () => place({ project: undefined }) },
    ...projects.map(p => ({ id: p.id, label: p.name, icon: 'projects', checked: doc.project === p.id, onSelect: () => place({ project: p.id, team: p.team, draft: false, visibility: teams.find(t => t.id === p.team)?.name || 'Restricted' }) })),
  ]
  const teamItems = [
    { id: 'none', label: 'No team', checked: !team, onSelect: () => place({ team: undefined, project: undefined, visibility: 'Restricted', draft: !doc.access }) },
    ...teams.map(t => ({ id: t.id, label: t.name, icon: t.icon, checked: team?.id === t.id, onSelect: () => place({ team: t.id, project: project?.team === t.id ? project.id : undefined, draft: false, visibility: t.name }) })),
  ]
  return (
    <div className="ws-doc-chips">
      <ScopeChip readOnly={readOnly} icon="projects" label={project?.name || 'Add project'} items={projectItems} className={project ? '' : 'noval'} />
      {(team || !readOnly) && <ScopeChip readOnly={readOnly} icon={team?.id === 'fin' ? 'finance' : team?.icon || 'teamClient'} label={team?.name || 'Add team'} items={teamItems} className={team ? '' : 'noval'} />}
      {items.map(issue => <a key={issue.id} className="ws-chip" href={hrefTo('/issue/' + issue.id)} onClick={openLink('/issue/' + issue.id, onOpenPage)}><StatusIcon status={issue.status} />{issue.id}</a>)}
      {chat && <CutTip name={threadTitle(chat, issues)}>{ref => <a className="ws-chip" href={hrefTo('/workbench/' + chat.id)} onClick={openLink('/workbench/' + chat.id, onOpenPage)}><WorkSessionMark status={sessionMark(chat)} done={!!chat.doneAt} icon="server" /><span ref={ref} className="ws-chip-cut">{threadTitle(chat, issues)}</span></a>}</CutTip>}
    </div>
  )
}

function useSameList(select) {
  const last = useRef([])
  return useStore(s => {
    const next = select(s)
    const kept = last.current
    if (next.length === kept.length && next.every((x, i) => x === kept[i])) return kept
    last.current = next
    return next
  })
}

function useEditClaim(id, wanted) {
  const [token] = useState(() => ({}))
  const holder = useSyncExternalStore(editClaims.subscribe, () => (id ? editClaims.holder(id) : null))
  useLayoutEffect(() => {
    if (!id || !wanted) return undefined
    return () => editClaims.release(id, token)
  }, [id, wanted, token])
  useLayoutEffect(() => {
    if (id && wanted && holder === null) editClaims.claim(id, token)
  }, [id, wanted, holder, token])
  if (!wanted) return { editing: false, elsewhere: false }
  if (!id) return { editing: true, elsewhere: false }
  return { editing: holder === null || holder === token, elsewhere: holder !== null && holder !== token }
}

function useBodyEditing({ id, doc, newDocument }) {
  const idRef = useRef(id)
  if (id) idRef.current = id
  const [title, setTitle] = useState(doc?.title || '')
  const titleRef = useRef(title)
  const pending = useRef(null)
  const timer = useRef(0)
  const shown = useRef(doc ? doc.body : null)

  const ensure = (t, body) => {
    if (idRef.current) return idRef.current
    const made = newDocument?.create(t, body)
    if (made) {
      idRef.current = made
      if (pending.current) remote()?.pin('documents', made, { body })
    }
    return made
  }
  const flush = (leaving = false) => {
    clearTimeout(timer.current)
    if (!pending.current) return
    const body = pending.current
    pending.current = null
    const empty = body.every(b => b.type === 'p' && !b.text)
    if (!idRef.current && empty && !titleRef.current.trim()) return
    const nid = ensure(titleRef.current, body)
    if (!nid) return
    const client = remote()
    client?.arm('documents', nid, { body })
    try {
      patch('documents', nid, leaving ? { body } : { body, ...touch() })
    } finally {
      client?.unpin('documents', nid)
    }
  }
  const leave = () => flush(true)
  const onBody = body => {
    if (!pending.current && idRef.current) remote()?.pin('documents', idRef.current, shown.current === null ? undefined : { body: shown.current })
    pending.current = body
    shown.current = body
    clearTimeout(timer.current)
    timer.current = setTimeout(flush, 350)
  }
  const onTitle = v => {
    setTitle(v)
    titleRef.current = v
    const current = idRef.current && getState().documents.find(d => d.id === idRef.current)
    if (idRef.current) patch('documents', idRef.current, { title: v.trim() || 'Untitled', ...(isDeck(current) && { autoTitle: false }), ...touch() })
    else if (v.trim()) ensure(v, pending.current || [newBlock()])
  }

  useEffect(() => () => {
    flush()
    settleDocument(idRef.current)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (available('localDocuments')) return undefined
    const hidden = () => { if (document.visibilityState === 'hidden') leave() }
    document.addEventListener('visibilitychange', hidden, { capture: true })
    addEventListener('pagehide', leave, { capture: true })
    return () => {
      document.removeEventListener('visibilitychange', hidden, { capture: true })
      removeEventListener('pagehide', leave, { capture: true })
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [incoming, setIncoming] = useState(null)
  useEffect(() => {
    if (!doc || pending.current) return
    if (shown.current === null || same(shown.current, doc.body)) { shown.current = doc.body; return }
    setIncoming(doc.body)
  }, [doc?.body]) // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (incoming) shown.current = incoming
  }, [incoming])
  const titleField = useRef(null)
  useEffect(() => {
    if (!doc || doc.title === (titleRef.current.trim() || 'Untitled') || titleField.current === document.activeElement) return
    titleRef.current = doc.title
    setTitle(doc.title)
  }, [doc?.title]) // eslint-disable-line react-hooks/exhaustive-deps

  const addPage = open => {
    flush()
    const parent = ensure(titleRef.current, pending.current || [newBlock()])
    if (parent) addDocumentPage(parent, open)
  }

  const latest = useRef(flush)
  latest.current = flush
  useEffect(() => holdEdits({ id: () => idRef.current, flush: () => latest.current() }), []) // eslint-disable-line react-hooks/exhaustive-deps

  return { idRef, title, titleRef, titleField, onTitle, onBody, flush, incoming, addPage }
}

function useRunMarks(doc, busy) {
  const [reviewing, setReviewing] = useState(null)
  const changes = useRunChanges(doc, null, { skipReviewed: !reviewing })
  const [asked, take] = useReviewRequest(doc?.id)
  const [watched, setWatched] = useState(false)
  if (busy && !watched) setWatched(true)
  useEffect(() => {
    if (!asked) return
    take()
    setReviewing({ n: asked.n })
  }, [asked]) // eslint-disable-line react-hooks/exhaustive-deps
  const { span } = changes
  const offered = !!span?.current && !changes.created && (!changes.reviewed || !!reviewing) && changes.count > 0 && !busy
  const shown = offered && !reviewing
  const dismiss = () => {
    if (span) markReviewed(doc.id, span.after.n)
    setReviewing(null)
  }
  const group = offered && (
    <div className="ds-changes" role="group" aria-label="Changes from Legan">
      <Button size="sm" kind="ghost" aria-pressed={!!reviewing} aria-label={`Review ${changesText(changes.count)}`} onClick={() => setReviewing(reviewing ? null : { n: null })}>
        <span className="ds-changes-mark" aria-hidden="true" /><span><span className="ds-changes-verb">Review </span>{changesText(changes.count)}</span>
      </Button>
      {!reviewing && <IconButton size="sm" kind="ghost" icon="close" label="Dismiss changes" onClick={dismiss} />}
    </div>
  )
  return {
    marked: shown ? changes.marked : undefined,
    arrived: watched,
    group,
    reviewing,
    closeReview: () => setReviewing(null),
    editing: () => { if (shown) dismiss() },
  }
}

function ArrangeSurface({ toolbar, body, bodyClassName }) {
  return (
    <div className="ds">
      {toolbar && <div className="ds-tools">{toolbar}</div>}
      <div className={'ds-body ' + bodyClassName}>{body}</div>
    </div>
  )
}

export function DocumentSurface(props) {
  const shown = useRef({ id: props.id, key: 0 })
  if (props.id !== shown.current.id) shown.current = { id: props.id, key: shown.current.id ? shown.current.key + 1 : shown.current.key }
  return <Surface key={shown.current.key} {...props} />
}

function Surface({ id, view: asked, onViewChange, history = false, onHistoryChange, mode = 'edit', ask = true, onAskLegan, onAskAbout, onOpenPage, onComparing, newDocument, onPrint, stopInReply = false, ref, children = ArrangeSurface }) {
  const doc = useStore(s => (id ? s.documents.find(d => d.id === id) : undefined))
  const me = useStore(s => s.session.me)
  const preferences = useStore(s => s.settings.features?.documents)
  const template = useStore(s => templateOf(doc, s))
  const pages = useSameList(s => (id ? s.documents.filter(d => d.parent === id && documentRole(d, s.session.me)) : []))
  const role = doc && documentRole(doc, me)
  const deck = isDeck(doc)
  const view = VIEWS.includes(asked) ? asked : defaultViewOf(doc)
  const claim = useEditClaim(doc ? id : null, mode === 'edit' && role !== 'Can view')
  const lock = useRunLock(doc ? id : null, { stop: !stopInReply })
  const readOnly = !claim.editing || lock.locked
  const editing = useBodyEditing({ id, doc, newDocument })
  const marks = useRunMarks(doc, lock.busy)
  const { idRef, titleRef, titleField, flush } = editing
  const { title } = editing
  const reviewCol = useRef(null)
  const review = useRunReview({
    doc, readOnly, col: reviewCol,
    reviewing: view === 'reading' ? marks.reviewing : null,
    onClose: refocus => {
      const host = reviewCol.current?.closest('.ds, .panel')
      marks.closeReview()
      if (refocus) requestAnimationFrame(() => (host?.querySelector('.ds-changes [aria-pressed]') || host?.querySelector('[role=radiogroup] [aria-checked=true]'))?.focus())
    },
  })
  const comparing = review.shows ? (review.use ? 'use' : 'show') : null
  useEffect(() => {
    onComparing?.(comparing)
    return () => onComparing?.(null)
  }, [comparing, onComparing])
  const revealed = useRef(false)
  useEffect(() => {
    if (!marks.arrived || !marks.marked?.size || revealed.current) return
    revealed.current = true
    const first = reviewCol.current?.querySelector('[data-changed]')
    if (first) bringIntoView(first)
  }, [marks.arrived, marks.marked])
  const touched = () => { marks.editing(); if (review.active) review.editing() }
  const onTitle = v => { touched(); editing.onTitle(v) }
  const onBody = body => { touched(); editing.onBody(body) }
  const first = useRef(null)
  const docRoot = useRef(null)
  const outlineRail = useRef(null)
  const rowEnd = useRef(null)
  const [rail, setRail] = useState(null)
  const railed = deck && view === 'layout'
  useLayoutEffect(() => {
    const strip = lock.box.current
    const edge = railed ? rail : null
    if (!strip || !edge) return undefined
    const bar = strip.offsetParent
    const place = () => { strip.style.insetInlineStart = edge.getBoundingClientRect().right - bar.getBoundingClientRect().left + parseFloat(getComputedStyle(bar).paddingInlineStart) + 'px' }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(edge)
    observer.observe(bar)
    return () => {
      observer.disconnect()
      strip.style.insetInlineStart = ''
    }
  }, [railed, rail, lock.busy, lock.box])
  const position = useRef(null)
  const controls = useRef(null)
  const [print, setPrint] = useState(false)
  const [slide, setSlide] = useState(null)
  const [presenting, setPresenting] = useState(false)
  const [flagged, setFlagged] = useState(false)
  const showHistory = history && !!doc && preferences?.history !== false
  const shorter = useOneRow(rowEnd, `${deck}-${view}-${showHistory}`, deck ? DECK_STEPS : DOCUMENT_STEPS)

  useLayoutEffect(() => {
    if (view === 'reading' && docRoot.current) restorePosition(docRoot.current, position)
  }, [view])
  useEffect(() => {
    if (marks.reviewing && view !== 'reading') onViewChange?.('reading')
  }, [marks.reviewing]) // eslint-disable-line react-hooks/exhaustive-deps

  const changeView = next => {
    if (view === 'reading' && !review.kept) marks.closeReview()
    if (next === view) return
    flush()
    if (docRoot.current) position.current = rememberPosition(docRoot.current)
    onViewChange?.(next)
  }
  const printLayout = () => {
    changeView('layout')
    setPrint(true)
  }
  const openHistory = () => {
    flush()
    settleDocument(idRef.current)
    onHistoryChange?.(true)
  }
  useImperativeHandle(ref, () => ({
    flush: () => flush(),
    focusTitle: () => { titleField.current?.focus(); titleField.current?.select() },
    flagMissingFields: () => setFlagged(true),
    print: () => printLayout(),
    useKept: () => review.use?.(),
    outline: () => outlineRail.current?.outline() ?? null,
  }))

  const askLegan = () => onAskLegan?.({ id: idRef.current, title: titleRef.current.trim() })
  const askAbout = reference => { if (reference) onAskAbout({ ...reference, documentId: doc.id }) }
  const askText = onAskAbout && doc ? picked => askAbout(textReference({ ...picked, title: titleRef.current })) : undefined
  const askSlide = onAskAbout && doc ? slideId => askAbout(slideReference(doc.slides || [], slideId)) : undefined

  if (id && !doc) return children({ toolbar: null, bodyClassName: '', body: <EmptyState compact title="Document not found" text="It may have been deleted." /> })
  if (doc && !role) return children({ toolbar: null, bodyClassName: '', body: <EmptyState compact title="You can’t open this document" text="Ask its owner to share it with you." /> })

  const note = claim.elsewhere && <span className="ds-note" role="status"><Icon name="info" />{READ_ONLY_ELSEWHERE}</span>
  const canHistory = canShowHistory(doc, preferences)
  const viewSwitch = doc && (
    <SegmentedControl label="View" variant="pills" className="ds-views" value={view} onChange={changeView}
      options={VIEWS.map(v => ({ id: v, label: VIEW_LABELS[v], icon: VIEW_ICONS[v], tip: shorter.includes('views') && VIEW_LABELS[v] }))} />
  )
  const askButton = !ask ? null : (deck || template) && !readOnly ? <AskLeganButton doc={doc} /> : <AgentButton className="ws-agent" context={{ type: 'document', id: doc?.id }} />

  const historyDialog = showHistory && (deck || !available('localDocuments') || !!doc.revisions?.length)
    && <DocHistory key={deck ? versionsOf(doc)[0]?.n : doc.revision} doc={doc} readOnly={readOnly} onClose={() => onHistoryChange?.(false)} />

  const runLine = <><div className="spacer" ref={rowEnd} />{!lock.busy && marks.group}</>
  const showVersions = deck ? () => onHistoryChange?.(true) : openHistory
  const historyItem = canHistory && { id: 'history', label: 'Version history', icon: 'docHistory', onSelect: showVersions }
  const historyButton = canHistory && <IconButton icon="docHistory" kind="secondary" className="ds-history" label="Version history" onClick={showVersions} />

  if (deck) {
    const download = exportItems(doc, { flush, onFill: () => setFlagged(true), onPrint: onPrint ?? printLayout })?.[0]
    const deckToolbar = (
      <>
        {viewSwitch}
        {note}
        {runLine}
        {!review.shows && <SaveVersionControls doc={doc} readOnly={readOnly || lock.busy} onOpenHistory={() => onHistoryChange?.(true)} />}
        {historyButton}
        <Button kind="primary" icon="dkPresent" className="ds-present" aria-label="Present" onClick={() => setPresenting(true)}><span className="ds-present-label">Present</span></Button>
        {download && <IconButton icon="wsDownload" kind="secondary" className="ds-download" label={download.label} onClick={download.onSelect} />}
        <ActionMenu className="ds-more" kind="secondary" label="More" width={200}
          items={[historyItem, { id: 'present', label: 'Present', icon: 'dkPresent', onSelect: () => setPresenting(true) }, download && { ...download, icon: 'wsDownload' }].filter(Boolean)} />
        {askButton}
        {lock.line}
      </>
    )
    const presenter = presenting && <Presenter slides={doc.slides} start={Math.max(0, doc.slides.findIndex(s => s.id === slide))} onClose={() => setPresenting(false)} />
    if (view === 'reading') {
      return children({
        bodyClassName: '',
        toolbar: deckToolbar,
        body: (
          <>
            <div className={'ws-doc' + (review.active ? ' ws-reviewing' : '')}>
              <div className="ws-doc-col" ref={reviewCol}>
                <KeptNote doc={doc} onCompare={openHistory} className="in-col" />
                <span className="ws-doc-icon" aria-hidden="true"><Icon name="deck" size={24} /></span>
                <Textarea ref={titleField} bare autoSize data-block="title" rows={1} className="ws-doc-title type-title" value={title} placeholder="Untitled deck" aria-label="Title" readOnly={readOnly || !!review.shows}
                  onChange={e => onTitle(e.target.value.replace(/\n/g, ' '))} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} />
                <div className="ws-doc-metarow"><DocMeta doc={doc} readOnly={readOnly} onOpenPage={onOpenPage} />{review.lead}</div>
                <DeckReading slides={review.shows ?? doc.slides} title={doc.title} onChange={readOnly || review.shows ? undefined : slides => { touched(); setSlides(doc.id, slides) }}
                  changed={review.marked ?? marks.marked} marksArrived={marks.arrived} reviewing={review.active} onOpenSlide={slideId => { setSlide(slideId); changeView('layout') }} onAsk={askSlide} />
                {review.layer}
              </div>
            </div>
            {review.dock}
            {presenter}
            {historyDialog}
          </>
        ),
      })
    }
    return children({
      bodyClassName: 'dk-doc-body',
      toolbar: deckToolbar,
      body: (
        <>
          <DeckBody doc={doc} readOnly={readOnly} selected={slide} onSelect={setSlide} onAsk={askSlide} railRef={setRail} head={
            <div className="dk-head">
              <KeptNote doc={doc} onCompare={openHistory} className="in-head" />
              <Textarea ref={titleField} bare autoSize data-block="title" rows={1} className="dk-title type-title" value={title} placeholder="Untitled deck" aria-label="Title" readOnly={readOnly || !!review.shows}
                onChange={e => onTitle(e.target.value.replace(/\n/g, ' '))} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} />
              <DeckChips doc={doc} readOnly={readOnly} onOpenPage={onOpenPage} />
            </div>
          } />
          {presenter}
          {historyDialog}
        </>
      ),
    })
  }

  const toolbar = (
    <>
      {viewSwitch}
      {note}
      {runLine}
      {doc && canHistory && !review.shows && <SaveVersionControls doc={doc} readOnly={readOnly || lock.busy} onOpenHistory={openHistory} />}
      {doc && historyButton}
      {doc && view === 'layout' && <div className="dl-slot" ref={controls} />}
      {askButton}
      {lock.line}
    </>
  )
  if (view === 'layout' && doc) {
    return children({
      toolbar,
      bodyClassName: 'ws-layout-body',
      body: (
        <>
          <DocLayout doc={doc} controls={controls} root={docRoot} position={position} print={print} onPrinted={() => setPrint(false)} />
          {historyDialog}
        </>
      ),
    })
  }

  const leaveField = e => {
    if (e.key !== 'Escape' || e.defaultPrevented || !(e.target.isContentEditable || e.target.matches('textarea, input'))) return
    e.preventDefault()
    e.target.blur()
  }
  return children({
    toolbar,
    bodyClassName: '',
    body: (
      <>
        {doc && <DocRail key={doc.id} ref={outlineRail} blocks={doc.body || []} root={docRoot} />}
        <div className={'ws-doc' + (review.active ? ' ws-reviewing' : '')} ref={docRoot} onKeyDown={leaveField}>
          <div className="ws-doc-col" ref={reviewCol}>
            <span className="ws-doc-icon" aria-hidden="true"><Icon name="docRow" size={24} /></span>
            <div className="ws-doc-titlerow">
              <Textarea ref={titleField} bare autoSize data-block="title" rows={1} className="ws-doc-title type-title" value={title} placeholder="Untitled" aria-label="Title" readOnly={readOnly || !!review.shows} autoFocus={!id}
                onChange={e => onTitle(e.target.value.replace(/\n/g, ' '))} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); first.current?.querySelector('[contenteditable]')?.focus() } }} />
              {claim.editing && onOpenPage && !review.shows && <Button kind="ghost" icon="plus" className="ws-addpage" disabled={lock.locked} onClick={() => editing.addPage(onOpenPage)}>Add page</Button>}
            </div>
            <div className="ws-doc-metarow">
              {doc ? <DocMeta doc={doc} readOnly={readOnly} onHistory={canHistory ? openHistory : undefined} onOpenPage={onOpenPage} />
                : newDocument && <span className="ws-doc-meta wx-static"><Icon name={newDocument.icon} />{newDocument.label}</span>}
              {review.lead}
            </div>
            {!!pages.length && (
              <div className="ws-doc-pages" role="group" aria-label="Pages">
                {pages.map(d => <a key={d.id} className="ws-doc-page" href={hrefTo('/document/' + d.id)} onClick={openLink('/document/' + d.id, onOpenPage)}><Icon name="docRow" />{d.title}</a>)}
              </div>
            )}
            {template && <div className="ws-doc-chips"><CutTip name={template.standard ? <span>{template.name}<br /><span className="ws-tip-standard">{template.standard}</span></span> : template.name} whole={template.standard}>{ref => <span className="ws-chip ws-tchip"><Icon name="template" /><span ref={ref} className="ws-chip-cut">{template.name}</span></span>}</CutTip></div>}
            {template && <TemplateFields doc={doc} template={template} readOnly={readOnly} flagged={flagged} />}
            <div className="ws-doc-body" ref={first}>
              <Editor key={(doc?.restoredAt || 0) + (review.shows ? ':kept' : '')} initial={review.shows ?? doc?.body ?? []} incoming={review.shows ? undefined : editing.incoming} onChange={onBody} onAskLegan={askLegan} onAskAbout={askText} onOpenPage={onOpenPage} readOnly={readOnly || !!review.shows}
                changed={view === 'reading' ? review.marked ?? marks.marked : undefined} marksArrived={marks.arrived} />
            </div>
            {review.layer}
          </div>
        </div>
        {review.dock}
        {historyDialog}
      </>
    ),
  })
}
