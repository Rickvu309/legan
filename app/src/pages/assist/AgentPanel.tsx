import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react'
import { flushSync } from 'react-dom'
import { ActionMenu, Callout, confirmDialog, DURATION, EASE, Input, Button, Dialog, Field, Icon, IconButton, Inline, Menu, ModelLogo, ResourceLink, Tooltip, openDialog, reduced, remeasureSizes, toast, useArrived, useEdgeResize, usePopover, useToastClearance, safeInsets } from '../../design-system/index.ts'
import { getState, patch, remove, uid, update, useStore } from '../../lib/store.ts'
import { getRoute, match, navigate } from '../../lib/router.ts'
import { agentDocument, canAssign } from './access.ts'
import { titleTooLong } from '../../lib/titles/titles.ts'
import { canAgentRead } from '../../lib/issueFields.ts'
import { EditedAnswer } from './EditedAnswer.tsx'
import { ComputerNeeded } from './ComputerNeeded.tsx'
import { ReplyPill, Thread, copyChatItem, startTask, useConversation } from './chat.tsx'
import { goesOnByItself } from './waitingReplies.ts'
import { takesNow } from './messagesNow.ts'
import { takesLine } from './waitingLine.ts'
import { useFollow } from './kit/follow.tsx'
import { newRun, patchRun } from './runs.ts'
import { deleteChat } from './deleteChat.ts'
import { MODELS } from './data.ts'
import type { DraftKey } from './drafts.ts'
import { saveDraft, useDraft } from './drafts.ts'
import { replyDraftKey, useReplySending } from './replies.ts'
import { COMPUTER_LINK, canStartWork, computerNeeded, followUp, hostedRuns, markSeen, sessionOfIssue, setSessionModel, startWork, stopRun } from './sessions.ts'
import { alsoStops, startedBuilds } from './builds.ts'
import { BuildsBlock } from './BuildsBlock.tsx'
import { useReadSubagents } from './subagentsRead.ts'
import { SessionActivities, SessionFiles, sessionMenuItems, useSessionOrPending } from './SessionView.tsx'
import { sessionName } from './workList.ts'
import { isLive, latestRun } from '../../lib/agent/agentSession.ts'
import { isOwnChat } from '../../lib/rights/rights.ts'
import { available, officeOpen } from '../../lib/available.ts'
import { QuoteChip, removeQuoteOnBackspace } from './kit/QuotedText.tsx'
import { askedText, promptTitle, withQuote } from './kit/quote.ts'
import { blankDocument, documentSession, panelWork, suggestionsFor } from './panelContext.ts'
import { norm } from './snippet.ts'
import { historyPage, panelHistory } from './panelHistory.ts'
import { chosenModel, modelRows, pickFor, pickWorkModel, runModel, touched } from './runModel.ts'
import { AGENTS, NEEDS, anyAgent, can, firstAble, knowsAgent, modelOf } from '../../lib/agent/computer.ts'
import { AccountLine, usesText } from './AccountLine.tsx'
import { ChatWeb } from './ChatWeb.tsx'
import { useStandIn, useWorkPick, useWorkTarget } from './workTarget.ts'
import { beforeBuild } from './beforeBuild.ts'
import { beforePick } from '../../lib/firstPick/firstPick.ts'
import { documentRun } from '../workspace/documents/index.ts'
import { useWaiting } from '../../lib/waiting/waiting.ts'
import { OrderWays, useWaitsForYes } from './OrderWays.tsx'
import { startPick, type Touched } from './pick.ts'
import { lower, standInWords, unreadyAgent } from './work/sendReason.ts'
import { useReplySources } from './replySources.ts'
import { beside, useChatMentions } from './otherChats.ts'
import { fromLegan, isFilled, keepExtras, pickedSources, putDraft, useKeptExtras, type Original } from './keptExtras.ts'
import { quotedFrom } from './followUpInput.ts'
import { documentMark } from '../../lib/documentMark.ts'
import { RecordLinks } from './kit/RecordText.tsx'
import { actions } from '../../shell/actions.ts'
import { PanelTalk } from './PanelTalk.tsx'
import { chatPlace, takesQuote, talkFor, withWords, type Typed } from './talkPlace.ts'
import type { AppState } from '../../lib/store.ts'
import type { AgentChat, AgentId } from '../../../../shared/index.ts'

type Context = NonNullable<AppState['workDraft']>
type PanelState = NonNullable<AppState['agentPanel']> & { chatId?: string | undefined }
type PanelChat = Omit<PanelState, 'key' | 'path'>
type Quote = NonNullable<PanelState['quote']>
type Session = NonNullable<ReturnType<typeof useSessionOrPending>>
type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, readonly unknown[]>[number]
type Found = [Element, DOMRect][]
type Motion = { instant: boolean; origin: string | undefined; enter: boolean; closing?: boolean }
type RenameChatProps = { title: string; onSave: (title: string) => void; close: () => void; heading?: string }

export function contextIssue(context: string | Context | null | undefined, strict?: boolean): string | null {
  const s = getState()
  const given = typeof context === 'string' ? context : (context?.issue as { id?: string } | undefined)?.id || context?.issue || context?.id
  if (given && s.issues.some(i => i.id === given)) return given
  const { path } = getRoute()
  const hit = match('/issue/:id', path) || match('/review/:id', path)
  if (hit && s.issues.some(i => i.id === hit['id'])) return hit['id']!
  const row = document.querySelector<HTMLElement>('.il-row.selected[data-id], .il-row.focused[data-id]')?.dataset['id']
  if (row && s.issues.some(i => i.id === row)) return row
  const inbox = match('/inbox/:id', path)
  const n = inbox && s.inbox.find(x => x.id === inbox['id'])
  if (n) return n.issue
  const run = match('/work/:id', path)
  const r = run && (s.runs.find(x => x.id === run['id']) || s.agentSessions.find(x => x.id === run['id']))
  if (r?.issue) return r.issue
  return strict ? null : s.issues.find(i => i.drafts?.length)?.id || null
}

const UNREAD_TYPES: readonly (string | undefined)[] = ['initiative', 'team', 'workspace']
const unread = (context: Context | undefined): boolean => !!(context?.team || context?.kind || UNREAD_TYPES.includes(context?.type))

