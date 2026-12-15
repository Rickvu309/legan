import { useEffect, useRef, useState } from 'react'
import { Button, Dialog, Icon, IconButton, LeganLogo, Menu, openDialog, toast, usePopover } from '../../design-system'
import { getState, uid, update, useStore } from '../../lib/store.js'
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
  // pressing Agent again closes the card, as in Linear
  if (getState().agentPanel && !prompt) return closeAgentPanel()
  const issue = contextIssue(context)
  update(s => ({ agentPanel: { key: s.agentPanel?.key || uid('panel'), issue, ask: prompt ? { id: uid('ask'), text: prompt } : null } }))
}
export const closeAgentPanel = () => update({ agentPanel: null })

export function AgentPanel() {
  const st = useStore(s => s.agentPanel)
  return st ? <PanelBody key={st.key} st={st} /> : null
}

// The Agent drawer, like Linear: a 388px card right under the page's Agent button (which shows as pressed).
// It starts as a blank new chat over an "Ask Legan…" pill and closes on Esc or a second press of Agent.
const AGENT_BUTTONS = '.iss-agent, .il-agent, .ws-agent'
export const MODELS = ['Claude Opus 5.5', 'Claude Sonnet 5.5', 'Claude Haiku 5.5']

export function RenameChat({ title, onSave, close }) {
  const [v, setV] = useState(title)
  const save = () => { if (v.trim()) onSave(v.trim()); close() }
  return (
    <Dialog title="Rename chat" onClose={close} width={440} footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={save}>Save</Button></>}>
      <div className="dialog-body"><input className="input" autoFocus value={v} onChange={e => setV(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save() } }} aria-label="Chat name" /></div>
    </Dialog>
  )
}
function anchorBox() {
  const b = [...document.querySelectorAll(AGENT_BUTTONS)].find(el => el.offsetParent)?.getBoundingClientRect()
  return b ? { top: Math.round(b.bottom + 8), right: Math.round(innerWidth - b.right) } : { top: 96, right: 20 }
}

function PanelBody({ st }) {
  const docs = useStore(s => s.documents)
  const issue = useStore(s => s.issues.find(i => i.id === st.issue)) || null
  const linked = issue && docs.find(d => issue.links?.includes(d.title))
  const [text, setText] = useState('')
  const [sources, setSources] = useState(linked ? [linked.id] : [])
  const [messages, setMessages] = useState([])
  const [box] = useState(anchorBox)
  const conv = useConversation(messages, setMessages)
  const input = useRef(null)
  const plusMenu = usePopover()
  const chatMenu = usePopover()
  const model = useStore(s => s.agentModel) || MODELS[0]
  const [name, setName] = useState(null)
  const seen = useRef(null)
  const started = messages.length > 0 || !!conv.stream
  const title = name || (started ? (messages[0]?.text || 'Chat') : 'New chat')
  const rename = () => openDialog(close => <RenameChat title={title} onSave={setName} close={close} />)
  const del = () => { setMessages([]); setName(null); setText(''); toast('Chat deleted'); closeAgentPanel() }
  const transcript = () => messages.map(m => (m.role === 'user' ? 'You: ' : 'Legan: ') + (m.text || '')).join('\n\n')
  // Open in Work carries the conversation over as a Work chat
  const openInWork = e => {
    e.preventDefault()
    closeAgentPanel()
    if (!messages.length) return navigate('/workbench')
    const id = newRun({ prompt: messages[0].text, kind: 'chat', team: issue?.team })
    patchRun(id, { title, messages, live: 'Moved from the Agent drawer', model })
    navigate('/workbench/' + id)
  }
  const chatItems = [
    { id: 'rename', label: 'Rename…', icon: 'edit', shortcut: '⇧ R', onSelect: rename },
    { separator: true },
    { id: 'copy', label: 'Copy', icon: 'copy', submenu: [
      { id: 'link', label: 'Copy link', onSelect: () => { navigator.clipboard?.writeText(location.href.split('#')[0] + '#/workbench'); toast('Link copied') } },
      { id: 'text', label: 'Copy conversation', disabled: !messages.length, onSelect: () => { navigator.clipboard?.writeText(transcript()); toast('Conversation copied') } },
    ] },
    { separator: true },
    { id: 'model', label: 'Model', icon: 'asModel', trail: <span className="ap-model">{model}</span>, submenu: MODELS.map(m => ({ id: m, label: m, checked: m === model, onSelect: () => update({ agentModel: m }) })), submenuWidth: 200 },
    { separator: true },
    { id: 'delete', label: 'Delete', icon: 'trash', shortcut: '⌘ ⌫', danger: true, onSelect: del },
  ]
  // ⇧R renames and ⌘⌫ deletes while focus is in the drawer but not in the text field
  const onCardKey = e => {
    if (e.defaultPrevented || e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return
    if (e.shiftKey && e.key.toLowerCase() === 'r') { e.preventDefault(); rename() }
    else if ((e.metaKey || e.ctrlKey) && e.key === 'Backspace') { e.preventDefault(); del() }
  }

  useEffect(() => {
    if (st.ask && seen.current !== st.ask.id) { seen.current = st.ask.id; conv.send(st.ask.text); setText('') }
  }, [st.ask]) // eslint-disable-line
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => {
    document.documentElement.dataset.agent = 'open'
    const key = e => { if (e.key === 'Escape' && !document.querySelector('.popover, .scrim')) closeAgentPanel() }
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('keydown', key); delete document.documentElement.dataset.agent }
  }, [])

  const send = () => { const q = text.trim(); if (q && !conv.busy) { conv.send(q); setText('') } }
  const toggle = id => setSources(l => l.includes(id) ? l.filter(x => x !== id) : [...l, id])

  // Linear's drawer appears in place, with no slide: the layout is final on the first frame.
  return (
    <aside className="ap" style={{ top: box.top, right: box.right }} aria-label="Legan agent" tabIndex={-1} onKeyDown={onCardKey}>
      <header className="ap-head">
        <LeganLogo size={16} />
        <span className="ap-title">{title}</span>
        {started && <IconButton ref={chatMenu.ref} icon="more" label="Chat options" pressed={chatMenu.open} onClick={chatMenu.toggle} />}
        <a className="ap-open" href="#/workbench" onClick={openInWork}>Open in Work<Icon name="arrowRight" /></a>
      </header>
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
