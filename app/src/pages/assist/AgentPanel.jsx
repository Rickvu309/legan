import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { copyWithToast, Input, Button, Dialog, Icon, IconButton, LeganLogo, Menu, openDialog, toast, usePopover } from '../../design-system'
import { getState, remove, uid, update, useStore } from '../../lib/store.js'
import { getRoute, match, navigate } from '../../lib/router.js'
import { ReplyPill, Thread, startTask, useConversation } from './chat.jsx'
import { newRun, patchRun } from './runs.js'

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
  const r = run && s.runs.find(x => x.id === run.id)
  if (r?.issue) return r.issue
  return strict ? null : s.issues.find(i => i.drafts?.length)?.id || null
}

export function openAgentPanel(prompt, context) {
  if (getState().agentPanel && !prompt) return closeAgentPanel()
  showChat({ issue: contextIssue(context, true), prompt })
}

function showChat({ issue, prompt, chatId }) {
  update({ agentPanel: { key: uid('panel'), path: getRoute().path, issue, prompt, chatId } })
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
export const MODELS = ['Claude Opus 5.5', 'Claude Sonnet 5.5', 'Claude Haiku 5.5']

export function RenameChat({ title, onSave, close }) {
  const [v, setV] = useState(title)
  const save = () => { if (v.trim()) onSave(v.trim()); close() }
  return (
    <Dialog title="Rename chat" onClose={close} width={440} footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={save}>Save</Button></>}>
      <div className="dialog-body"><Input autoFocus value={v} onChange={e => setV(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save() } }} aria-label="Chat name" /></div>
    </Dialog>
  )
}
function useDrawerPosition() {
  const [box, setBox] = useState({ top: 8, right: 8, showClose: true })
  useLayoutEffect(() => {
    const trigger = agentTrigger()
    const place = () => {
      const rect = trigger?.getBoundingClientRect()
      const visible = rect && rect.top >= 0 && rect.bottom + 168 <= innerHeight && rect.right <= innerWidth
      const top = visible ? Math.round(rect.bottom) + 8 : 8
      const right = visible ? Math.max(8, Math.round(innerWidth - rect.right)) : 8
      setBox({ top, right, showClose: !visible })
    }
    place()
    const observer = new ResizeObserver(place)
    if (trigger) observer.observe(trigger.closest('.panel') || trigger)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('resize', place)
      observer.disconnect()
    }
  }, [])
  return box
}

function PanelBody({ st }) {
  const docs = useStore(s => s.documents)
  const issue = useStore(s => s.issues.find(i => i.id === st.issue)) || null
  const linked = issue && docs.find(d => issue.links?.includes(d.title))
  const [text, setText] = useState('')
  const runs = useStore(s => s.runs)
  const chatId = useRef(st.chatId)
  const chat = runs.find(r => r.id === chatId.current)
  const [sources, setSources] = useState(() => chat?.sources || (linked ? [linked.id] : []))
  const messages = chat?.messages || []
  const box = useDrawerPosition()
  const defaultModel = useStore(s => s.agentModel)
  const model = chat?.model || defaultModel || MODELS[0]
  // The drawer and Work share one transcript, including a reply settling during navigation.
  const conv = useConversation(messages, next => {
    if (!chatId.current) {
      const prompt = next[0].text
      chatId.current = newRun({ prompt, kind: 'chat', team: issue?.team, project: issue?.project, sources })
      patchRun(chatId.current, { title: prompt, issue: issue?.id, model })
    }
    patchRun(chatId.current, { messages: next })
  }, (live, busy) => patchRun(chatId.current, { live, busy }))
  const input = useRef(null)
  const plusMenu = usePopover()
  const chatMenu = usePopover()
  const historyMenu = usePopover()
  const started = !!chat
  const title = chat?.title || 'New chat'
  const workPath = chat ? '/workbench/' + chat.id : '/workbench'
  const rename = () => openDialog(close => <RenameChat title={title} onSave={title => patchRun(chat.id, { title })} close={close} />)
  const del = () => { remove('runs', chat.id); closeAgentPanel(); toast('Chat deleted') }
  const transcript = () => messages.map(m => (m.role === 'user' ? 'You: ' : 'Legan: ') + (m.text || '')).join('\n\n')
  const openInWork = e => {
    e.preventDefault()
    closeAgentPanel()
    navigate(workPath)
  }
  const recent = runs.filter(r => r.kind === 'chat' && r.messages.length && r.id !== chat?.id).slice(0, 8)
  const historyItems = [
    { id: 'new', label: 'New chat', icon: 'plusSmall', onSelect: () => showChat({ issue: st.issue }) },
    ...(recent.length ? [{ header: 'Recent chats' }] : []),
    ...recent.map(r => ({ id: r.id, label: r.title, onSelect: () => showChat({ issue: r.issue, chatId: r.id }) })),
  ]
  const chatItems = [
    { id: 'rename', label: 'Rename…', icon: 'edit', shortcut: '⇧ R', onSelect: rename },
    { separator: true },
    { id: 'copy', label: 'Copy', icon: 'copy', submenu: [
      { id: 'link', label: 'Copy link', onSelect: () => copyWithToast(location.href.split('#')[0] + '#' + workPath, 'Link copied') },
      { id: 'text', label: 'Copy conversation', disabled: !messages.length, onSelect: () => copyWithToast(transcript(), 'Conversation copied') },
    ] },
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
      conv.send(st.prompt)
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

  const send = () => { const q = text.trim(); if (q && !conv.busy) { conv.send(q); setText('') } }
  const toggle = id => {
    const next = sources.includes(id) ? sources.filter(x => x !== id) : [...sources, id]
    setSources(next)
    if (started) patchRun(chat.id, { sources: next })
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
        {started && <Thread messages={messages} stream={conv.stream} onTask={t => { closeAgentPanel(); startTask(t) }} onEdit={m => { setText(m.text); input.current?.focus() }} onReply={() => input.current?.focus()} />}
      </div>
      <div className="ap-foot">
        <ReplyPill inputRef={input} value={text} onChange={setText} onSend={send} onStop={conv.stop} busy={conv.busy} placeholder="Ask Legan…"
          attachRef={plusMenu.ref} attachOpen={plusMenu.open} onAttach={plusMenu.toggle} />
      </div>
      {plusMenu.open && (
        <Menu anchor={plusMenu.anchor} onClose={plusMenu.close} side="top" align="end" width={280}
          items={[{ header: 'Sources' }, ...docs.map(d => ({ id: d.id, label: d.title, icon: 'docLink', keepOpen: true, checked: sources.includes(d.id), onSelect: () => toggle(d.id) }))]} />
      )}
    </aside>
  )
}