export function openAgentPanel(prompt?: string, context?: Context, typedByPerson = context?.type === 'compose'): boolean | void {
  if (prompt) fromLegan(typedByPerson ? '' : prompt)
  const open = getState().agentPanel
  if (open && context?.quote && takesQuote(open, getRoute().path)) {
    update({ agentPanel: { ...open, quote: context.quote, quoteKey: uid('quote') } })
    return true
  }
  if (open && !prompt && !context?.quote) return closeAgentPanel()
  const state = getState()
  const place = chatPlace(context?.type, getRoute().path, state, actions.factoryAgent)
  if (place) return openInFactory(place, prompt, context)
  if (!officeOpen(state)) return false
  return openTalk(prompt, context) || openChat(prompt, context)
}

function openChat(prompt?: string, context?: Context, typed?: Typed) {
  const state = getState()
  const doc = context?.type === 'document' ? state.documents.find(d => d.id === context.id) : undefined
  const owner = doc?.issue && state.issues.find(i => i.id === doc.issue)
  const issue = doc ? (owner && canAgentRead(owner) ? owner.id : null) : context?.type || context?.team ? null : contextIssue(context, true)
  const item = state.issues.find(i => i.id === issue)
  const project = context?.type === 'project' ? context.id : context?.project
  const team = state.projects.find(p => p.id === project)?.team || context?.team || item?.team
  if (!canAssign(state, team) || (doc && !agentDocument(state, doc))) {
    toast(state.settings.agent.enabled ? 'Legan doesn’t have access here' : 'Legan is paused')
    return
  }
  if (item && !canAgentRead(item)) {
    toast('Share this issue with Legan first')
    return
  }
  const session = match('/work/:id', getRoute().path) ? undefined : (documentRun(state, doc?.id) ?? documentSession(state.agentSessions, doc?.id))?.id ?? (item ? sessionOfIssue(state, item.id)?.id : undefined)
  showChat({
    session, context,
    prompt: available('localRunner') || !unread(context) ? prompt : undefined, send: context?.type === 'compose',
    title: context?.title, issue, project, team: team ?? undefined, document: doc ? doc.id : undefined,
    sources: doc ? [] : context?.sources || [],
    files: context?.files, connection: context?.connection, quote: context?.quote ?? null, quoteKey: context?.quote ? uid('quote') : undefined, typed,
  })
  return true
}

const talkField = () => document.querySelector<HTMLTextAreaElement>('.bot-foot textarea')

function addToTalk(words: string | undefined, place?: Pick<Typed, 'from' | 'to'>): Typed {
  const typed = withWords(getState().composerDrafts?.['bot'], words ?? '', place)
  if (words?.trim()) putDraft('bot', typed.text, words)
  return typed
}

function openTalk(prompt: string | undefined, context: Context | undefined) {
  const { agentPanel: open, conversation } = getState()
  const item = !!context?.project || !!contextIssue(context, true) && !context?.type && !context?.team
  const talk = talkFor({ item, type: context?.type, quoted: !!context?.quote }, conversation, available('conversation', getState()))
  if (!talk) {
    if (conversation === false) void actions.readConversation?.()
    return false
  }
  const words = context?.type === 'workspace' ? undefined : prompt
  if (open?.talk === 'on' || getRoute().path === '/bot') {
    addToTalk(words)
    const field = talkField()
    if (field && field !== document.activeElement) focusEnd(field)
    if (field && words) requestAnimationFrame(() => focusEnd(field))
    return true
  }
  if (talk === 'on' && actions.Conversation) showChat({ talk, typed: addToTalk(words) })
  else if (unread(context)) showChat({ talk: 'asking', context, words })
  else showChat({ talk: 'asking', context, typed: words ? { text: words, from: words.length, to: words.length } : undefined })
  return true
}

function settleTalk(on: boolean, typed: Typed) {
  const open = getState().agentPanel
  if (!open?.talk) return
  if (!on) {
    if (openChat(undefined, open.context, typed)) return
    addToTalk(typed.text, typed)
    closeAgentPanel()
    return
  }
  if (open.words) addToTalk(open.words)
  update({ agentPanel: { ...open, talk: 'on', typed: addToTalk(typed.text, typed) } })
}

function talkOff() {
  const text = getState().composerDrafts?.['bot'] ?? ''
  if (isFilled('bot')) fromLegan(text)
  if (openChat(undefined, undefined, { text, from: text.length, to: text.length })) putDraft('bot', '')
  else closeAgentPanel()
}

type Place = NonNullable<ReturnType<NonNullable<typeof actions.factoryAgent>['place']>>

function openInFactory(place: Place, prompt: string | undefined, context: Context | undefined) {
  const state = getState()
  if (!canAssign(state, state.projects.find(p => p.id === place.project)?.team)) {
    toast(state.settings.agent.enabled ? 'Legan doesn’t have access here' : 'Legan is paused')
    return
  }
  if (onChats(getRoute().path)) {
    if (prompt) return askInAgents(prompt)
    document.querySelector<HTMLElement>('.ap-page textarea')?.focus()
    return true
  }
  const quote = context?.quote ?? null
  showChat({
    session: prompt ? undefined : place.chat ?? undefined, prompt, send: context?.type === 'compose', issue: null, project: place.project,
    sources: context?.sources ?? [], files: context?.files, quote, quoteKey: quote ? uid('quote') : undefined,
  })
  return true
}

const inFactory = (path: string) => !!actions.factoryAgent?.place(path, getState())
const FACTORY_PHONE = '(width < 768px)'
const onChats = (path: string) => { const chats = actions.factoryAgent?.place(path, getState())?.chats; return !!chats && (path === chats || path.startsWith(chats + '/')) }
const follows = (from: string, to: string) => inFactory(from) && inFactory(to) && !onChats(to) && !matchMedia(FACTORY_PHONE).matches

function showChat(chat: PanelChat) {
  update({ agentPanel: { key: uid('panel'), path: getRoute().path, ...chat } })
}

export const closeAgentPanel = () => update({ agentPanel: null })

