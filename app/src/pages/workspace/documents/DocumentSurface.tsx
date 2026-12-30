import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ComponentProps, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode, Ref, RefObject } from 'react'
import type { AgentSession, Block, Doc, PaintedDeck } from '../../../../../shared/index.ts'
import { ActionMenu, Avatar, Button, DURATION, EmptyState, Icon, IconButton, Popover, SegmentedControl, StatusIcon, Textarea, Tooltip, WorkSessionMark, WorkSpinner, confirmDialog, reduced, useCut, usePopover } from '../../../design-system/index.ts'
import { cutTitle, titleTooLong } from '../../../lib/titles/titles.ts'
import { hrefTo } from '../../../lib/router.ts'
import { getState, patch, useStore } from '../../../lib/store.ts'
import type { AppState } from '../../../lib/store.ts'
import { markTold } from '../../../lib/told/told.ts'
import { AgentButton } from '../../../shell/AgentButton.tsx'
import { actions } from '../../../shell/actions.ts'
import { STATE_LABEL, latestRun, sessionMark, sessionState } from '../../../lib/agent/agentSession.ts'
import { useWaiting, waitingText } from '../../../lib/waiting/waiting.ts'
import { documentLanguage } from './documentLanguage.ts'
import { documentRun } from './documentRun.ts'
import { availableTeam } from '../../../lib/teamState.ts'
import { available } from '../../../lib/available.ts'
import { flushDocument, remote, same } from '../../../lib/remote/index.ts'
import { holdEdits } from './openEdits.ts'
import { leavesField } from './oneLineKeys.ts'
import { Editor, newBlock } from './Editor.tsx'
import { createLiveHeadings } from './liveHeadings.ts'
import { DocRail, rememberPosition, restorePosition } from './DocViews.tsx'
import { DocHistory } from './DocHistory.tsx'
import { EditNotice } from './EditNotice.tsx'
import { KeptNote } from './KeptNote.tsx'
import { exportItems } from './documentMenu.ts'
import { DeckBody, Presenter, SaveVersionControls } from './DeckDoc.tsx'
import { DeckReading } from './DeckReading.tsx'
import { PaintedDeckBody, PaintedReading } from './PaintedDeckBody.tsx'
import { isPainted, keptHere, prebuiltDeck, type AnySlide, type ShownDoc } from './anySlide.ts'
import { usePaintedDeck } from './paintedDeck.ts'
import { isDeck, setSlides, versionsOf } from './deckModel.ts'
import { addDocumentPage, cloneBlocks, setDocumentOwner, touch } from './DocumentActions.tsx'
import { moveDocument } from './documentAccess.ts'
import { canEditDocument, documentPermissions, documentRole, documentTeam, toPrivate, withoutProject } from './documentState.ts'
import type { LocationChange } from './documentState.ts'
import { editorIdOf, ownerIdOf, personOf } from './documentPeople.ts'
import { daysSince, editStamp, editedWhen, timeNow, todayLong, updatedDay } from './documentDates.ts'
import { templateOf } from './documentWork.ts'
import { threadTitle, workOf } from './documentMadeBy.ts'
import { AskLeganButton, TemplateFields } from './TemplateDoc.tsx'
import { PickButton } from '../kit/pick.tsx'
import { editClaims } from './editClaims.ts'
import { documentPath, openLink, type DocumentHome } from './links.ts'
import { slideReference, textReference } from './askAbout.ts'
import { bringIntoView, useRunReview } from './RunReview.tsx'
import { changesText } from './runChanges.ts'
import { useServerVersions } from './serverVersions.ts'
import { localDocumentHeader, newestApplied } from './versionHistory.ts'
import { markReviewed, useReviewRequest, useRunChanges } from './runReview.ts'
import './DocumentSurface.css'

type SessionStatus = ComponentProps<typeof WorkSessionMark>['status']

const ThreadMark = ({ session }: { session: AgentSession }) => (
  <WorkSessionMark status={useWaiting(session) ? 'waiting' : sessionMark(session) as SessionStatus} done={!!session.doneAt} icon="server" />
)

const ThreadState = ({ session }: { session: AgentSession }) => <small>{STATE_LABEL[useWaiting(session) ? 'waiting' : sessionState(session)]}</small>

type Face = ComponentProps<typeof Avatar>['person']

type MenuItem = Extract<NonNullable<ComponentProps<typeof ActionMenu>['items']>, unknown[]>[number]

type Preferences = NonNullable<AppState['settings']['features']>['documents']

type Outline = { headings: { id: string; text: string; level: number }[]; jump: (id: string) => void }

export type SurfaceHandle = {
  flush: () => void
  focusTitle: () => void
  flagMissingFields: () => void
  print: () => void
  useKept: () => void
  outline: () => Outline | null
}

type SurfaceParts = { toolbar: ReactNode; body: ReactNode; bodyClassName: string }

type Quote = ReturnType<typeof textReference> & { documentId: string }

type NewDocument = { create: (title: string, body: Block[]) => string | null | undefined; icon: string; label: ReactNode }

type LiveDeck = { doc: Doc; deck: PaintedDeck; session: Pick<AgentSession, 'id' | 'runs'>; note?: string | undefined; line: string }

type Props = {
  id: string | null | undefined
  controls?: ComponentProps<typeof Editor>['controls']
  view?: string | undefined
  onViewChange?: ((view: string) => void) | undefined
  history?: boolean | undefined
  onHistoryChange?: ((open: boolean) => void) | undefined
  mode?: string | undefined
  ask?: boolean | undefined
  onAskLegan?: ((asked: { id: string | null | undefined; title: string }) => void) | undefined
  onAskAbout?: ((quote: Quote) => void) | undefined
  onOpenPage?: ((path: string) => void) | undefined
  onComparing?: ((comparing: 'use' | 'show' | null) => void) | undefined
  newDocument?: NewDocument | undefined
  home?: DocumentHome | undefined
  onPrint?: (() => void) | undefined
  stopInReply?: boolean | undefined
  liveDeck?: LiveDeck | null | undefined
  ref?: Ref<SurfaceHandle> | RefObject<Partial<SurfaceHandle> | null> | undefined
  children?: ((parts: SurfaceParts) => ReactNode) | undefined
}

