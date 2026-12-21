import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { ActionMenu, DURATION, EASE, Input, Button, Dialog, Icon, IconButton, Menu, ModelLogo, ResourceLink, Tooltip, openDialog, reduced, toast, usePopover, useToastClearance } from '../../design-system'
import { getState, patch, remove, uid, update, useStore } from '../../lib/store.ts'
import { getRoute, match, navigate } from '../../lib/router.ts'
import { agentDocument, canAssign } from './access.js'
import { canAgentRead } from '../../lib/issueFields.ts'
import { ReplyPill, Thread, copyChatItem, startTask, useConversation } from './chat.jsx'
import { newRun, patchRun } from './runs.js'
import { MODELS } from './data.js'
import { saveDraft, useDraft } from './drafts.js'
import { replyDraftKey, useReplySending } from './replies.js'
import { canStartWork, followUp, sessionOfIssue, setSessionModel, startWork, stopRun } from './sessions.js'
import { SessionActivities, SessionFiles, sessionMenuItems, useSessionOrPending } from './SessionView.jsx'
import { sessionName } from './workList.js'
import { isLive, latestRun } from '../../lib/agent/agentSession.ts'
import { available } from '../../lib/available.ts'
import { QuoteChip, removeQuoteOnBackspace } from './QuotedText.jsx'
import { askedText, promptTitle, withQuote } from './quote.js'
import { blankDocument, documentSession, panelWork, suggestionsFor } from './panelContext.js'
import { panelHistory } from './panelHistory.js'
import { runModel } from './runModel.js'
import { AGENTS, workTarget } from '../../lib/agent/computer.ts'
import { documentRun } from '../workspace/documents/index.js'
import { useReplySources } from './replySources.js'
import { documentMark } from '../../lib/documentMark.ts'

export function contextIssue(context, strict) {
  const s = getState()
  const given = typeof context === 'string' ? context : context?.issue?.id || context?.issue || context?.id
  if (given && s.issues.some(i => i.id === given)) return given
  const { path } = getRoute()
  const hit = match('/issue/:id', path) || match('/review/:id', path)
  if (hit && s.issues.some(i => i.id === hit.id)) return hit.id
  const row = document.querySelector('.il-row.selected[data-id], .il-row.focused[data-id]')?.dataset.id
  if (row && s.issues.some(i => i.id === row)) return row
  const inbox = match('/inbox/:id', path)
  const n = inbox && s.inbox.find(x => x.id === inbox.id)
  if (n) return n.issue
  const run = match('/workbench/:id', path)
  const r = run && (s.runs.find(x => x.id === run.id) || s.agentSessions.find(x => x.id === run.id))
  if (r?.issue) return r.issue
  return strict ? null : s.issues.find(i => i.drafts?.length)?.id || null
}

const unread = context => !!(context?.team || context?.kind || ['initiative', 'team', 'workspace'].includes(context?.type))

export function openAgentPanel(prompt, context) {
  const open = getState().agentPanel
  if (open && context?.quote && open.path === getRoute().path) {
    update({ agentPanel: { ...open, quote: context.quote, quoteKey: uid('quote') } })
    return true
  }
  if (open && !prompt) return closeAgentPanel()
  const state = getState()
  const doc = context?.type === 'document' && state.documents.find(d => d.id === context.id)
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
  const session = match('/workbench/:id', getRoute().path) ? undefined : (documentRun(state, doc?.id) ?? documentSession(state.agentSessions, doc?.id))?.id ?? (item ? sessionOfIssue(state, item.id)?.id : undefined)
  showChat({
    session,
    prompt: available('localRunner') || !unread(context) ? prompt : undefined, send: context?.type === 'compose',
    title: context?.title, issue, project, team, document: doc ? doc.id : undefined,
    sources: doc ? [] : context?.sources || [],
    files: context?.files, connection: context?.connection, quote: context?.quote ?? null, quoteKey: context?.quote ? uid('quote') : undefined,
  })
  return true
}