let keyedAt = -Infinity
if (typeof window !== 'undefined') window.addEventListener('keydown', () => { keyedAt = performance.now() }, true)
const fromKeyboard = () => performance.now() - keyedAt < 120

function triggerCorner() {
  const box = agentTrigger()?.getBoundingClientRect()
  return box ? `${Math.round(box.right)}px ${Math.round(box.bottom)}px` : undefined
}

const PAGE_MIN = 400
const ROOM_GAP = 0
const LISTS = 'ul, ol, table, [role=list], [role=listbox], [role=grid], [role=table], [role=tree]'
const pageOf = () => agentTrigger()?.closest('main.panel') ?? document.querySelector('main.panel')

function placed(body: Element): Found {
  const width = body.clientWidth
  const found: Found = []
  const walk = (el: Element, depth: number) => {
    for (const child of el.children) {
      const box = child.getBoundingClientRect()
      if (!box.width || !box.height) continue
      if (box.width < width - 1 && box.width >= 160) found.push([child, box])
      else if (depth < 4 && !child.matches(LISTS)) walk(child, depth + 1)
    }
  }
  walk(body, 0)
  return found.slice(0, 40)
}

function glide(found: Found, duration: number) {
  for (const [el, was] of found) {
    if (!el.isConnected || getComputedStyle(el).transform !== 'none') continue
    const now = el.getBoundingClientRect()
    if (!now.width || !now.height) continue
    const scale = Math.abs(was.width / was.height - now.width / now.height) < .01 ? was.width / now.width : 1
    const dx = was.left - now.left
    const dy = was.top - now.top
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(scale - 1) < .005) continue
    el.animate([{ transformOrigin: 'left top', transform: `translate(${dx}px, ${dy}px) scale(${scale})` }, { transformOrigin: 'left top', transform: 'none' }], { duration, easing: EASE.out })
  }
}

function useDock(open: boolean) {
  useLayoutEffect(() => {
    const root = document.documentElement
    root.toggleAttribute('data-agent-docked', open)
    remeasureSizes()
    return () => root.removeAttribute('data-agent-docked')
  }, [open])
}

const DOCKED_FROM = 900
const DOCK = { initial: 320, min: 320, max: 560 }
const RECORD_MIN = 480