const bodyKey = (bl: Block[]) => JSON.stringify(bl.map(({ id, ...rest }) => rest))

export function commitRevision(id: string) {
  if (!available('localDocuments')) return
  const d = getState().documents.find(x => x.id === id)
  if (!d?.revisions?.length) return
  if (bodyKey(d.body!) === bodyKey(d.revisions[0]!.body)) return
  const n = d.revisions[0]!.n + 1
  const state = getState()
  if (!canEditDocument(d, state.session)) return
  const previous = state.settings.features?.documents?.history === false ? [] : d.revisions
  patch('documents', id, { revision: n, revisions: [{ n, who: state.session.me, date: todayLong(), time: d.saved || timeNow(), title: d.title, body: cloneBlocks(d.body!) }, ...previous] })
}

export function settleDocument(id: string | null | undefined) {
  if (!id) return
  if (available('localDocuments')) commitRevision(id)
  else void flushDocument(id).catch(() => {})
}

const CLICK_WITHIN_MS = 300
const CONTROL = 'a, button, input, select, [role=checkbox], [role=button]'
let restoreAsked = false
let waiting = false
function restoreNow(id: string, pressed: { current: boolean }) {
  if (restoreAsked || !remote()) return
  restoreAsked = true
  pressed.current = true
  void flushDocument(id).catch(() => {})
  setTimeout(() => { pressed.current = false })
}
function restoreAfter(by: 'press' | 'focus', id: string | null | undefined, pressed: { current: boolean }) {
  if (restoreAsked || waiting || !id) return
  waiting = true
  const heard = new AbortController()
  const now = () => {
    if (heard.signal.aborted) return
    heard.abort()
    waiting = false
    restoreNow(id, pressed)
  }
  const { signal } = heard
  const soon = () => setTimeout(now)
  if (by === 'focus') {
    addEventListener('keyup', now, { signal })
    soon()
    return
  }
  addEventListener('click', soon, { capture: true, signal })
  addEventListener('click', e => { if (!(e.target as Element).closest?.(CONTROL)) now() }, { signal })
  addEventListener('pointercancel', soon, { signal })
  addEventListener('pointerup', () => setTimeout(now, CLICK_WITHIN_MS), { capture: true, signal })
}

export const canShowHistory = (doc: Pick<Doc, 'kind' | 'revisions' | 'design'> | null | undefined, preferences: Preferences) => !!doc && !prebuiltDeck(doc) && preferences?.history !== false
  && (isDeck(doc) || !available('localDocuments') || !!doc.revisions?.length)

const VIEW_LABELS: Record<string, string> = { reading: 'Reading', layout: 'Layout' }
const VIEW_ICONS: Record<string, string> = { reading: 'docRow', layout: 'dkLayoutColumns' }

const VIEWS = ['reading', 'layout']
type LayoutCode = typeof import('./DocLayout.tsx')
let layoutCode: LayoutCode | null = null

function useLayoutCode(wanted: boolean) {
  const [code, setCode] = useState(layoutCode)
  useEffect(() => {
    if (wanted && !code) void import('./DocLayout.tsx').then(m => { layoutCode = m; setCode(m) })
  }, [wanted, code])
  return code?.DocLayout
}

export const defaultViewOf = (doc: Pick<Doc, 'kind'> | null | undefined) => (isDeck(doc) ? 'layout' : 'reading')

export const READ_ONLY_ELSEWHERE = 'Read-only here. It’s open for editing elsewhere on this page.'

export const READ_ONLY_IN_DEMO = 'The slides in this demo are read-only.'

export const LEGAN_WORKING = 'Legan is working on this'

