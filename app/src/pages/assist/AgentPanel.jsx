import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Input, Button, Dialog, Icon, IconButton, LeganLogo, Menu, openDialog, toast, usePopover } from '../../design-system'
import { getState, remove, uid, update, useStore } from '../../lib/store.js'
import { getRoute, match, navigate } from '../../lib/router.js'
import { agentDocument, canAssign } from './access.js'
import { canAgentRead } from '../issue/fields.js'
import { ReplyPill, Thread, copyChatItem, startTask, useConversation } from './chat.jsx'
import { newRun, patchRun } from './runs.js'
import { MODELS } from './data.js'

// Where the user is looking, so the panel can start from it.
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

export function openAgentPanel(prompt, context) {
  if (getState().agentPanel && !prompt) return closeAgentPanel()
  // Explicit composer, team, project and document choices override a focused list row.
  const issue = context?.type || context?.team ? null : contextIssue(context, true)
  const state = getState()
  const item = state.issues.find(i => i.id === issue)
  const project = context?.type === 'project' ? context.id : context?.project
  const team = state.projects.find(p => p.id === project)?.team || context?.team || item?.team
  const doc = context?.type === 'document' && state.documents.find(d => d.id === context.id)
  if (!canAssign(state, team) || (doc && !agentDocument(state, doc))) {
    toast(state.settings.agent.enabled ? 'Legan doesn’t have access here' : 'Legan is paused')
    return
  }
  if (item && !canAgentRead(item)) {
    toast('Share this issue with Legan first')
    return
  }
  showChat({
    prompt, title: context?.title, issue, project, team,
    sources: doc ? [doc.id] : context?.sources || [],
    files: context?.files, connection: context?.connection,
  })
  return true
}

function showChat(chat) {
  update({ agentPanel: { key: uid('panel'), path: getRoute().path, ...chat } })
}

export const closeAgentPanel = () => update({ agentPanel: null })

export function AgentPanel({ path }) {
  const st = useStore(s => s.agentPanel)
  useEffect(() => {
    if (st && st.path !== path) closeAgentPanel()
  }, [st, path])
  return st?.path === path ? <PanelBody key={st.key} st={st} /> : null
}