function useDockRoom() {
  const [room, setRoom] = useState<number | null>(null)
  useLayoutEffect(() => {
    let watched: Element | null = null
    const measure = () => {
      const page = document.querySelector('main.panel')
      if (page !== watched) {
        observer.disconnect()
        if (page) observer.observe(page)
        watched = page
      }
      setRoom(page && innerWidth >= DOCKED_FROM ? Math.floor(innerWidth - safeInsets().right - page.getBoundingClientRect().left - RECORD_MIN) : null)
    }
    const observer = new ResizeObserver(measure)
    measure()
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [])
  return room
}

function DockEdge() {
  const room = useDockRoom()
  const { size, handle } = useEdgeResize({
    storageKey: 'legan.pane.factory-agent', ...DOCK, max: Math.min(DOCK.max, room ?? DOCK.max), edge: 'left', label: 'agent panel', controls: 'legan-agent',
  })
  const width = room === null ? null : size
  useLayoutEffect(() => {
    if (width === null) return undefined
    const { style } = document.documentElement
    style.setProperty('--agent-width', `${width}px`)
    remeasureSizes()
    return () => { style.removeProperty('--agent-width') }
  }, [width])
  return room !== null && room > DOCK.min ? <div {...handle} /> : null
}

function usePageInert(open: boolean, phone: string) {
  useLayoutEffect(() => {
    if (!open) return undefined
    const app = document.querySelector('.app')
    const sheet = matchMedia(phone)
    const apply = () => app?.toggleAttribute('inert', sheet.matches)
    apply()
    sheet.addEventListener('change', apply)
    return () => {
      sheet.removeEventListener('change', apply)
      app?.removeAttribute('inert')
    }
  }, [open, phone])
}

function usePageRoom(open: boolean, instant: boolean) {
  useLayoutEffect(() => {
    const root = document.documentElement
    const apply = (moving: boolean) => {
      const page = pageOf()
      const body = page?.querySelector(':scope > .panel-body')
      const box = page?.getBoundingClientRect()
      const right = agentTrigger()?.getBoundingClientRect().right ?? innerWidth - 8
      const room = box ? Math.round(box.right - right + Math.min(388, innerWidth - 16) + ROOM_GAP) : 0
      const on = open && !!box && box.width - room >= PAGE_MIN
      const value = on ? `${room}px` : ''
      if (on === root.hasAttribute('data-agent-room') && root.style.getPropertyValue('--ap-room') === value) return page
      const found = moving && body && !page!.hasAttribute('data-drawer') ? placed(body) : null
      if (value) root.style.setProperty('--ap-room', value)
      else root.style.removeProperty('--ap-room')
      root.toggleAttribute('data-agent-room', on)
      if (found) glide(found, open ? DURATION.medium : DURATION.base)
      return page
    }
    let watched = apply(!instant && !reduced())
    if (!open) return undefined
    const observer = new ResizeObserver(() => apply(false))
    if (watched) observer.observe(watched)
    const look = () => {
      const page = apply(false)
      if (page === watched) return
      if (watched) observer.unobserve(watched)
      watched = page
      if (page) observer.observe(page)
    }
    const timer = setInterval(look, 250)
    window.addEventListener('resize', look)
    return () => {
      clearInterval(timer)
      window.removeEventListener('resize', look)
      observer.disconnect()
    }
  }, [open, instant])
  useLayoutEffect(() => () => {
    document.documentElement.removeAttribute('data-agent-room')
    document.documentElement.style.removeProperty('--ap-room')
  }, [])
}

export function AgentPanel({ path }: { path: string }) {
  const st = useStore(s => s.agentPanel)
  const [shown, setShown] = useState(st)
  const [motion, setMotion] = useState<Motion>({ instant: false, origin: undefined, enter: false })
  if (st && st !== shown) {
    if (!shown) setMotion({ instant: fromKeyboard(), origin: triggerCorner(), enter: true })
    setShown(st)
  }
  const leaving = !st && !!shown
  if (leaving && !motion.closing) setMotion(m => ({ ...m, closing: true, instant: fromKeyboard() }))
  if (!leaving && motion.closing) setMotion(m => ({ ...m, closing: false }))
  useEffect(() => {
    if (!st || st.path === path) return
    if (follows(st.path, path)) update({ agentPanel: { ...st, path } })
    else closeAgentPanel()
  }, [st, path])
  useEffect(() => {
    if (!leaving) return undefined
    const timer = setTimeout(() => setShown(null), motion.instant || reduced() ? 0 : DURATION.base)
    return () => clearTimeout(timer)
  }, [leaving, motion.instant])
  const here = !!shown && (shown.path === path || follows(shown.path, path))
  const docked = !!shown && inFactory(shown.path)
  usePageRoom(here && !leaving && !docked, motion.instant)
  useDock(here && !leaving && docked)
  usePageInert(here && !leaving, docked ? FACTORY_PHONE : '(max-width: 480px)')
  if (!shown || !here) return null
  const style: CSSProperties & { '--ap-origin': string | undefined } = { '--ap-origin': motion.origin }
  return (
    <div className="ap-motion" data-enter={motion.enter || undefined} data-leaving={leaving || undefined} data-instant={motion.instant || undefined} inert={leaving || undefined} style={style}>
      {docked && <DockEdge />}
      {shown.talk ? <TalkFrame key={shown.key} st={shown} /> : <PanelBody key={shown.key} st={shown} />}
    </div>
  )
}

const BOTH = new Intl.ListFormat('en-GB', { type: 'conjunction' })
const NO_RUNS: Pick<Session, 'runs'> = { runs: [] }

type RunAbout = Pick<Parameters<typeof useWorkTarget>[0], 'documentId' | 'projectId' | 'sources' | 'files' | 'quote'> & { kind: 'chat' | 'document' | 'factory_chat' }

function useRunChoice(session: Session | null, issueId: string | null | undefined, { kind, ...about }: RunAbout, original?: Original) {
  const needs = NEEDS[kind]
  const issueSession = useStore(s => issueId && !session ? sessionOfIssue(s, issueId) ?? null : null)
  const runId = latestRun(session ?? issueSession ?? NO_RUNS)?.id
  const record = useStore(s => runId ? s.agentRuns?.find(r => r.id === runId) ?? null : null)
  const issue = useStore(s => issueId ? s.issues.find(i => i.id === issueId) ?? null : null)
  const pick = useWorkPick(kind)
  const own = session || issue?.build || issueSession || (needs && !can(pick?.agent, needs)) ? null : pick
  const [account, setAccount] = useState<Touched | null>(null)
  const taken = session ? null : account
  const found = useWorkTarget({ ...about, kind, sessionId: (session ?? issueSession)?.id, issueId, pick: session ? null : taken ? startPick(taken) : pickFor({ issue, issueSession, pick: own }) }, original)
  const { target, agentIds: known, uses } = found
  const agentIds = needs ? known.filter(id => can(id, needs)) : known
  const choice = runModel({ edit: found.edit, target: needs && !can(target.agent, needs) ? { ...target, agent: firstAble(needs) } : target, agentIds, session, record, issue, issueSession, pick: own })
  const ready = agentIds.includes(choice.agent)
  const usual = useStandIn(kind, choice.agent, found.chosen?.id)
  const standsIn = found.known && (own || !found.chooses) && !session && !issue?.build && !issueSession && ready ? standInWords(choice.agent, usual, found) : null
  const asks = useWaitsForYes(!session && found.waiting ? { cause: found.waiting.cause, agent: choice.agent } : null)
  const choose = (value: string, agent = choice.agent, isUsual = false) => {
    setAccount(null)
    if (session) return setSessionModel(session.id, value, found.edit)
    if (issue) return patch('issues', issue.id, { build: { agent, model: value, usualModel: isUsual, at: new Date().toISOString() } })
    const runWith = pickWorkModel(agent, value, own?.machine, isUsual)
    update(s => ({ workView: { ...s.workView, runWith } }))
  }
  const chooseAgent = (agent: AgentId, then: () => void) => {
    const take = () => { choose(modelOf(target, agent).value, agent, true); then() }
    if (issue) beforeBuild(issue.id, agent, take)
    else beforePick(null, take, { agent })
  }
  const pill = ready && knowsAgent(choice.agent) && (!session || isOwnChat(session)) ? {
    value: choice.model ?? undefined,
    placeholder: 'Default',
    note: uses && usesText(uses),
    options: modelRows(target, choice.agent, choice.agent, chosenModel(target, choice.agent, choice.model)).map(m => ({ value: m.value, label: m.short ?? m.label, iconNode: <ModelLogo model={m.value} agent={choice.agent} /> })),
    onChange: (value: string) => choose(value),
  } : undefined
  const yes = asks && { agent: asks, text: found.waiting!.text, choose: (pick: Touched, then: () => void) => { setAccount(pick); then() } }
  const unready = session || yes || taken ? null : unreadyAgent(choice.agent, found, needs)
  return { ...choice, edit: found.edit, ...(taken && { agent: taken.agent, model: null }), touched: taken ?? touched(choice, own), ready: ready || !!taken, pill, uses, chooseAgent, standsIn: yes || taken ? null : standsIn, yes, unready, unable: needs && !agentIds.length ? known.filter(knowsAgent).map(id => AGENTS[id].label) : [] }
}

const agentTrigger = () => [...document.querySelectorAll<HTMLElement>('.as-agent-trigger')].find(el => el.getClientRects().length)

export function RenameChat({ title, onSave, close, heading = 'Rename chat' }: RenameChatProps) {
  const [v, setV] = useState(title)
  const problem = titleTooLong(v, title, 'name')
  const save = () => { if (!v.trim() || problem) return; onSave(v.trim()); close() }
  return (
    <Dialog title={heading} onClose={close} width={440} footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" disabled={!v.trim() || !!problem} onClick={save}>Save</Button></>}>
      <div className="dialog-body"><Field {...(problem && { error: problem })}><Input autoFocus value={v} onChange={e => setV(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); save() } }} aria-label={heading === 'Rename chat' ? 'Chat name' : 'Session name'} /></Field></div>
    </Dialog>
  )
}
function useDrawerPosition() {
  const [box, setBox] = useState({ top: 8, right: 8 })
  useLayoutEffect(() => {
    const trigger = agentTrigger()
    const body = trigger?.closest('.panel-body')
    const place = () => {
      const rect = trigger?.getBoundingClientRect()
      const bounds = body?.getBoundingClientRect()
      const visible = rect?.width && rect.top >= (bounds?.top ?? 0) && rect.bottom <= (bounds?.bottom ?? innerHeight)
        && rect.bottom + 168 <= innerHeight && rect.right <= innerWidth
      const top = visible ? Math.round(rect.bottom) + 8 : 8
      const right = visible ? Math.max(8, Math.round(innerWidth - rect.right)) : 8
      setBox(prev => prev.top === top && prev.right === right ? prev : { top, right })
    }
    place()
    const observer = new ResizeObserver(place)
    if (trigger) observer.observe(trigger.closest('.panel') || trigger)
    if (body) observer.observe(body)
    body?.addEventListener('scroll', place, { passive: true })
    window.addEventListener('resize', place)
    return () => {
      body?.removeEventListener('scroll', place)
      window.removeEventListener('resize', place)
      observer.disconnect()
    }
  }, [])
  return box
}