function useLeaving(on: boolean) {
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

function WorkingText({ text, brief = LEGAN_WORKING_SHORT, cuts }: { text: string; brief?: string | undefined; cuts: boolean }) {
  const box = useRef<HTMLSpanElement>(null)
  const short = useRef<HTMLSpanElement>(null)
  const long = useRef<HTMLSpanElement>(null)
  const [fit, setFit] = useState('long')
  useLayoutEffect(() => {
    const node = box.current
    const strip = node?.parentElement
    if (!strip) return undefined
    const measure = () => {
      const style = getComputedStyle(strip)
      const gap = parseFloat(style.columnGap) || 0
      const others = [...strip.children].filter(child => child !== node).reduce((sum, child) => sum + (child as HTMLElement).offsetWidth + gap, 0)
      const room = strip.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd) - others
      setFit(long.current!.offsetWidth <= room ? 'long' : Math.max(short.current!.offsetWidth, short.current!.scrollWidth) <= room ? 'short' : cuts ? 'cut' : 'none')
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(strip)
    return () => observer.disconnect()
  }, [text, brief, cuts])
  const inShort = fit === 'short' || fit === 'cut'
  return (
    <span ref={box} className="ds-working-text" title={text} data-fit={fit}>
      <span ref={short} className="ds-working-short" aria-hidden={!inShort || undefined}>{brief}</span>
      <span ref={long} className="ds-working-long" aria-hidden={inShort || undefined}>{text}</span>
    </span>
  )
}

const DECK_STEPS = ['saved', 'present', 'ask', 'views', 'more', 'count', 'tight']
const DOCUMENT_STEPS = ['saved', 'ask', 'views', 'pages', 'count', 'tight']

function rowItems(parent: Element): HTMLElement[] {
  return [...parent.children].flatMap((el): HTMLElement[] => {
    const style = getComputedStyle(el)
    if (style.display === 'contents') return rowItems(el)
    return style.display !== 'none' && style.position !== 'absolute' && !el.classList.contains('spacer') && (el as HTMLElement).offsetWidth > 0 ? [el as HTMLElement] : []
  })
}

function oneRow(bar: HTMLElement) {
  const rects = rowItems(bar).map(el => el.getBoundingClientRect())
  if (rects.some(rect => rect.right > bar.getBoundingClientRect().right + 0.5)) return false
  const top = Math.min(...rects.map(rect => rect.bottom))
  return rects.every(rect => rect.top < top)
}

function useOneRow(anchor: RefObject<HTMLElement | null>, shown: string, steps: string[]) {
  const [fitted, setFitted] = useState('')
  useLayoutEffect(() => {
    const bar = anchor.current?.parentElement
    if (!bar) return undefined
    const fit = () => {
      delete bar.dataset['fit']
      let taken = 0
      while (taken < steps.length && !oneRow(bar)) {
        taken += 1
        bar.dataset['fit'] = steps.slice(0, taken).join(' ')
      }
      setFitted(bar.dataset['fit'] ?? '')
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
    document.fonts.addEventListener('loadingdone', later)
    return () => {
      cancelAnimationFrame(frame)
      document.fonts.removeEventListener('loadingdone', later)
      resize.disconnect()
      change.disconnect()
      delete bar.dataset['fit']
      setFitted('')
    }
  }, [anchor, shown, steps])
  return fitted.split(' ')
}

const EDIT_WHILE_WORKING = {
  title: 'Edit while Legan is working?',
  body: 'Your edits save as usual. When Legan finishes, its result is kept as a separate version in Version history and does not replace your text.',
}
const EDIT_WHILE_WAITING = {
  title: 'Edit while Legan is waiting?',
  body: 'Your edits save as usual, but Legan works from the text as it was when you asked. Its result is kept as a separate version in Version history and does not replace your text.',
}

function useRunLock(id: string | null | undefined, { stop, painted, liveDeck }: { stop: boolean; painted: boolean; liveDeck: LiveDeck | null }) {
  const own = useStore(s => documentRun(s, id))
  const working = own ?? (liveDeck && !liveDeck.note ? liveDeck.session : null)
  const waiting = useWaiting(working)
  const runId = working ? latestRun(working)!.id : null
  const session = useRef<string | null>(null)
  if (working) session.current = working.id
  const [atOpen] = useState(runId)
  const box = useRef<HTMLDivElement>(null)
  const [unlocked, setUnlocked] = useState<string | null>(null)
  const locked = !!runId && unlocked !== runId
  const leaving = useLeaving(locked)
  const editAnyway = async () => {
    const yes = await confirmDialog({
      ...(waiting ? EDIT_WHILE_WAITING : EDIT_WHILE_WORKING),
      confirm: 'Edit anyway',
      cancel: 'Keep waiting',
    })
    if (yes) setUnlocked(runId)
  }
  const line = (locked || leaving) && (
    <div ref={box} className={'ds-working' + (runId && runId !== atOpen ? ' fade-in' : '')} role="status" data-leaving={leaving ? '' : undefined} inert={leaving ? true : undefined}>
      <span className="ds-working-mark" aria-hidden="true">{waiting ? <WorkSessionMark status="waiting" /> : <WorkSpinner />}</span>
      <WorkingText text={waiting ? waitingText(waiting) : liveDeck?.line ?? LEGAN_WORKING} brief={waiting?.label} cuts={!!waiting} />
      {stop && actions.stopWork && <Button size="sm" onClick={() => actions.stopWork!(session.current!)}>Stop</Button>}
      {!painted && <Button size="sm" onClick={editAnyway}>Edit anyway</Button>}
    </div>
  )
  return { locked, line, busy: locked || leaving, box }
}

function updatedAgo(doc: Parameters<typeof editStamp>[0]) {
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

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

const ownerItems = (doc: Pick<Doc, 'id' | 'owner'>) => getState().people.map(p => ({
  id: p.id, label: p.name, iconNode: <Avatar person={p} size={16} />, checked: doc.owner === p.id, onSelect: () => setDocumentOwner(doc.id, p.id),
}))

function DocWork({ doc, onOpen }: { doc: Doc; onOpen: (path: string) => (e: ReactMouseEvent) => void }) {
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
          <span className="ws-mp-k">{threads.length > 1 ? 'Chats' : 'Chat'}</span>
          <div className="ws-mp-list">
            {threads.map(t => (
              <a key={t.id} className="ws-mp-v" href={hrefTo('/work/' + t.id)} onClick={onOpen('/work/' + t.id)}>
                <ThreadMark session={t} /><b className="ws-mp-cut">{threadTitle(t, issues)}</b><ThreadState session={t} />
              </a>
            ))}
          </div>
        </div>
      )}
    </>
  )
}

