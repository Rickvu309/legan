import { useEffect, useRef, useState } from 'react'
import { Button, Dialog, Icon, IconButton, LeganLogo, Menu, Tooltip, openDialog, toast, useExit, usePopover } from '../../design-system'
import { getState, uid, update, useStore } from '../../lib/store.js'
import { getRoute, match } from '../../lib/router.js'
import { Thread, startTask, useConversation } from './chat.jsx'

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

const EMAIL_TASKS = [
  { title: 'Draft the launch email', icon: 'mail', hint: 'Lan checks the list. I approve the email.', kind: 'task' },
  { title: 'Check who will receive it', icon: 'members', hint: 'I compare the list with unsubscribed contacts.', kind: 'task' },
  { title: 'Summarize the changes in the brief', icon: 'docRow', hint: 'I read the latest revision and list what changed.', kind: 'task' },
]
const issueTasks = i => [
  { title: `Summarize ${i.id}`, icon: 'docRow', hint: 'I read the issue and its activity.', kind: 'ask' },
  { title: `When is ${i.id} due?`, icon: 'mail', hint: 'I check the due date and its status.', kind: 'ask' },
  { title: `Draft an update for ${i.id}`, icon: 'members', hint: 'You review it before anything is sent.', kind: 'task' },
]
const GENERIC_TASKS = [
  { title: 'What is due this week?', icon: 'mail', hint: 'I read the due dates across your issues.', kind: 'ask' },
  { title: 'Who is working on the Q1 launch?', icon: 'members', hint: 'I check owners in the project.', kind: 'ask' },
  { title: 'Summarize the Q1 launch project', icon: 'docRow', hint: 'I read the project and its issues.', kind: 'ask' },
]

export function AgentPanel() {
  const st = useStore(s => s.agentPanel)
  return st ? <PanelBody key={st.key} st={st} /> : null
}

// The Agent card, like Linear: it opens right under the page's Agent button (which shows as pressed),
// starts as a blank new chat with suggestion chips above a pill composer, and closes on Esc or a second press of Agent.
const AGENT_BUTTONS = '.iss-agent, .il-agent, .ws-agent'
export const MODELS = ['Claude Opus 5.5', 'Claude Sonnet 5.5', 'Claude Haiku 5.5']

function RenameChat({ title, onSave, close }) {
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
  const issues = useStore(s => s.issues)
  const docs = useStore(s => s.documents)
  const issue = issues.find(i => i.id === st.issue) || null
  const tasks = !issue ? GENERIC_TASKS : issue.drafts?.length || issue.labels?.includes('email') ? EMAIL_TASKS : issueTasks(issue)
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
  const chatItems = [
    { id: 'rename', label: 'Rename…', icon: 'edit', shortcut: '⇧ R', onSelect: rename },
    { separator: true },
    { id: 'copy', label: 'Copy', icon: 'copy', submenu: [
      { id: 'link', label: 'Copy link', onSelect: () => { navigator.clipboard?.writeText(location.href.split('#')[0] + '#/workbench'); toast('Link copied') } },
      { id: 'text', label: 'Copy conversation', disabled: !messages.length, onSelect: () => { navigator.clipboard?.writeText(transcript()); toast('Conversation copied') } },
    ] },
    { separator: true },
    { id: 'model', label: 'Model', icon: 'sparkle', trail: <span className="ap-model">{model}</span>, submenu: MODELS.map(m => ({ id: m, label: m, checked: m === model, onSelect: () => update({ agentModel: m }) })), submenuWidth: 200 },
    { separator: true },
    { id: 'delete', label: 'Delete', icon: 'trash', shortcut: '⌘ ⌫', danger: true, onSelect: del },
  ]
  // ⇧R renames and ⌘⌫ deletes while focus is in the card but not in the text field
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

  const exitRef = useExit([[null, [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.98)' }]]], 140)
  const send = t => { const q = (t ?? text).trim(); if (q && !conv.busy) { conv.send(q); setText('') } }
  const runChip = t => (t.kind === 'task' && issue ? (closeAgentPanel(), startTask(t.title)) : send(t.title))
  const toggle = id => setSources(l => l.includes(id) ? l.filter(x => x !== id) : [...l, id])

  return (
    <aside ref={exitRef} className="ap" style={{ top: box.top, right: box.right }} aria-label="Legan agent" tabIndex={-1} onKeyDown={onCardKey}>
      <header className="ap-head">
        <LeganLogo size={18} />
        <span className="ap-title">{title}</span>
        <IconButton ref={chatMenu.ref} icon="more" label="Chat options" pressed={chatMenu.open} onClick={chatMenu.toggle} />
        <a className="ap-open" href="#/workbench" onClick={closeAgentPanel}>Open in Work<Icon name="arrowRight" /></a>
      </header>
      {chatMenu.open && <Menu anchor={chatMenu.anchor} onClose={chatMenu.close} align="start" width={229} items={chatItems} />}
      <div className="ap-body">
        {started && <Thread messages={messages} stream={conv.stream} onTask={t => { closeAgentPanel(); startTask(t) }} />}
      </div>
      {!started && (
        <div className="ap-chips">
          {tasks.map(t => <button key={t.title} className="ap-chip" onClick={() => runChip(t)}>{t.title}</button>)}
        </div>
      )}
      <div className="ap-compose">
        <input ref={input} value={text} placeholder="Ask Legan" aria-label="Ask Legan" onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
        <Tooltip label="Add sources"><button ref={plusMenu.ref} className="ap-icon" aria-label="Add sources" aria-expanded={plusMenu.open} onClick={plusMenu.toggle}><Icon name="plus" /></button></Tooltip>
        <Tooltip label="Dictate"><button className="ap-icon" aria-label="Dictate" onClick={() => toast('Voice input is not available yet')}><Icon name="asMic" /></button></Tooltip>
        <Tooltip label={'Send · ' + model} keys="↵"><button className={'ap-send' + (text.trim() ? ' ready' : '')} aria-label="Send" disabled={!text.trim() || conv.busy} onClick={() => send()}><Icon name="asUp" /></button></Tooltip>
      </div>
      {plusMenu.open && (
        <Menu anchor={plusMenu.anchor} onClose={plusMenu.close} side="top" align="end" width={280}
          items={[{ header: 'Sources' }, ...docs.map(d => ({ id: d.id, label: d.title, icon: 'docLink', keepOpen: true, checked: sources.includes(d.id), onSelect: () => toggle(d.id) }))]} />
      )}
    </aside>
  )
}