const asideStyle = (box: ReturnType<typeof useDrawerPosition>): CSSProperties & { '--ap-top': string; '--ap-inset': string } => ({ '--ap-top': box.top + 'px', '--ap-inset': box.right + 'px' })

function holdEscape() {
  const trigger = agentTrigger() ?? document.querySelector<HTMLElement>('.as-agent-trigger')
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented || document.querySelector('.popover, .scrim')) return
    e.preventDefault()
    closeAgentPanel()
  }
  document.addEventListener('keydown', key)
  return () => {
    document.removeEventListener('keydown', key)
    if (!getState().agentPanel) (trigger?.isConnected ? trigger : inFactory(getRoute().path) ? agentTrigger() : undefined)?.focus({ preventScroll: true })
  }
}

function TalkFrame({ st }: { st: PanelState }) {
  const box = useDrawerPosition()
  useLayoutEffect(holdEscape, [])
  return <aside id="legan-agent" className="ap" style={asideStyle(box)} aria-label="Agent" tabIndex={-1}><PanelTalk st={st} settle={settleTalk} off={talkOff} close={closeAgentPanel} /></aside>
}

type ProjectChatProps = { project: string; session?: string; chatId?: string; onOpen: (id: string | null) => void }

export function ProjectChat({ project, onOpen, ...chat }: ProjectChatProps) {
  const [st] = useState<PanelState>(() => ({ key: uid('chat'), path: getRoute().path, project, ...chat }))
  return <PanelBody st={st} onOpen={onOpen} />
}

const newChatDraft = (project: string | null | undefined): DraftKey => `factory-chat:${project}`

let focusNewChat = false

const focusEnd = (field: HTMLTextAreaElement) => {
  field.focus({ preventScroll: true })
  field.setSelectionRange(field.value.length, field.value.length)
}

export function askInAgents(words: string) {
  const place = actions.factoryAgent?.place(getRoute().path, getState())
  if (!place) return openAgentPanel(words, undefined, true)
  const key = newChatDraft(place.project)
  const unsent = getState().composerDrafts?.[key]?.trimEnd()
  saveDraft(key, unsent && unsent !== words ? `${unsent}\n${words}` : words)
  closeAgentPanel()
  const field = document.querySelector<HTMLTextAreaElement>('.ap-page[data-new] textarea')
  if (field) focusEnd(field)
  else focusNewChat = true
  navigate(place.chats)
  return true
}