function DocMeta({ doc, readOnly, onHistory, onOpenPage }: { doc: Doc; readOnly: boolean; onHistory?: (() => void) | undefined; onOpenPage?: ((path: string) => void) | undefined }) {
  const pop = usePopover<HTMLButtonElement>()
  const open = (path: string) => (e: ReactMouseEvent) => { pop.close(); openLink(path, onOpenPage)(e) }
  const people = useStore(s => s.people)
  const workspace = useStore(s => s.workspace)
  const me = useStore(s => s.session.me)
  useMinuteClock()
  const last = doc.revisions?.[0]
  const { person: owner, name: ownerName } = personOf(ownerIdOf(doc), people, me, workspace)
  const { person: editor, name: editorName } = personOf(editorIdOf(doc), people, me, workspace)
  const editedAt = doc.touched ? `${updatedDay(doc)}, ${doc.saved || timeNow()}` : last ? last.date.replace(/, \d{4}$/, '') + (last.time ? ', ' + last.time : '') : editedWhen(doc)
  const when = updatedAgo(doc)
  return (
    <>
      {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
      <button ref={pop.ref} type="button" className="ws-doc-meta" aria-haspopup="dialog" aria-expanded={pop.open} onClick={pop.toggle}>
        <span className="ws-doc-meta-face" aria-hidden="true">{doc.draft ? <Icon name="shield" /> : <Avatar person={editor as Face} size={14} />}</span>
        <span className="sr-only">Document metadata; </span>
        <span>{doc.draft ? `Private draft, updated ${when}` : `Updated ${when}`}</span>
        <span className="sr-only">; Owned by {ownerName}</span>
      </button>
      {pop.open && (
        <Popover anchor={pop.anchor} onClose={pop.close} className="ws-metapop" label="Document metadata">
          <div className="ws-mp-row">
            <span className="ws-mp-k">Owned by</span>
            {readOnly
              ? <span className="ws-mp-v"><Avatar person={owner as Face} size={14} /><b>{owner ? ownerName : capital(ownerName)}</b></span>
              : <PickButton className="ws-mp-v" items={ownerItems(doc)} search placeholder="Change owner…" width={220} label="Owned by:">
                <Avatar person={owner as Face} size={14} /><b>{owner ? ownerName : capital(ownerName)}</b><Icon name="chevronDown" />
              </PickButton>}
          </div>
          <div className="ws-mp-row">
            <span className="ws-mp-k">Last edit by</span>
            {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
            <button type="button" className="ws-mp-v" disabled={!onHistory} onClick={() => { pop.close(); onHistory!() }}>
              <span className="sr-only">Last edit by </span><Avatar person={editor as Face} size={14} /><b>{editor ? editorName : capital(editorName)}</b><small>{editedAt}</small>
              {onHistory && <span className="sr-only">. Open document history</span>}
            </button>
          </div>
          <DocWork doc={doc} onOpen={open} />
        </Popover>
      )}
    </>
  )
}

function DocByline({ home, ...props }: ComponentProps<typeof DocMeta> & { home?: DocumentHome | undefined }) {
  const { doc, onHistory, onOpenPage } = props
  const project = useStore(s => (doc.project && doc.project !== home?.place.project ? s.projects.find(p => p.id === doc.project) : undefined))
  const synced = useServerVersions(doc.id)
  const n = available('localDocuments') ? localDocumentHeader(doc)?.n : newestApplied(synced)?.n
  return (
    <div className="ws-doc-by">
      {project && <a className="ws-doc-meta ws-doc-place" href={hrefTo('/project/' + project.id)} onClick={openLink('/project/' + project.id, onOpenPage)}><span>{project.name}</span></a>}
      <DocMeta {...props} />
      {!!n && (onHistory
        ? <a className="ws-doc-meta" href={hrefTo(`${documentPath(home, doc.id)}?v=history`)} onClick={e => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); onHistory() }}><span className="sr-only">Open history of </span>Version {n}</a>
        : <span className="ws-doc-meta wx-static">Version {n}</span>)}
    </div>
  )
}

function CutTip({ name, whole = '', children }: { name: ReactNode; whole?: ReactNode; children: (ref: (el: HTMLElement | null) => void) => ReactNode }) {
  const [ref, cut] = useCut()
  return <Tooltip label={cut ? name : whole}>{children(ref)}</Tooltip>
}