function showChat(chat) {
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

function placed(body) {
  const width = body.clientWidth
  const found = []
  const walk = (el, depth) => {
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

function glide(found, duration) {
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

function usePageInert(open) {
  useLayoutEffect(() => {
    if (!open) return undefined
    const app = document.querySelector('.app')
    const sheet = matchMedia('(max-width: 480px)')
    const apply = () => app?.toggleAttribute('inert', sheet.matches)
    apply()
    sheet.addEventListener('change', apply)
    return () => {
      sheet.removeEventListener('change', apply)
      app?.removeAttribute('inert')
    }
  }, [open])
}

function usePageRoom(open, instant) {
  useLayoutEffect(() => {
    const root = document.documentElement
    const apply = moving => {
      const page = pageOf()
      const body = page?.querySelector(':scope > .panel-body')
      const box = page?.getBoundingClientRect()
      const right = agentTrigger()?.getBoundingClientRect().right ?? innerWidth - 8
      const room = box ? Math.round(box.right - right + Math.min(388, innerWidth - 16) + ROOM_GAP) : 0
      const on = open && !!box && box.width - room >= PAGE_MIN
      const value = on ? `${room}px` : ''
      if (on === root.hasAttribute('data-agent-room') && root.style.getPropertyValue('--ap-room') === value) return page
      const found = moving && body && !page.hasAttribute('data-drawer') ? placed(body) : null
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

export function AgentPanel({ path }) {
  const st = useStore(s => s.agentPanel)
  const [shown, setShown] = useState(st)
  const [motion, setMotion] = useState({ instant: false, origin: undefined, enter: false })
  if (st && st !== shown) {
    if (!shown) setMotion({ instant: fromKeyboard(), origin: triggerCorner(), enter: true })
    setShown(st)
  }
  const leaving = !st && !!shown
  if (leaving && !motion.closing) setMotion(m => ({ ...m, closing: true, instant: fromKeyboard() }))
  if (!leaving && motion.closing) setMotion(m => ({ ...m, closing: false }))
  useEffect(() => {
    if (st && st.path !== path) closeAgentPanel()
  }, [st, path])
  useEffect(() => {
    if (!leaving) return undefined
    const timer = setTimeout(() => setShown(null), motion.instant || reduced() ? 0 : DURATION.base)
    return () => clearTimeout(timer)
  }, [leaving, motion.instant])
  usePageRoom(!!shown && !leaving && shown.path === path, motion.instant)
  usePageInert(!!shown && !leaving && shown.path === path)
  if (shown?.path !== path) return null
  return (
    <div className="ap-motion" data-enter={motion.enter || undefined} data-leaving={leaving || undefined} data-instant={motion.instant || undefined} inert={leaving || undefined} style={{ '--ap-origin': motion.origin }}>
      <PanelBody key={shown.key} st={shown} />
    </div>
  )
}

const NO_COMPUTER = {}

function useRunChoice(session, issueId) {
  const computer = useStore(s => s.computer) ?? NO_COMPUTER
  const listed = useStore(s => s.computers)
  const { target, agentIds } = useMemo(() => workTarget(computer, listed), [computer, listed])
  const runId = session ? latestRun(session)?.id : null
  const record = useStore(s => runId ? s.agentRuns?.find(r => r.id === runId) ?? null : null)
  const issue = useStore(s => issueId ? s.issues.find(i => i.id === issueId) ?? null : null)
  const issueSession = useStore(s => issueId && !session ? sessionOfIssue(s, issueId) ?? null : null)
  const pick = useStore(s => s.workView?.runWith ?? null)
  const choice = runModel({ target, agentIds, session, record, issue, issueSession, pick })
  const ready = agentIds.includes(choice.agent)
  const choose = value => {
    if (session) return setSessionModel(session.id, value)
    if (issue) return patch('issues', issue.id, { build: { agent: choice.agent, model: value, at: new Date().toISOString() } })
    update(s => ({ workView: { ...s.workView, runWith: { agent: choice.agent, model: value } } }))
  }
  const pill = ready ? {
    value: choice.model,
    placeholder: 'Default',
    options: AGENTS[choice.agent].models.map(m => ({ value: m.value, label: m.short, iconNode: <ModelLogo model={m.value} agent={choice.agent} /> })),
    onChange: choose,
  } : undefined
  return { ...choice, ready, pill }
}

const agentTrigger = () => [...document.querySelectorAll('.as-agent-trigger')].find(el => el.getClientRects().length)

export function RenameChat({ title, onSave, close, heading = 'Rename chat' }) {
  const [v, setV] = useState(title)
  const save = () => { if (!v.trim()) return; onSave(v.trim()); close() }
  return (
    <Dialog title={heading} onClose={close} width={440} footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" disabled={!v.trim()} onClick={save}>Save</Button></>}>
      <div className="dialog-body"><Input autoFocus value={v} onChange={e => setV(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); save() } }} aria-label={heading === 'Rename chat' ? 'Chat name' : 'Session name'} /></div>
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

function PanelBody({ st }) {
  const issue = useStore(s => s.issues.find(i => i.id === st.issue)) || null
  const onScreen = useStore(s => st.document && s.documents.find(d => d.id === st.document)) || null
  const runs = useStore(s => s.runs)
  const chatId = useRef(st.chatId)
  const chat = runs.find(r => r.id === chatId.current)
  const [draft, setDraft] = useState({ text: '', sources: st.sources || [] })
  const [sessionId, setSessionId] = useState(st.session ?? null)
  const [reply, setReply] = useDraft(replyDraftKey(sessionId))
  const text = chat ? chat.draft || '' : sessionId ? reply : draft.text
  const sources = chat?.sources || draft.sources
  const setText = text => chat ? patchRun(chat.id, { draft: text }) : sessionId ? setReply(text) : setDraft(d => ({ ...d, text }))
  const setSources = sources => chat ? patchRun(chat.id, { sources }) : setDraft(d => ({ ...d, sources }))
  const [dropped, setDropped] = useState(false)
  const [toldHeld, setToldHeld] = useState(false)
  const pageProject = useStore(s => !st.issue && !st.document && st.project ? s.projects.find(p => p.id === st.project) : null) || null
  const item = dropped ? null
    : onScreen ? { id: onScreen.id, title: onScreen.title?.trim() || 'Untitled', icon: documentMark(onScreen) }
    : issue ? { id: issue.id, title: issue.id + ' ' + issue.title, icon: 'issues' }
    : pageProject ? { id: pageProject.id, title: pageProject.name, icon: 'project' } : null
  const context = {
    sources: onScreen && !dropped ? [onScreen.id, ...sources] : sources, issue: dropped ? undefined : issue?.id, team: chat?.team || st.team || issue?.team,
    project: chat?.project || (dropped ? undefined : st.project || issue?.project),
    files: chat?.files || st.files, connection: chat?.connection || st.connection,
  }
  const messages = chat?.messages || []
  const box = useDrawerPosition()
  const defaultModel = useStore(s => s.agentModel)
  const model = chat?.model || defaultModel || MODELS[0]
  const remote = !available('localRunner')
  const session = useSessionOrPending(sessionId)
  const runChoice = useRunChoice(session, context.issue)
  const live = !!session && isLive(latestRun(session))
  const sending = useReplySending(session)
  const attach = useReplySources(session)
  const conv = useConversation(messages, next => {
    if (!chatId.current) {
      const prompt = next[0].text
      chatId.current = newRun({ prompt, title: st.title || askedText(prompt), ...context, model })
    }
    patchRun(chatId.current, { messages: next })
  }, (live, busy) => patchRun(chatId.current, { live, busy }))
  const input = useRef(null)
  const foot = useRef(null)
  const quote = st.quote ?? null
  const asked = quote && { label: quote.label, text: quote.text }
  const setQuote = next => update(s => ({ agentPanel: s.agentPanel && { ...s.agentPanel, quote: next } }))
  const quoteKey = useRef(st.quoteKey)
  useEffect(() => {
    if (st.quoteKey === quoteKey.current) return
    quoteKey.current = st.quoteKey
    input.current?.focus({ preventScroll: true })
  }, [st.quoteKey])
  useToastClearance(foot)
  const historyMenu = usePopover()
  const holder = useStore(s => !dropped && st.document ? documentRun(s, st.document)?.id ?? null : null)
  const started = !!chat || !!session
  const title = session ? sessionName(session, issue) : chat?.title || st.title || 'New chat'
  const shown = session ?? chat
  const workPath = shown ? '/workbench/' + shown.id : '/workbench'
  const rename = () => openDialog(close => <RenameChat title={title} onSave={title => chat ? patchRun(chat.id, { title }) : update(s => ({ agentPanel: s.agentPanel && { ...s.agentPanel, title } }))} close={close} />)
  const del = () => { remove('runs', chat.id); closeAgentPanel(); toast('Chat deleted') }
  const openInWork = e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
    e.preventDefault()
    if (!shown) {
      update({ workDraft: context })
      if (text.trim()) saveDraft('work', text)
    }
    closeAgentPanel()
    navigate(workPath)
  }
  const sessions = useStore(s => s.agentSessions)
  const issues = useStore(s => s.issues)
  const agentRuns = useStore(s => s.agentRuns)
  const history = useMemo(() => panelHistory({ agentSessions: sessions, runs, issues, agentRuns }, { issue: st.issue, document: st.document, current: shown?.id }),
    [sessions, runs, issues, agentRuns, st.issue, st.document, shown?.id])
  const aboutLabel = onScreen ? (onScreen.kind === 'deck' ? 'About this deck' : 'About this document') : issue ? 'About ' + issue.id : 'About this'
  const historyItems = [
    { id: 'new', label: 'New chat', icon: 'plusSmall', onSelect: () => showChat({ issue: st.issue, document: st.document, sources: [], team: st.team, project: st.project }) },
    ...history.flatMap(g => [
      { header: g.label === 'about' ? aboutLabel : g.label },
      ...g.rows.map(r => ({
        id: r.id, label: r.title, icon: r.icon,
        trail: r.unread ? <span className="ap-unread" role="img" aria-label="Unread" /> : null,
        onSelect: () => showChat(r.kind === 'session' ? { issue: r.issue, session: r.id } : { issue: r.issue, chatId: r.id }),
      })),
    ]),
  ]
  const chatItems = [
    { id: 'rename', label: 'Rename…', icon: 'edit', shortcut: '⇧ R', onSelect: rename },
    { separator: true },
    copyChatItem(chat),
    { separator: true },
    { id: 'delete', label: 'Delete', icon: 'trash', shortcut: '⌘ ⌫', danger: true, onSelect: del },
  ]
  const draftItems = [
    { id: 'rename', label: 'Rename…', icon: 'edit', onSelect: rename },
    { id: 'clear', label: 'Clear draft', icon: 'close', disabled: !text.trim(), onSelect: () => { setText(''); input.current?.focus({ preventScroll: true }) } },
  ]
  const optionItems = () => session ? sessionMenuItems(session) : chat ? chatItems : draftItems
  const onCardKey = e => {
    if (!chat || e.defaultPrevented || e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return
    if (e.shiftKey && e.key.toLowerCase() === 'r') { e.preventDefault(); rename() }
    else if ((e.metaKey || e.ctrlKey) && e.key === 'Backspace') { e.preventDefault(); del() }
  }

  const sent = useRef(false)
  useEffect(() => {
    if (st.prompt && !sent.current) {
      sent.current = true
      if (!remote && !sessionId) conv.send(st.prompt, context)
      else {
        setText(st.prompt)
        if (st.send) startSession(st.prompt)
      }
    }
  }, [st.prompt, conv.send])
  useLayoutEffect(() => {
    const trigger = agentTrigger()
    input.current?.focus({ preventScroll: true })
    const key = e => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented || document.querySelector('.popover, .scrim')) return
      e.preventDefault()
      closeAgentPanel()
    }
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('keydown', key)
      if (!getState().agentPanel && trigger?.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [])

  const startSession = q => {
    if (session) {
      if (followUp(session.id, q, { quote: asked, ...attach.sent() })) { attach.clear(); if (asked) setQuote(null) }
      return
    }
    if (!canStartWork()) return
    const id = startWork(panelWork({ prompt: withQuote(asked, q), agent: runChoice.ready ? runChoice.agent : undefined, model: runChoice.model, issue: context.issue ?? null, project: context.project ?? null, document: dropped ? null : st.document ?? null, sources, files: context.files }))
    if (!id) return toast('Legan doesn’t have access here')
    setText('')
    if (asked) setQuote(null)
    setSessionId(id)
  }
  const suggestions = dropped ? [] : suggestionsFor({ issue: context.issue, document: st.document, documentKind: onScreen?.kind === 'deck' ? 'deck' : onScreen?.template ? 'template' : blankDocument(onScreen) ? 'blank' : 'document', project: context.project })
  const suggest = prompt => {
    flushSync(() => setText(prompt))
    const field = input.current
    if (!field) return
    field.focus({ preventScroll: true })
    field.setSelectionRange(prompt.length, prompt.length)
  }
  const send = () => {
    const q = text.trim()
    if (!q) return
    if (!session && holder) return setToldHeld(true)
    if (remote || session) return startSession(q)
    if (conv.busy) return
    setText('')
    if (asked) setQuote(null)
    conv.send(withQuote(asked, q), context)
  }

  return (
    <aside id="legan-agent" className="ap" style={{ '--ap-top': box.top + 'px', '--ap-inset': box.right + 'px' }} aria-label="Agent" tabIndex={-1} onKeyDown={onCardKey}>
      <header className="ap-head">
        {started || historyItems.length > 1 ? (
          <Button kind="ghost" className="ap-current" ref={historyMenu.ref} title={title} aria-label={title + ', chat history'}
            aria-haspopup="menu" aria-expanded={historyMenu.open} onClick={historyMenu.toggle}>
            <span className="ap-title">{title}</span><Icon name="chevronDown" />
          </Button>
        ) : <h2 className="ap-current ap-title" title={title}>{title}</h2>}
        <ActionMenu label="Chat options" size="md" align="end" width={229} items={optionItems} />
        <Tooltip label="Open in Work"><Button kind="ghost" icon="railWorkbench" className="ap-open" to={workPath} aria-label="Open in Work" onClick={openInWork} /></Tooltip>
        <IconButton icon="close" label="Close agent" keys="Esc" onClick={closeAgentPanel} />
      </header>
      {historyMenu.open && <Menu anchor={historyMenu.anchor} onClose={historyMenu.close} align="start" width={300} room="calc(min(388px, 100vw - 16px) - 2 * var(--space-2-5))" label="Chat history" search={historyItems.length > 10} placeholder="Find a chat…" items={historyItems} />}
      <div className="ap-body">
        {!started && suggestions.length > 0 && (
          <div className="ap-start" role="group" aria-label="Suggestions">
            {suggestions.map(s => (
              <Button key={s.label} kind="ghost" icon={s.icon} className="ap-suggestion" onClick={() => suggest(s.prompt)}>{s.label}</Button>
            ))}
          </div>
        )}
        {!started && suggestions.length === 0 && <p className="ap-hint">Ask about anything in this workspace.</p>}
        {session && (
          <div className="ap-session">
            <SessionActivities session={session} onReply={a => { setQuote({ label: promptTitle(a.body), text: a.body }); input.current?.focus({ preventScroll: true }) }} />
            <SessionFiles session={session} />
          </div>
        )}
        {chat && <Thread messages={messages} stream={conv.stream} onTask={(t, i) => { if (startTask(t, i, chat)) closeAgentPanel() }} onEdit={m => { setText(m.text); input.current?.focus() }} onReply={() => input.current?.focus()} />}
      </div>
      <div ref={foot} className="ap-foot" onKeyDownCapture={e => removeQuoteOnBackspace(e, { quote, value: text, onRemove: () => setQuote(null) })}>
        {!started && item && (
          <div className="as-sources" role="group" aria-label="Context">
            <ResourceLink key={item.id} title={item.title} icon={item.icon} onRemove={() => { setDropped(true); input.current?.focus({ preventScroll: true }) }} />
          </div>
        )}
        {!session && holder && toldHeld && (
          <p className="ap-held" role="status">
            <span>Legan is still working on this document.</span>
            <Button size="sm" kind="ghost" onClick={() => showChat({ session: holder, issue: st.issue, document: st.document, team: st.team, project: st.project })}>Open its conversation</Button>
          </p>
        )}
        <QuoteChip quote={quote} onRemove={() => { setQuote(null); input.current?.focus({ preventScroll: true }) }} />
        <ReplyPill inputRef={input} value={text} onChange={setText} onSend={send}
          onStop={session ? () => stopRun(session.id) : conv.stop} busy={session ? live : conv.busy} sending={sending} stopping={!!session && latestRun(session)?.state === 'stopping'}
          placeholder={session ? 'Reply to Legan…' : 'Ask Legan…'}
          {...(session ? attach.pill : { sources, onSourcesChange: setSources })}
          model={remote || session ? runChoice.pill : { value: model, options: MODELS.map(m => ({ value: m, label: m.replace(/^Claude /, ''), iconNode: <ModelLogo model={m} /> })), onChange: m => { update({ agentModel: m }); if (chat) patchRun(chat.id, { model: m }) } }} />
      </div>
    </aside>
  )
}