function PanelBody({ st, onOpen }: { st: PanelState; onOpen?: (id: string | null) => void }) {
  const issue = useStore(s => s.issues.find(i => i.id === st.issue)) || null
  const onScreen = useStore(s => st.document && s.documents.find(d => d.id === st.document)) || null
  const runs = useStore(s => s.runs)
  const chatId = useRef<string | null | undefined>(st.chatId)
  const chat = runs.find(r => r.id === chatId.current)
  const [draft, setDraft] = useState({ text: st.typed?.text ?? '', sources: st.sources || [], addedByHand: undefined as string[] | undefined })
  const [newChat, setNewChat] = useDraft(newChatDraft(st.project))
  const [sessionId, setSessionId] = useState(st.session ?? null)
  const [reply, setReply] = useDraft(replyDraftKey(sessionId!))
  const text = chat ? chat.draft || '' : sessionId ? reply : onOpen ? newChat : draft.text
  const sources = chat?.sources || draft.sources
  const setText = (text: string) => chat ? patchRun(chat.id, { draft: text }) : sessionId ? setReply(text) : onOpen ? setNewChat(text) : setDraft(d => ({ ...d, text }))
  const fill = (words: string) => {
    const kept = chat ? null : sessionId ? replyDraftKey(sessionId) : onOpen ? newChatDraft(st.project) : null
    if (kept) putDraft(kept, words)
    else setText(words)
  }
  const setSources = (sources: string[]) => chat ? patchRun(chat.id, { sources }) : setDraft(d => ({ ...d, ...pickedSources(d, sources) }))
  const [dropped, setDropped] = useState(false)
  const [toldHeld, setToldHeld] = useState(false)
  const [triedWithout, setTriedWithout] = useState(false)
  const factory = actions.factoryAgent
  const placed = useStore(s => JSON.stringify(chatPlace(st.context?.type, st.path, s, factory)))
  const place = useMemo(() => JSON.parse(placed) as Place | null, [placed])
  const pageProject = useStore(s => !st.issue && !st.document && st.project ? s.projects.find(p => p.id === st.project) : null) || null
  const item = dropped ? null
    : place ? { id: place.record ?? place.project, title: place.title, icon: place.icon }
    : onScreen ? { id: onScreen.id, title: onScreen.title?.trim() || 'Untitled', icon: documentMark(onScreen) }
    : issue ? { id: issue.id, title: issue.id + ' ' + issue.title, icon: 'issues' }
    : pageProject ? { id: pageProject.id, title: pageProject.name, icon: 'project' } : null
  const context = {
    sources: onScreen && !dropped ? [onScreen.id, ...sources] : sources, issue: dropped ? undefined : issue?.id, team: chat?.team || st.team || issue?.team,
    project: chat?.project || (dropped ? undefined : st.project || issue?.project),
    files: chat?.files || st.files as string[] | undefined, connection: chat?.connection || st.connection,
  }
  const messages = chat?.messages || []
  const arrived = useArrived(chatId.current && !chat ? null : messages.map(m => m.id))
  const box = useDrawerPosition()
  const defaultModel = useStore(s => s.agentModel)
  const model = chat?.model || defaultModel || MODELS[0]
  const remote = !!hostedRuns()
  const session = useSessionOrPending(sessionId)
  const attach = useReplySources(session)
  const kept = useKeptExtras(replyDraftKey(sessionId ?? ''))
  const [pageQuote, setPageQuote] = useState<Quote | null>(null)
  const quote = st.quote ?? pageQuote ?? (sessionId ? kept.quote : null)
  const runsAs = place ? 'factory_chat' : st.document && !dropped ? 'document' : 'chat'
  const runChoice = useRunChoice(session, context.issue, {
    kind: runsAs, documentId: dropped ? null : st.document, projectId: context.project, ...quotedFrom(quote, sessionId ? kept.quoted : undefined),
    ...(session ? { sources: attach.pill.sources, files: attach.pill.uploads?.ready } : { sources, files: (context.files as { fileId?: string }[] | undefined)?.flatMap(({ fileId }) => (fileId ? [{ fileId }] : [])) }),
  }, kept.original)
  const live = !!session && isLive(latestRun(session))
  const lastAt = session?.activities.at(-1)?.at
  useEffect(() => { if (sessionId && lastAt) markSeen(sessionId) }, [sessionId, lastAt])
  const question = place && latestRun(session ?? { runs: [] })?.state === 'waiting_input' ? session?.activities.findLast(a => a.type === 'elicitation') : null
  const sending = useReplySending(session)
  const lines = useStore(s => takesLine(session, s))
  const takes = useStore(s => takesNow(session, s))
  useReadSubagents(useStore(() => !!session && startedBuilds(session)) ? session : null)
  const also = useStore(s => (place && session ? alsoStops(session, s) : null))
  const follow = useFollow([session?.activities.length])
  const conv = useConversation(messages, (next: AgentChat['messages']) => {
    if (!chatId.current) {
      const prompt = next[0]!.text
      chatId.current = newRun({ prompt, title: st.title || askedText(prompt), ...context, model })
    }
    patchRun(chatId.current!, { messages: next })
  }, (live: string, busy: boolean) => patchRun(chatId.current!, { live, busy }))
  const input = useRef<HTMLTextAreaElement>(null)
  const findChat = useChatMentions(session?.id)
  const findMentions = place && factory ? beside(words => factory.find(place.project, words, getState()), findChat) : chat ? null : findChat
  const footer = useRef<HTMLDivElement>(null)
  const setQuote = (next: Quote | null) => {
    if (onOpen) setPageQuote(next)
    else update(s => ({ agentPanel: s.agentPanel && { ...s.agentPanel, quote: next } }))
    if (sessionId) keepExtras(replyDraftKey(sessionId), { quote: next })
  }
  const quoteKey = useRef(st.quoteKey)
  useEffect(() => {
    if (st.quoteKey === quoteKey.current) return
    quoteKey.current = st.quoteKey
    input.current?.focus({ preventScroll: true })
  }, [st.quoteKey])
  useToastClearance(footer)
  const historyMenu = usePopover<HTMLButtonElement>()
  const holding = useStore(s => !dropped && st.document ? documentRun(s, st.document) : null)
  const holder = holding?.id ?? null
  const holderWaits = useWaiting(holding)
  const started = !!chat || !!session
  const title = session ? sessionName(session as Parameters<typeof sessionName>[0], issue) : chat?.title || st.title || 'New chat'
  const shown = session ?? chat
  const inWork = place ? { label: 'Open in Agents', icon: 'chat', path: place.chats } : { label: 'Open in Work', icon: 'railWork', path: '/work' }
  const workPath = shown ? inWork.path + '/' + shown.id : inWork.path
  const rename = () => openDialog(close => <RenameChat title={title} onSave={(title: string) => chat ? patchRun(chat.id, { title }) : update(s => ({ agentPanel: s.agentPanel && { ...s.agentPanel, title } }))} close={close} />)
  const del = () => chat && deleteChat(confirmDialog, () => {
    remove('runs', chat.id)
    if (onOpen) onOpen(null)
    else closeAgentPanel()
    toast('Chat deleted')
  })
  const openInWork = (e: ReactMouseEvent<HTMLElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
    e.preventDefault()
    if (!shown && place) putDraft(newChatDraft(place.project), text)
    else if (!shown) {
      update({ workDraft: context as Context })
      if (text.trim()) putDraft('work', text)
    }
    closeAgentPanel()
    navigate(workPath)
  }
  const sessions = useStore(s => s.agentSessions)
  const issues = useStore(s => s.issues)
  const agentRuns = useStore(s => s.agentRuns)
  const history = useMemo(() => panelHistory({ agentSessions: sessions, runs, issues, agentRuns }, { issue: st.issue, document: st.document, project: st.project, current: shown?.id, limit: Infinity }),
    [sessions, runs, issues, agentRuns, st.issue, st.document, st.project, shown?.id])
  const aboutLabel = onScreen ? (onScreen.kind === 'deck' ? 'About this deck' : 'About this document') : issue ? 'About ' + issue.id : 'About this project'
  const talks = useStore(s => s.conversation === true) && !st.issue && !st.document && !st.project
  const newChatItem: MenuItem = { id: 'new', label: 'New chat', icon: 'plusSmall', onSelect: () => showChat({ issue: st.issue, document: st.document, sources: [], team: st.team, project: st.project }) }
  const historyItems = (query: string): MenuItem[] => talks ? [] : [
    ...(!query || norm(newChatItem.label).includes(norm(query)) ? [newChatItem] : []),
    ...historyPage(history, query).flatMap(g => [
      ...(query ? [] : [{ header: g.label === 'about' ? aboutLabel : g.label }]),
      ...g.rows.map(r => ({
        id: r.id, label: r.title, icon: r.icon ?? undefined,
        trail: r.unread ? <span className="ap-unread" role="img" aria-label="Unread" /> : null,
        onSelect: () => showChat({ issue: r.issue ?? st.issue, document: st.document, project: st.project, team: st.team, ...(r.kind === 'session' ? { session: r.id } : { chatId: r.id }) }),
      })),
    ]),
  ]
  const recentItems = historyItems('')
  const chatItems: MenuItem[] = [
    { id: 'rename', label: 'Rename…', icon: 'edit', shortcut: '⇧ R', onSelect: rename },
    { separator: true },
    copyChatItem(chat)!,
    { separator: true },
    { id: 'delete', label: 'Delete', icon: 'trash', shortcut: '⌘ ⌫', danger: true, onSelect: del },
  ]
  const draftItems: MenuItem[] = [
    ...(onOpen ? [] : [{ id: 'rename', label: 'Rename…', icon: 'edit', onSelect: rename }]),
    { id: 'clear', label: 'Clear draft', icon: 'close', disabled: !text.trim(), onSelect: () => { setText(''); input.current?.focus({ preventScroll: true }) } },
  ]
  const optionItems = () => session ? sessionMenuItems(session, !place) : chat ? chatItems : draftItems
  const onCardKey = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (!chat || e.defaultPrevented || (e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'TEXTAREA') return
    if (e.shiftKey && e.key.toLowerCase() === 'r') { e.preventDefault(); rename() }
    else if ((e.metaKey || e.ctrlKey) && e.key === 'Backspace') { e.preventDefault(); del() }
  }

  const sent = useRef(false)
  useEffect(() => {
    if (st.prompt && !sent.current) {
      sent.current = true
      if (!remote && !sessionId && !place) conv.send(st.prompt, context)
      else {
        fill(st.prompt)
        if (st.send) startSession(st.prompt)
      }
    }
  }, [st.prompt, conv.send])
  useLayoutEffect(() => {
    if (onOpen) {
      if (focusNewChat && input.current) focusEnd(input.current)
      focusNewChat = false
      return undefined
    }
    input.current?.focus({ preventScroll: true })
    if (st.typed) input.current?.setSelectionRange(st.typed.from, st.typed.to)
    return holdEscape()
  }, [])

  const about = place && { record: dropped ? null : place.record }
  const asking = session && latestRun(session)
  const answersBuild = asking?.state === 'waiting_input' && !!agentRuns?.find(r => r.id === asking.id)?.work
  const mentioned = (q: string) => (answersBuild ? [] : factory?.mentioned(q, getState()) ?? [])
  const startSession = (q: string, later?: true): void | ReturnType<typeof toast> => {
    if (session) {
      const sent = attach.sent()
      if (followUp(session.id, q, { later, preview: runChoice.edit, quote, ...sent, ...(about && { factory: about, sources: [...'sources' in sent ? sent.sources ?? [] : [], ...mentioned(q)] }) })) { attach.clear(); if (quote) setQuote(null) }
      return
    }
    if (place && computerNeeded()) return setTriedWithout(true)
    if (!canStartWork()) return
    const id = startWork(panelWork({ prompt: withQuote(quote, q), quote, agent: about ? can(runChoice.agent, 'factoryChat') ? runChoice.agent : firstAble('factoryChat') : runChoice.ready ? runChoice.agent : undefined, model: runChoice.model, touched: runChoice.touched, issue: context.issue ?? null, project: context.project ?? null, document: dropped ? null : st.document ?? null, factory: about, addedByHand: draft.addedByHand, sources: about ? [...sources, ...mentioned(q)] : sources, files: context.files as Parameters<typeof panelWork>[0]['files'] }))
    if (!id) return toast('Legan doesn’t have access here')
    setText('')
    if (quote) setQuote(null)
    if (onOpen) onOpen(id)
    else setSessionId(id)
  }
  const suggestions = dropped ? [] : place ? place.starts : suggestionsFor({ issue: context.issue, document: st.document, documentKind: onScreen?.kind === 'deck' ? 'deck' : onScreen?.template ? 'template' : blankDocument(onScreen) ? 'blank' : 'document', project: context.project })
  const suggest = (prompt: string) => {
    fromLegan(prompt)
    flushSync(() => fill(prompt))
    const field = input.current
    if (!field) return
    field.focus({ preventScroll: true })
    field.setSelectionRange(prompt.length, prompt.length)
  }
  const send = (later?: true) => {
    const q = text.trim()
    if (!q || runChoice.unable.length) return
    if (runChoice.unready?.blocked) return
    if (!session && holder) return setToldHeld(true)
    if (remote || session || place) return startSession(q, later)
    if (conv.busy) return
    setText('')
    if (quote) setQuote(null)
    conv.send(withQuote(quote, q), context)
  }

  const fresh = !!onOpen && !started
  const body = (
    <div key="body" ref={session ? follow.ref : undefined} className="ap-body">
      {!started && suggestions.length > 0 && (
        <div className="ap-start" role="group" aria-label="Suggestions">
          {suggestions.map(s => (
            <Button key={s.label} kind="ghost" icon={s.icon} className="ap-suggestion" onClick={() => suggest(s.prompt)}>{s.label}</Button>
          ))}
        </div>
      )}
      {session && (
        <RecordLinks value={place && factory ? factory.link : null}>
        <div className="ap-session">
          <SessionActivities session={session} onChoose={choice => { followUp(session.id, choice, { factory: about }) }} onReply={a => { setQuote({ label: promptTitle(a.body), text: a.body!, runId: a.runId }); input.current?.focus({ preventScroll: true }) }} replyBox={input} />
          <SessionFiles session={session} />
          {place && <BuildsBlock session={session} />}
        </div>
        </RecordLinks>
      )}
      {chat && <Thread messages={messages} stream={conv.stream} arrived={arrived} onTask={(t, i) => { if (startTask(t, i, chat)) closeAgentPanel() }} onEdit={m => { setText(m.text); input.current?.focus() }} onReply={() => input.current?.focus()} />}
    </div>
  )
  const foot = (
    <div key="foot" ref={footer} className="ap-foot" onKeyDownCapture={e => removeQuoteOnBackspace(e, { quote, value: text, onRemove: () => setQuote(null) })}>
      {runChoice.unable.length > 0 && (
        <Callout tone="pending" size="sm" icon="server" title={`Factory needs ${anyAgent('factoryChat')}`}>
          <p>Only {BOTH.format(runChoice.unable)} {runChoice.unable.length > 1 ? 'are' : 'is'} ready on your computer. Install {anyAgent('factoryChat')} there or sign in to it, then send your message.</p>
          <Button size="sm" onClick={() => navigate(COMPUTER_LINK)}>Open Router</Button>
        </Callout>
      )}
      {(remote || place) && !holder && runChoice.standsIn && !runChoice.unready && <Inline wrap padding={2}><span role="status">{runChoice.standsIn}</span></Inline>}
      {runChoice.unready && !runChoice.unable.length && (
        <Inline wrap padding={2}>
          <span role="status">{runChoice.unready.text}</span>
          {runChoice.unready.others.map(id => (
            <Button key={id} size="sm" onClick={() => runChoice.chooseAgent(id, () => input.current?.focus({ preventScroll: true }))}>Choose {AGENTS[id].label}</Button>
          ))}
        </Inline>
      )}
      {runChoice.yes && !runChoice.unable.length && (
        <Inline wrap padding={2}>
          <span role="status">{runChoice.yes.text}</span>
          <OrderWays agent={runChoice.yes.agent} kind={runsAs} onChoose={pick => runChoice.yes!.choose(pick, () => input.current?.focus({ preventScroll: true }))} />
        </Inline>
      )}
      {session && !place && <ChatWeb chat={session} />}
      {session && factory && <factory.Suggestions session={session.id} />}
      {(!started || place) && item && (
        <div className="as-sources" role="group" aria-label="Context">
          <ResourceLink key={item.id} title={item.title} icon={item.icon} onRemove={() => { setDropped(true); input.current?.focus({ preventScroll: true }) }} />
        </div>
      )}
      {!session && holder && toldHeld && (
        <p className="ap-held" role="status">
          <span>{holderWaits ? `Legan is ${lower(holderWaits.label)}.` : 'Legan is still working on this document.'}</span>
          <Button size="sm" kind="ghost" onClick={() => showChat({ session: holder, issue: st.issue, document: st.document, team: st.team, project: st.project })}>Open its chat</Button>
        </p>
      )}
      {place && !session && <ComputerNeeded held={triedWithout && !!text.trim()} field={() => input.current} />}
      <QuoteChip quote={quote} onRemove={() => { setQuote(null); input.current?.focus({ preventScroll: true }) }} />
      {session && <EditedAnswer session={session} />}
      <ReplyPill inputRef={input} value={text} onChange={setText} onSend={() => send()} onSendLater={takes ? () => send(true) : undefined}
        onStop={session ? () => stopRun(session.id) : conv.stop} busy={session ? live || (lines && sending) : conv.busy} keeps={lines || (!!session && !!goesOnByItself(session))} sending={sending && !lines} stopping={!!session && latestRun(session)?.state === 'stopping'} stopLabel={also ? `Stop, also ${also}` : undefined}
        placeholder={question ? question.choices ? 'Or type your answer' : 'Type your answer' : place ? 'Ask Legan, @ to mention a record' : session ? 'Reply to Legan…' : 'Ask Legan…'}
        mentions={findMentions}
        {...(session ? attach.pill : { sources, onSourcesChange: setSources })}
        model={remote || session || place ? runChoice.pill : { value: model, options: MODELS.map(m => ({ value: m, label: m.replace(/^Claude /, ''), iconNode: <ModelLogo model={m} /> })), onChange: (m: string) => { update({ agentModel: m }); if (chat) patchRun(chat.id, { model: m }) } }} />
      {(remote || session || place) && <AccountLine uses={runChoice.uses} className="ap-uses" />}
    </div>
  )
  const Shell = onOpen ? 'section' : 'aside'
  return (
    <Shell {...(onOpen ? { className: 'ap ap-page', 'aria-label': 'Chat', 'data-chat': shown?.id, 'data-new': !shown || undefined } : { id: 'legan-agent', className: 'ap', style: asideStyle(box), 'aria-label': 'Agent', tabIndex: -1 })} onKeyDown={onCardKey}>
      <header className="ap-head">
        {!onOpen && !talks && (started || recentItems.length > 1) ? (
          <Button kind="ghost" className="ap-current" ref={historyMenu.ref} title={title} aria-label={title + ', chat history'}
            aria-haspopup="menu" aria-expanded={historyMenu.open} onClick={historyMenu.toggle}>
            <span className="ap-title">{title}</span><Icon name="chevronDown" />
          </Button>
        ) : <h2 className="ap-current ap-title" title={title}>{title}</h2>}
        {onOpen && started && <IconButton icon="plus" label="New chat" keys="C" onClick={() => onOpen(null)} />}
        <ActionMenu label="Chat options" size="md" align="end" width={229} items={optionItems} />
        {!onOpen && <Tooltip label={inWork.label}><Button kind="ghost" icon={inWork.icon} className="ap-open" to={workPath} aria-label={inWork.label} onClick={openInWork} /></Tooltip>}
        {!onOpen && <IconButton {...(place ? { icon: 'sidebar', className: 'ap-dock' } : { icon: 'close' })} label="Close agent" keys="Esc" onClick={closeAgentPanel} />}
      </header>
      {historyMenu.open && <Menu anchor={historyMenu.anchor} onClose={historyMenu.close} align="start" width={300} room="calc(min(388px, 100vw - 16px) - 2 * var(--space-2-5))" label="Chat history" search={recentItems.length > 10} placeholder="Find a chat…" items={query => query ? historyItems(query) : recentItems} />}
      {fresh && <h3 className="ap-ask">What’s next?</h3>}
      {fresh ? [foot, body] : [body, foot]}
    </Shell>
  )
}