function ScopeChip({ icon, label, items, readOnly, className = '' }: { icon: string; label: string; items: ComponentProps<typeof PickButton>['items']; readOnly: boolean; className?: string }) {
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

function DeckChips({ doc, readOnly, onOpenPage }: { doc: Doc; readOnly: boolean; onOpenPage?: ((path: string) => void) | undefined }) {
  const sessions = useStore(s => s.agentSessions)
  const issues = useStore(s => s.issues)
  const work = workOf(doc, sessions, issues)
  const { items } = work
  const chat = !items.length && work.chat
  const project = useStore(s => doc.project ? s.projects.find(p => p.id === doc.project) : undefined)
  const teamId = useStore(s => documentTeam(doc, s.projects))
  const team = useStore(s => s.teams.find(t => t.id === teamId && availableTeam(t)))
  const place = (changes: LocationChange) => moveDocument(doc.id, changes)
  const { projects, teams: allTeams } = getState()
  const teams = allTeams.filter(availableTeam)
  const projectItems = [
    { id: 'none', label: 'No project', checked: !doc.project, onSelect: () => place(withoutProject) },
    ...projects.map(p => ({ id: p.id, label: p.name, icon: 'projects', checked: doc.project === p.id, onSelect: () => place({ project: p.id, team: p.team, draft: false, visibility: teams.find(t => t.id === p.team)?.name || 'Restricted' }) })),
  ]
  const teamItems = [
    { id: 'none', label: 'No team', checked: !team, onSelect: () => place(toPrivate) },
    ...teams.map(t => ({ id: t.id, label: t.name, icon: t.icon, checked: team?.id === t.id, onSelect: () => place({ team: t.id, project: project?.team === t.id ? project.id : undefined, draft: false, visibility: t.name }) })),
  ]
  if (doc.sample && !items.length && !chat) return null
  return (
    <div className="ws-doc-chips">
      {!doc.sample && <ScopeChip readOnly={readOnly} icon="projects" label={project?.name || 'Add project'} items={projectItems} className={project ? '' : 'noval'} />}
      {!doc.sample && (team || !readOnly) && <ScopeChip readOnly={readOnly} icon={team?.id === 'fin' ? 'finance' : team?.icon || 'teamClient'} label={team?.name || 'Add team'} items={teamItems} className={team ? '' : 'noval'} />}
      {items.map(issue => <a key={issue.id} className="ws-chip" href={hrefTo('/issue/' + issue.id)} onClick={openLink('/issue/' + issue.id, onOpenPage)}><StatusIcon status={issue.status} />{issue.id}</a>)}
      {chat && <CutTip name={threadTitle(chat, issues)}>{ref => <a className="ws-chip" href={hrefTo('/work/' + chat.id)} onClick={openLink('/work/' + chat.id, onOpenPage)}><ThreadMark session={chat} /><span ref={ref} className="ws-chip-cut">{threadTitle(chat, issues)}</span></a>}</CutTip>}
    </div>
  )
}

function useSameList<T>(select: (s: AppState) => T[]) {
  const last = useRef<T[]>([])
  return useStore(s => {
    const next = select(s)
    const kept = last.current
    if (next.length === kept.length && next.every((x, i) => x === kept[i])) return kept
    last.current = next
    return next
  })
}

function useEditClaim(id: string | null | undefined, wanted: boolean) {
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

const HAND_OVER_AFTER_PAUSE = 350
const HAND_OVER_WITHIN = 1000

const storedTitle = (v: string): string => v.trim() || 'Untitled'

function useBodyEditing({ id, doc, newDocument }: { id: string | null | undefined; doc: Doc | undefined; newDocument: NewDocument | undefined }) {
  const idRef = useRef(id)
  if (id) idRef.current = id
  const [title, setTitle] = useState(doc?.title || '')
  const titleRef = useRef(title)
  const [refusal, setRefusal] = useState<string | null>(null)
  const refused = useRef(false)
  const settled = () => {
    refused.current = false
    setRefusal(null)
  }
  const pending = useRef<Block[] | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | number>(0)
  const since = useRef(0)
  const shown = useRef<Block[] | null | undefined>(doc ? doc.body : null)
  const [headings] = useState(() => createLiveHeadings(doc?.body))

  const ensure = (t: string, body: Block[]) => {
    if (idRef.current) return idRef.current
    const made = newDocument?.create(cutTitle(t), body)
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
  const onBody = (body: Block[]) => {
    if (!pending.current && idRef.current) remote()?.pin('documents', idRef.current, shown.current === null ? undefined : { body: shown.current })
    if (!pending.current) since.current = Date.now()
    pending.current = body
    shown.current = body
    headings.show(body)
    clearTimeout(timer.current)
    timer.current = setTimeout(flush, Math.min(HAND_OVER_AFTER_PAUSE, Math.max(0, since.current + HAND_OVER_WITHIN - Date.now())))
  }
  const onTitle = (v: string) => {
    setTitle(v)
    titleRef.current = v
    settled()
    const current = idRef.current && getState().documents.find(d => d.id === idRef.current)
    const problem = titleTooLong(v, current ? current.title : undefined)
    if (problem) {
      refused.current = true
      return setRefusal(problem)
    }
    if (idRef.current) patch('documents', idRef.current, { title: storedTitle(v), ...(isDeck(current as Doc | null | undefined) && { autoTitle: false }), ...touch() })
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
  const [incoming, setIncoming] = useState<Block[] | null | undefined>(null)
  useLayoutEffect(() => {
    if (!doc || pending.current) return
    headings.show(doc.body)
    if (shown.current === null || same(shown.current, doc.body)) { shown.current = doc.body; return }
    setIncoming(doc.body)
  }, [doc?.body]) // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (incoming) shown.current = incoming
  }, [incoming])
  const titleField = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (doc && doc.title === storedTitle(titleRef.current)) return settled()
    if (!doc || refused.current || titleField.current === document.activeElement) return
    titleRef.current = doc.title
    setTitle(doc.title)
  }, [doc?.title]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => remote()?.onRefused((change, reason, info) => {
    if (change.op !== 'patch' || change.collection !== 'documents' || change.id !== idRef.current || change.data?.['title'] !== storedTitle(titleRef.current)) return
    markTold(change)
    refused.current = info.told = true
    setRefusal(reason === 'too_large' ? 'This title isn’t saved, because the document has reached its size limit.' : 'Couldn’t save this title. Try again in a moment.')
  }), [])
  const takeSavedTitle = () => {
    titleRef.current = doc?.title || ''
    setTitle(titleRef.current)
    settled()
  }
  const titleNotice = refusal && <EditNotice entry={{ status: 'failed', reason: refusal }} onSave={titleTooLong(title, doc?.title) ? undefined : () => onTitle(titleRef.current)} onClose={takeSavedTitle} />

  const addPage = (open: (to: string) => void) => {
    flush()
    const parent = ensure(titleRef.current, pending.current || [newBlock()])
    if (parent) addDocumentPage(parent, open)
  }

  const latest = useRef(flush)
  latest.current = flush
  useEffect(() => holdEdits({ id: () => idRef.current, flush: () => latest.current(), left: () => refused.current ? [] : null }) as () => void, []) // eslint-disable-line react-hooks/exhaustive-deps

  return { idRef, title, titleRef, titleField, titleNotice, onTitle, onBody, flush, incoming, headings, addPage }
}