// The Agent drawer, like Linear: a 388px card right under the page's Agent button (which shows as pressed).
// It starts as a blank new chat over an "Ask Legan…" pill and closes on Esc or a second press of Agent.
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
  const [box, setBox] = useState({ top: 8, right: 8, showClose: true })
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
      setBox(prev => prev.top === top && prev.right === right && prev.showClose === !visible
        ? prev : { top, right, showClose: !visible })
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
  const runs = useStore(s => s.runs)
  const chatId = useRef(st.chatId)
  const chat = runs.find(r => r.id === chatId.current)
  const [draft, setDraft] = useState({ text: '', sources: st.sources || [] })
  const text = chat ? chat.draft || '' : draft.text
  const sources = chat?.sources || draft.sources
  const setText = text => chat ? patchRun(chat.id, { draft: text }) : setDraft(d => ({ ...d, text }))
  const setSources = sources => chat ? patchRun(chat.id, { sources }) : setDraft(d => ({ ...d, sources }))
  const context = {
    sources, issue: issue?.id, team: chat?.team || st.team || issue?.team,
    project: chat?.project || st.project || issue?.project,
    files: chat?.files || st.files, connection: chat?.connection || st.connection,
  }
  const messages = chat?.messages || []
  const box = useDrawerPosition()
  const defaultModel = useStore(s => s.agentModel)
  const model = chat?.model || defaultModel || MODELS[0]
  // The drawer and Work share one transcript, including a reply settling during navigation.
  const conv = useConversation(messages, next => {
    if (!chatId.current) {
      const prompt = next[0].text
      chatId.current = newRun({ prompt, title: st.title || prompt, ...context, model })
    }
    patchRun(chatId.current, { messages: next })
  }, (live, busy) => patchRun(chatId.current, { live, busy }))
  const input = useRef(null)
  const chatMenu = usePopover()
  const historyMenu = usePopover()
  const started = !!chat
  const title = chat?.title || 'New chat'
  const workPath = chat ? '/workbench/' + chat.id : '/workbench'
  const rename = () => openDialog(close => <RenameChat title={title} onSave={title => patchRun(chat.id, { title })} close={close} />)
  const del = () => { remove('runs', chat.id); closeAgentPanel(); toast('Chat deleted') }
  const openInWork = e => {
    e.preventDefault()
    if (!chat) update({ workDraft: { text, ...context } })
    closeAgentPanel()
    navigate(workPath)
  }
  const recent = runs.filter(r => r.kind === 'chat' && r.messages.length && r.id !== chat?.id).slice(0, 8)
  const historyItems = [
    { id: 'new', label: 'New chat', icon: 'plusSmall', onSelect: () => showChat({ issue: st.issue, sources: st.sources, team: st.team, project: st.project }) },
    ...(recent.length ? [{ header: 'Recent chats' }] : []),
    ...recent.map(r => ({ id: r.id, label: r.title, onSelect: () => showChat({ issue: r.issue, chatId: r.id }) })),
  ]
  const chatItems = [
    { id: 'rename', label: 'Rename…', icon: 'edit', shortcut: '⇧ R', onSelect: rename },
    { separator: true },
    copyChatItem(chat),
    { separator: true },
    { id: 'model', label: 'Model', icon: 'asModel', trail: <span className="ap-model">{model}</span>, submenu: MODELS.map(m => ({ id: m, label: m, checked: m === model, onSelect: () => { update({ agentModel: m }); patchRun(chat.id, { model: m }) } })), submenuWidth: 200 },
    { separator: true },
    { id: 'delete', label: 'Delete', icon: 'trash', shortcut: '⌘ ⌫', danger: true, onSelect: del },
  ]
  // ⇧R renames and ⌘⌫ deletes while focus is in the drawer but not in the text field
  const onCardKey = e => {
    if (!started || e.defaultPrevented || e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return
    if (e.shiftKey && e.key.toLowerCase() === 'r') { e.preventDefault(); rename() }
    else if ((e.metaKey || e.ctrlKey) && e.key === 'Backspace') { e.preventDefault(); del() }
  }

  const sent = useRef(false)
  useEffect(() => {
    if (st.prompt && !sent.current) {
      sent.current = true
      conv.send(st.prompt, context)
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

  const send = () => {
    const q = text.trim()
    if (!q || conv.busy) return
    setText('')
    conv.send(q, context)
  }

  // Linear's drawer appears in place, with no slide: the layout is final on the first frame.
  return (
    <aside id="legan-agent" className="ap" style={{ top: box.top, '--ap-inset': box.right + 'px' }} aria-label="Legan agent" tabIndex={-1} onKeyDown={onCardKey}>
      <header className="ap-head">
        <LeganLogo size={16} />
        {started || recent.length ? (
          <Button kind="ghost" className="ap-current" ref={historyMenu.ref} title={title}
            aria-haspopup="menu" aria-expanded={historyMenu.open} onClick={historyMenu.toggle}>
            <span className="ap-title">{title}</span><Icon name="chevronDown" />
          </Button>
        ) : <span className="ap-title">{title}</span>}
        {started && <IconButton ref={chatMenu.ref} icon="more" label="Chat options" aria-haspopup="menu" aria-expanded={chatMenu.open} onClick={chatMenu.toggle} />}
        <a className="ap-open" href={'#' + workPath} onClick={openInWork}>Open in Work<Icon name="arrowRight" /></a>
        <IconButton className={box.showClose ? '' : 'ap-close'} icon="close" label="Close agent" onClick={closeAgentPanel} />
      </header>
      {historyMenu.open && <Menu anchor={historyMenu.anchor} onClose={historyMenu.close} align="start" width={280} items={historyItems} />}
      {chatMenu.open && <Menu anchor={chatMenu.anchor} onClose={chatMenu.close} align="start" width={229} items={chatItems} />}
      <div className="ap-body">
        {started && <Thread messages={messages} stream={conv.stream} onTask={(t, i) => { if (startTask(t, i, chat)) closeAgentPanel() }} onEdit={m => { setText(m.text); input.current?.focus() }} onReply={() => input.current?.focus()} />}
      </div>
      <div className="ap-foot">
        <ReplyPill inputRef={input} value={text} onChange={setText} onSend={send} onStop={conv.stop} busy={conv.busy} placeholder="Ask Legan…"
          sources={sources} onSourcesChange={setSources} />
      </div>
    </aside>
  )
}