function useRunMarks(doc: ShownDoc | undefined, busy: boolean) {
  const [reviewing, setReviewing] = useState<{ n: number | null } | null>(null)
  const changes = useRunChanges(doc, null, { skipReviewed: !reviewing })
  const [asked, take] = useReviewRequest(doc?.id)
  const [watched, setWatched] = useState(false)
  if (busy && !watched) setWatched(true)
  useEffect(() => {
    if (!asked) return
    take()
    setReviewing({ n: asked.n } as { n: number | null })
  }, [asked]) // eslint-disable-line react-hooks/exhaustive-deps
  const { span } = changes
  const offered = !!span?.current && !changes.created && (!changes.reviewed || !!reviewing) && (changes.count as number) > 0 && !busy
  const shown = offered && !reviewing
  const dismiss = () => {
    if (span) markReviewed(doc!.id, span.after.n)
    setReviewing(null)
  }
  const group = offered && (
    <div className="ds-changes" role="group" aria-label="Changes from Legan">
      <Button size="sm" kind="ghost" aria-pressed={!!reviewing} aria-label={`Review ${changesText(changes.count!)}`} onClick={() => setReviewing(reviewing ? null : { n: null })}>
        <span className="ds-changes-mark" aria-hidden="true" /><span><span className="ds-changes-verb">Review </span>{changesText(changes.count!)}</span>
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

function ArrangeSurface({ toolbar, body, bodyClassName }: SurfaceParts) {
  return (
    <div className="ds">
      {toolbar && <div className="ds-tools">{toolbar}</div>}
      <div className={'ds-body ' + bodyClassName}>{body}</div>
    </div>
  )
}

export function DocumentSurface(props: Props) {
  const shown = useRef({ id: props.id, key: 0 })
  if (props.id !== shown.current.id) shown.current = { id: props.id, key: shown.current.id ? shown.current.key + 1 : shown.current.key }
  return <Surface key={shown.current.key} {...props} />
}

function Surface({ id, view: asked, onViewChange, history = false, onHistoryChange, mode = 'edit', ask = true, onAskLegan, onAskAbout, onOpenPage, onComparing, newDocument, home, controls: formatControls, onPrint, stopInReply = false, liveDeck = null, ref, children = ArrangeSurface }: Props) {
  const stored = useStore(s => (id ? s.documents.find(d => d.id === id) : undefined))
  const doc = stored ?? liveDeck?.doc
  const painting = usePaintedDeck(doc, liveDeck?.deck)
  const slides = painting ? painting.deck?.slides : doc?.slides
  const shown = painting && doc ? slides && { ...doc, slides } : doc
  const session = useStore(s => s.session)
  const preferences = useStore(s => s.settings.features?.documents)
  const template = useStore(s => templateOf(doc, s))
  const { title: named, body: written, fields } = doc ?? {}
  const layout = template && (template.layout || template.id)
  const language = useMemo(() => (written?.some(b => b.type === 'table' && b.chartKind) ? documentLanguage({ layout, title: named, body: written, fields }) : undefined), [layout, named, written, fields])
  const pages = useSameList(s => (id ? s.documents.filter(d => d.parent === id && documentRole(d, s.session)) : []))
  const role = useStore(s => stored ? documentRole(stored, session, s) : liveDeck ? 'Can view' : undefined)
  const manage = useStore(s => stored && documentPermissions(stored, s).manage)
  const deck = isDeck(doc)
  const view = VIEWS.includes(asked as string) ? asked as string : defaultViewOf(doc)
  const claim = useEditClaim(doc ? id : null, mode === 'edit' && role !== 'Can view')
  const lock = useRunLock(doc ? id : null, { stop: !stopInReply, painted: !!painting, liveDeck })
  const readOnly = !claim.editing || lock.locked
  const editing = useBodyEditing({ id, doc, newDocument })
  const marks = useRunMarks(shown, lock.busy)
  const { idRef, titleRef, titleField, flush } = editing
  const { title, titleNotice } = editing
  const reviewCol = useRef<HTMLDivElement>(null)
  const DocLayout = useLayoutCode(!deck)
  const review = useRunReview({
    doc: shown, readOnly, col: reviewCol,
    reviewing: view === 'reading' ? marks.reviewing : null,
    onClose: refocus => {
      const host = reviewCol.current?.closest('.ds, .panel')
      marks.closeReview()
      if (refocus) requestAnimationFrame(() => (host?.querySelector<HTMLElement>('.ds-changes [aria-pressed]') || host?.querySelector<HTMLElement>('[role=radiogroup] [aria-checked=true]'))?.focus())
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
  const onTitle = (v: string) => { touched(); editing.onTitle(v) }
  const onBody = (body: Block[]) => { touched(); editing.onBody(body) }
  const first = useRef<HTMLDivElement>(null)
  const pressed = useRef(false)
  const docRoot = useRef<HTMLDivElement>(null)
  const outlineRail = useRef<{ outline: () => Outline | null }>(null)
  const rowEnd = useRef<HTMLDivElement>(null)
  const [rail, setRail] = useState<HTMLElement | null>(null)
  const railed = deck && view === 'layout'
  useLayoutEffect(() => {
    const strip = lock.box.current
    const edge = railed ? rail : null
    if (!strip || !edge) return undefined
    const bar = strip.offsetParent as HTMLElement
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
  const position = useRef<ReturnType<typeof rememberPosition> | null>(null)
  const controls = useRef<HTMLDivElement>(null)
  const [print, setPrint] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const [grew, setGrew] = useState(!stored && !!liveDeck)
  if (!grew && !stored && liveDeck) setGrew(true)
  const newest = grew ? (slides?.findLast(s => !isPainted(s) || s.ready !== false) ?? slides?.[0])?.id ?? null : null
  const slide = picked ?? newest
  const lost = !slides?.some(s => s.id === slide)
  const setSlide = (next: string) => setPicked(next === newest && (!stored || lost) ? null : next)
  const [presenting, setPresenting] = useState(false)
  const [flagged, setFlagged] = useState(false)
  const showHistory = history && !!doc && !prebuiltDeck(doc) && preferences?.history !== false
  const shorter = useOneRow(rowEnd, `${deck}-${view}-${showHistory}`, deck ? DECK_STEPS : DOCUMENT_STEPS)

  useLayoutEffect(() => {
    if (view === 'reading' && docRoot.current) restorePosition(docRoot.current, position)
  }, [view])
  useEffect(() => {
    if (marks.reviewing && view !== 'reading') onViewChange?.('reading')
  }, [marks.reviewing]) // eslint-disable-line react-hooks/exhaustive-deps

  const changeView = (next: string) => {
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
  useImperativeHandle(ref as Ref<SurfaceHandle> | undefined, () => ({
    flush: () => flush(),
    focusTitle: () => { titleField.current?.focus(); titleField.current?.select() },
    flagMissingFields: () => setFlagged(true),
    print: () => printLayout(),
    useKept: () => review.use?.(),
    outline: () => outlineRail.current?.outline() ?? null,
  }))

  const askLegan = () => onAskLegan?.({ id: idRef.current, title: titleRef.current.trim() })
  const askAbout = (reference: ReturnType<typeof textReference> | null | undefined) => { if (reference) onAskAbout!({ ...reference, documentId: doc!.id }) }
  const askText = onAskAbout && doc ? (picked: { blockId: string | null; text: string; blocks: Block[] }) => askAbout(textReference({ ...picked, title: titleRef.current } as Parameters<typeof textReference>[0])) : undefined
  const askSlide = onAskAbout && stored ? (slideId: string) => askAbout(slideReference(slides ?? [], slideId)) : undefined

  if (id && !doc) return children({ toolbar: null, bodyClassName: '', body: <EmptyState title="Document not found" /> })
  if (doc && !role) return children({ toolbar: null, bodyClassName: '', body: <EmptyState title="You can’t open this document" text="Ask its owner to share it with you." /> })

  const says = liveDeck?.note || (claim.elsewhere ? READ_ONLY_ELSEWHERE : prebuiltDeck(doc) && READ_ONLY_IN_DEMO)
  const note = says && <span className="ds-note" role="status"><Icon name="info" />{says}</span>
  const canHistory = !!stored && canShowHistory(doc, preferences)
  const viewSwitch = doc && (
    <SegmentedControl label="View" variant="pills" className="ds-views" value={view} onChange={changeView}
      options={VIEWS.map(v => ({ id: v, label: VIEW_LABELS[v], icon: VIEW_ICONS[v], tip: shorter.includes('views') && VIEW_LABELS[v] }))} />
  )
  const askButton = !ask ? null : (deck || template) && !readOnly ? <AskLeganButton doc={doc!} /> : <AgentButton className="ws-agent" context={{ type: 'document', id: doc?.id }} />

  const historyDialog = showHistory && (deck || !keptHere(doc) || !!doc.revisions?.length)
    && <DocHistory key={deck ? versionsOf(doc)[0]?.n : doc.revision} doc={doc} slides={painting ? slides : undefined} readOnly={readOnly} onClose={() => onHistoryChange?.(false)} />

  const runLine = <><div className="spacer" ref={rowEnd} />{!lock.busy && marks.group}</>
  const showVersions = deck ? () => onHistoryChange?.(true) : openHistory
  const historyItem = canHistory && { id: 'history', label: 'Version history', icon: 'docHistory', onSelect: showVersions }
  const historyButton = canHistory && <IconButton icon="docHistory" kind="secondary" className="ds-history" label="Version history" onClick={showVersions} />

  if (deck) {
    const downloads = stored ? exportItems(stored, { flush, onFill: () => setFlagged(true), onPrint: onPrint ?? printLayout }) ?? [] : []
    const [download] = downloads
    const deckToolbar = (
      <>
        {viewSwitch}
        {note}
        {runLine}
        {stored && !review.shows && <SaveVersionControls doc={stored} readOnly={readOnly || lock.busy} onOpenHistory={() => onHistoryChange?.(true)} />}
        {historyButton}
        <Button kind="primary" icon="dkPresent" className="ds-present" aria-label="Present" disabled={!slides?.length} onClick={() => setPresenting(true)}><span className="ds-present-label">Present</span></Button>
        {downloads.length > 1 ? <ActionMenu icon="wsDownload" kind="secondary" size="md" className="ds-download" label="Download" width={232} items={downloads} />
          : download && <IconButton icon="wsDownload" kind="secondary" className="ds-download" label={download.label as string} onClick={download.onSelect} />}
        <ActionMenu className="ds-more" kind="secondary" label="More" width={200}
          items={[historyItem, { id: 'present', label: 'Present', icon: 'dkPresent', onSelect: () => setPresenting(true) }, ...(downloads.length > 1 ? downloads : download ? [{ ...download, icon: 'wsDownload' }] : [])].filter(Boolean) as MenuItem[]} />
        {askButton}
        {lock.line}
      </>
    )
    const presenter = presenting && slides && <Presenter slides={slides} start={Math.max(0, slides.findIndex(s => s.id === picked))} onClose={() => setPresenting(false)} />
    if (view === 'reading') {
      return children({
        bodyClassName: '',
        toolbar: deckToolbar,
        body: (
          <>
            <div className={'ws-doc' + (review.active ? ' ws-reviewing' : '')}>
              <div className="ws-doc-col" ref={reviewCol}>
                <KeptNote doc={doc!} onCompare={openHistory} className="in-col" />
                <span className="ws-doc-icon" aria-hidden="true"><Icon name="deck" size={24} /></span>
                <Textarea ref={titleField} bare autoSize data-block="title" rows={1} className="ws-doc-title type-title" value={title} placeholder="Untitled deck" aria-label="Title" readOnly={readOnly || !!review.shows}
                  onChange={e => onTitle(e.target.value.replace(/\n/g, ' '))} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} />
                {titleNotice}
                <div className={'ws-doc-metarow' + (review.lead ? ' is-led' : '')}><DocMeta doc={doc!} readOnly={readOnly || !manage} onOpenPage={onOpenPage} />{review.lead}</div>
                {painting && painting.status !== 'ready' ? <PaintedReading painting={painting} /> : <DeckReading slides={(review.shows as AnySlide[] | null) ?? slides!} title={doc!.title} onChange={readOnly || painting || review.shows ? undefined : slides => { touched(); setSlides(doc!.id, slides) }}
                  changed={review.marked ?? marks.marked} marksArrived={marks.arrived} reviewing={review.active} onOpenSlide={slideId => { setSlide(slideId); changeView('layout') }} onAsk={askSlide} />}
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
    const deckHead = (
      <div className="dk-head">
        <KeptNote doc={doc!} onCompare={openHistory} className="in-head" />
        <Textarea ref={titleField} bare autoSize data-block="title" rows={1} className="dk-title type-title" value={title} placeholder="Untitled deck" aria-label="Title" readOnly={readOnly || !!review.shows}
          onChange={e => onTitle(e.target.value.replace(/\n/g, ' '))} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} />
        {titleNotice}
        <DeckChips doc={doc!} readOnly={readOnly || !manage} onOpenPage={onOpenPage} />
      </div>
    )
    return children({
      bodyClassName: 'dk-doc-body',
      toolbar: deckToolbar,
      body: (
        <>
          {painting ? <PaintedDeckBody painting={painting} editing={stored && !readOnly && !lock.busy && !painting.deck?.waiting ? stored.id : undefined} selected={slide} onSelect={setSlide} onAsk={askSlide} railRef={setRail} head={deckHead} growing={!stored} />
            : <DeckBody doc={doc!} readOnly={readOnly} selected={slide} onSelect={setSlide} onAsk={askSlide} railRef={setRail} head={deckHead} />}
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
          {DocLayout && <DocLayout doc={doc} controls={controls} root={docRoot} position={position} print={print} onPrinted={() => setPrint(false)} />}
          {historyDialog}
        </>
      ),
    })
  }

  const leaveField = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!leavesField(e) || !((e.target as HTMLElement).isContentEditable || (e.target as HTMLElement).matches('textarea, input'))) return
    e.preventDefault()
    ;(e.target as HTMLElement).blur()
  }
  return children({
    toolbar,
    bodyClassName: review.active ? 'scroll-fade ws-report-review' : '',
    body: (
      <>
        {doc && <DocRail key={doc.id} ref={outlineRail} live={editing.headings} shown={review.shows as Block[] | null | undefined} root={docRoot} />}
        <div className={'ws-doc ws-report' + (review.active ? ' ws-reviewing' : '')} ref={docRoot} onKeyDown={leaveField}>
          <div className="ws-doc-col" ref={reviewCol}>
            <div className="ws-doc-titlerow">
              <Textarea ref={titleField} bare autoSize data-block="title" rows={1} className="ws-doc-title type-title" value={title} placeholder="Untitled" aria-label="Title" readOnly={readOnly || !!review.shows} autoFocus={!id}
                onChange={e => onTitle(e.target.value.replace(/\n/g, ' '))} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); first.current?.querySelector<HTMLElement>('[contenteditable]')?.focus() } }} />
            </div>
            {titleNotice}
            <div className={'ws-doc-metarow' + (review.lead ? ' is-led' : '')}>
              {doc ? <DocByline doc={doc} home={home} readOnly={readOnly || !manage} onHistory={canHistory ? openHistory : undefined} onOpenPage={onOpenPage} />
                : newDocument && <span className="ws-doc-meta wx-static"><Icon name={newDocument.icon} />{newDocument.label}</span>}
              {claim.editing && onOpenPage && !review.shows && <Button kind="ghost" icon="plus" className="ws-addpage" disabled={lock.locked} onClick={() => editing.addPage(onOpenPage)}>Add page</Button>}
              {review.lead}
            </div>
            {!!pages.length && (
              <div className="ws-doc-pages" role="group" aria-label="Pages">
                {pages.map(d => <a key={d.id} className="ws-doc-page" href={hrefTo(documentPath(home, d.id))} onClick={openLink('/document/' + d.id, onOpenPage)}><Icon name="docRow" />{d.title}</a>)}
              </div>
            )}
            {template && <div className="ws-doc-chips"><CutTip name={template.standard ? <span>{template.name}<br /><span className="ws-tip-standard">{template.standard}</span></span> : template.name} whole={template.standard}>{ref => <span className="ws-chip ws-tchip"><Icon name="template" /><span ref={ref} className="ws-chip-cut">{template.name}</span></span>}</CutTip></div>}
            {template && <TemplateFields doc={doc!} template={template} readOnly={readOnly} flagged={flagged} />}
            <div className="ws-doc-body" ref={first} onPointerDownCapture={() => restoreAfter('press', id, pressed)} onFocusCapture={() => restoreAfter('focus', id, pressed)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) flush() }}>
              <Editor documentId={idRef} key={(doc?.restoredAt || 0) + (review.shows ? ':kept' + (review.pictureVersion?.version ?? '') : '')} pictureVersion={review.pictureVersion}
                initial={(review.shows as Block[] | null) ?? doc?.body ?? []} incoming={(review.shows ? undefined : editing.incoming) as Block[] | undefined} pressed={pressed} onChange={onBody} onAskLegan={askLegan} onAskAbout={askText} onOpenPage={onOpenPage} readOnly={readOnly || !!review.shows} language={language}
                changed={view === 'reading' ? review.marked ?? marks.marked : undefined} marksArrived={marks.arrived} controls={formatControls} />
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
