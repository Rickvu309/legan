import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button, Collapse, copyWithToast, Icon, IconButton, Select, Textarea, toast, Tooltip } from '../../design-system'
import { getState, uid, useStore } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import { answer } from './match.js'
import { clock } from './runs.js'
import { startWork } from './sessions.js'
import { useSources } from './Sources.jsx'
import { pageLink } from '../pageLink.js'

const CITE_ICON = { issue: 'issues', project: 'project', doc: 'docLink' }

export function copyChatItem(run) {
  if (!run) return null
  const copyText = () => {
    const lines = run.kind === 'chat'
      ? run.messages.map(m => (m.role === 'user' ? 'You: ' : 'Legan: ') + m.text)
      : [run.prompt, ...run.notes.map(n => n.text)]
    copyWithToast(lines.join('\n\n'), 'Conversation copied')
  }
  const text = { id: 'text', label: 'Copy conversation', onSelect: copyText }
  // A fresh Storybook tab can restore seeded sessions only.
  if (run.sessionOnly) return { ...text, icon: 'copy' }
  return { id: 'copy', label: 'Copy', icon: 'copy', submenu: [
    { id: 'link', label: 'Copy link', onSelect: () => copyWithToast(pageLink('/workbench/' + run.id), 'Link copied') },
    text,
  ] }
}

export function Cite({ c }) {
  return (
    <a className="as-cite" href={'#' + c.to}>
      <Icon name={CITE_ICON[c.kind] || 'docLink'} />{c.label}
    </a>
  )
}


// The tool steps Legan "runs" before it answers, from what the reply cites.
function stepsFor(prompt, reply) {
  const short = prompt.length > 32 ? prompt.slice(0, 32) + '…' : prompt
  const steps = [{ live: 'Searching your work', title: 'Searched your work', detail: `“${short}”` }]
  const kinds = [...new Set((reply.cites || []).map(c => c.kind))]
  for (const k of kinds) {
    const names = reply.cites.filter(c => c.kind === k).map(c => c.label).join(', ')
    steps.push(k === 'issue' ? { live: 'Looking at issues', title: 'Looked at issues', detail: names }
      : k === 'project' ? { live: 'Reading the project', title: 'Read the project', detail: names }
        : { live: 'Reading documents', title: 'Read documents', detail: names })
  }
  return steps
}
export const summaryOf = steps => steps.map(s => s.title.charAt(0).toLowerCase() + s.title.slice(1)).join(', ').replace(/^./, c => c.toUpperCase())

// Messages live with the caller (store or local state); the live reply lives here.
// The live reply moves through Linear's phases: "Thinking…", a step label, then streamed text.
// onStatus(text, busy) reports the live step, so the Work sidebar can show it under the title.
export function useConversation(messages, commit, onStatus) {
  const [stream, setStream] = useState(null)
  const ref = useRef(messages)
  ref.current = messages
  const timers = useRef([])
  const pending = useRef(null)
  const commitRef = useRef(commit)
  commitRef.current = commit
  const statusRef = useRef(onStatus)
  statusRef.current = onStatus

  const clear = () => { timers.current.forEach(t => { clearTimeout(t); clearInterval(t) }); timers.current = [] }

  const settle = useCallback((partial) => {
    const p = pending.current
    if (!p) return
    pending.current = null
    clear()
    const stopped = partial != null
    const worked = Math.max(1, Math.round((Date.now() - p.started) / 1000))
    const text = stopped ? partial : p.reply.text
    const next = [...ref.current, { id: uid('m'), role: 'agent', text: text || 'Stopped.', cites: stopped ? [] : p.reply.cites, task: stopped ? null : p.reply.task, steps: p.steps, worked, stopped }]
    ref.current = next
    commitRef.current(next)
    statusRef.current?.(stopped ? 'Stopped' : p.reply.cites?.length ? summaryOf(p.steps.slice(0, 2)) : 'Answered your question', false)
    setStream(null)
  }, [])

  const send = useCallback((text, context) => {
    const t = text.trim()
    if (!t || pending.current) return
    const attachments = ref.current.length ? {} : { files: context?.files, connection: context?.connection }
    const next = [...ref.current, { id: uid('m'), role: 'user', text: t, time: clock(), ...attachments }]
    ref.current = next
    commitRef.current(next)
    const reply = answer(getState(), t, context)
    const steps = stepsFor(t, reply)
    pending.current = { reply, steps, started: Date.now(), shown: '' }
    setStream({ phase: 'thinking', label: 'Thinking…' })
    statusRef.current?.('Working…', true)
    const at = (ms, fn) => timers.current.push(setTimeout(fn, ms))
    steps.forEach((s, i) => at(700 + i * 900, () => { setStream({ phase: 'step', label: s.live + '…' }); statusRef.current?.(s.live, true) }))
    at(700 + steps.length * 900, () => {
      let n = 0
      const tick = setInterval(() => {
        n += 3
        if (!pending.current) return
        pending.current.shown = reply.text.slice(0, n)
        if (n >= reply.text.length) settle()
        else setStream({ phase: 'text', text: pending.current.shown })
      }, 18)
      timers.current.push(tick)
    })
  }, [settle])

  const stop = useCallback(() => { if (pending.current) settle(pending.current.shown) }, [settle])

  useEffect(() => () => { if (pending.current) settle() }, [settle])

  return { stream, send, stop, busy: !!stream }
}

/* ---------- Pieces shared by the Work thread and the Agent drawer ---------- */

// "Thinking…" or the live step, revealed after 150ms with a highlight band sweeping across it.
export const Shimmer = ({ children, className = '' }) => <p className={'as-shimmer ' + className} role="status">{children}</p>

// How long a run took, in Linear's words: seconds under a minute, then minutes, then hours.
export function duration(seconds) {
  const unit = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
  if (seconds < 60) return unit(seconds, 'second')
  const minutes = Math.round(seconds / 60)
  return minutes < 60 ? unit(minutes, 'minute') : unit(Math.round(seconds / 3600), 'hour')
}

// When a thread started, as Linear stamps it: "Today 2:11 PM", "Yesterday …", a weekday this week, else the date.
export function stampOf(at, now = new Date()) {
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return null
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000)
  if (days === 0) return `Today ${time}`
  if (days === 1) return `Yesterday ${time}`
  if (days > 1 && days < 7) return `${d.toLocaleDateString('en-US', { weekday: 'long' })} ${time}`
  const year = d.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}
  return `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...year })}, ${time}`
}

// A muted line that opens what it folds: "Worked for 11 minutes ▸", "Used 3 tools ▸".
// What it folds mounts on the first open, so a long session doesn't build every run's work up front.
function Fold({ head, className = '', children }) {
  const [open, setOpen] = useState(false)
  const [shown, setShown] = useState(false)
  const toggle = () => { setShown(true); setOpen(o => !o) }
  return (
    <div className={'as-fold ' + className}>
      <button type="button" className="as-fold-head" aria-expanded={open} onClick={toggle}>
        {head}<Icon name="caretRight" className={open ? 'open' : ''} />
      </button>
      <Collapse open={open}>{shown && <div className="as-fold-body">{children}</div>}</Collapse>
    </div>
  )
}

// Linear's "Worked for N minutes ▸": once a run is done, what Legan thought and did on the way folds under it.
export function WorkedFor({ seconds, stopped, children, className = '' }) {
  return <Fold className={'as-worked ' + className} head={`${stopped ? 'Stopped after' : 'Worked for'} ${duration(seconds)}`}>{children}</Fold>
}

// Tools Legan used in a row, folded as "Used 3 tools": one line each, the step then what it touched.
export function ToolsFold({ steps, className = '' }) {
  return (
    <Fold className={'as-tools-fold ' + className} head={steps.length === 1 ? 'Used 1 tool' : `Used ${steps.length} tools`}>
      <ul className="as-tools">
        {steps.map((s, i) => (
          <li key={s.id ?? i} className={'as-tool' + (s.status === 'error' ? ' is-failed' : '')}>
            <span className="as-tool-name">{s.title}</span>
            {s.detail && <code className="as-tool-detail">{s.detail}</code>}
            {s.status === 'error' && <span className="as-tool-state">Failed</span>}
          </li>
        ))}
      </ul>
    </Fold>
  )
}

export function MsgActions({ items, align = 'start' }) {
  return (
    <div className={'as-msg-acts ' + align}>
      {items.filter(Boolean).map(a => <IconButton key={a.label} icon={a.icon} label={a.label} size="sm" onClick={a.onClick} />)}
    </div>
  )
}

export function PromptBubble({ text, files = [], connection }) {
  const name = useStore(s => s.connections.find(c => c.id === connection)?.name)
  return (
    <div className="as-bubble">
      {text}
      {name && <span className="as-attached"><Icon name="connection" />{name}</span>}
      {files.map(file => <span className="as-attached" key={file}><Icon name="attach" />{file}</span>)}
    </div>
  )
}

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

// Keeps a thread's scroll at the newest message while the person reads at the end, and lets them scroll back
// without being pulled down. away: they are far enough up for the Latest pill; toEnd: back to the newest.
export function useFollow(deps) {
  const ref = useRef(null)
  const stick = useRef(true)
  const [away, setAway] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    const onScroll = () => {
      const gap = el.scrollHeight - el.scrollTop - el.clientHeight
      stick.current = gap < 48
      setAway(gap > 80)
    }
    // the reply growing or the window resizing keeps the end in view
    const observer = new ResizeObserver(() => { if (stick.current) el.scrollTop = el.scrollHeight })
    observer.observe(el)
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => { observer.disconnect(); el.removeEventListener('scroll', onScroll) }
  }, [])
  useLayoutEffect(() => {
    if (stick.current && ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, deps) // eslint-disable-line react-hooks/exhaustive-deps
  const toEnd = useCallback(() => {
    const el = ref.current
    if (!el) return
    stick.current = true
    el.scrollTo({ top: el.scrollHeight, behavior: reduced() ? 'auto' : 'smooth' })
  }, [])
  return { ref, away, toEnd }
}

// Linear's "↓ Latest", centered above the reply while the person reads further up.
export function LatestPill({ follow }) {
  return (
    <div className="as-latest" data-show={follow.away || undefined} inert={!follow.away || undefined}>
      <Button icon="asDown" onClick={follow.toEnd}>Latest</Button>
    </div>
  )
}

// follow: the thread keeps its own scroll at the end (the drawer). Work's pages scroll with useFollow instead.
// stamp: when the chat started, from stampOf; without it, the time of the first message today.
export function Thread({ messages, stream, onTask, onEdit, onReply, onBranch, started, stamp, follow = true }) {
  const end = useRef(null)
  useEffect(() => { if (follow) end.current?.scrollIntoView({ block: 'end' }) }, [follow, messages.length, stream?.text, stream?.label])
  const first = messages.find(m => m.time)?.time || started
  const head = stamp || (first && `Today ${first}`)
  return (
    <div className="as-thread">
      {head && <div className="as-stamp">{head}</div>}
      {messages.map((m, i) => m.role === 'user'
        ? (
          <div key={m.id} className="as-msg user">
            <PromptBubble text={m.text} files={m.files} connection={m.connection} />
            <MsgActions align="end" items={[
              { icon: 'copy', label: 'Copy message', onClick: () => copyWithToast(m.text) },
              // like Linear, Edit appears once the reply is done
              onEdit && !(stream && i === messages.length - 1) && { icon: 'edit', label: 'Edit message', onClick: () => onEdit(m) },
            ]} />
          </div>
        ) : (
          <div key={m.id} className="as-msg agent">
            {(m.worked || m.elapsed) && m.steps?.length > 0 && (
              <WorkedFor seconds={m.worked || m.elapsed} stopped={m.stopped}><ToolsFold steps={m.steps} /></WorkedFor>
            )}
            <div className="as-prose"><p>{m.text}</p></div>
            {m.cites?.length > 0 && <div className="as-cites">{m.cites.map(c => <Cite key={c.kind + c.id} c={c} />)}</div>}
            {m.task && <button type="button" className="as-suggest" onClick={() => onTask?.(m.task, m.cites?.find(c => c.kind === 'issue')?.id)}>Start this task</button>}
            <MsgActions items={[
              { icon: 'copy', label: 'Copy message', onClick: () => copyWithToast(m.text) },
              onBranch && { icon: 'asBranch', label: 'Branch chat from here', onClick: () => onBranch(i) },
              onReply && { icon: 'asReply', label: 'Reply', onClick: () => onReply(m) },
            ]} />
          </div>
        ))}
      {stream && (
        <div className="as-msg agent live">
          {stream.phase === 'text'
            ? <div className="as-prose"><p>{stream.text}<i className="as-caret" /></p></div>
            : <Shimmer key={stream.label}>{stream.label}</Shimmer>}
        </div>
      )}
      <div ref={end} />
    </div>
  )
}

// Linear's reply card: what you write on top, then the model, tools and send at the right of the row below.
// Enter sends and Shift+Enter starts a new line. While Legan works, Send becomes Stop.
// Without onSourcesChange it has no source picker, as in an agent session that works from its issue.
// model: { value, options: [{ value, label }], onChange, placeholder? } adds the model picker before the tools.
export function ReplyPill({ value, onChange, onSend, onStop, busy, placeholder = 'Reply…', inputRef, sources = [], onSourcesChange, model }) {
  const picker = useSources(sources, onSourcesChange ?? (() => {}))
  const { tools, selected } = onSourcesChange ? picker : {}
  const ready = value.trim().length > 0
  const field = useRef(null)
  const setField = useCallback(node => {
    field.current = node
    if (typeof inputRef === 'function') inputRef(node)
    else if (inputRef) inputRef.current = node
  }, [inputRef])
  // a press on the card's empty space puts the caret in the text, as Linear's does
  const focus = e => {
    if (e.target !== e.currentTarget && !e.target.classList.contains('as-reply-foot')) return
    e.preventDefault()
    field.current?.focus()
  }
  return (
    <>
      {selected}
      <div className={'as-reply' + (busy ? ' busy' : '')} onMouseDown={focus}>
        <Textarea bare autoSize rows={1} ref={setField} value={value} placeholder={placeholder} aria-label={placeholder.replace('…', '')}
          onChange={e => onChange(e.target.value)}
          onKeyDown={e => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
            e.preventDefault()
            if (!busy) onSend()
          }} />
        <div className="as-reply-foot">
          {model && (
            <Select variant="ghost" ariaLabel="Model" placeholder={model.placeholder ?? 'Model'} className="as-reply-model" value={model.value} options={model.options}
              onChange={model.onChange} align="end" width={220} />
          )}
          {tools}
          {busy
            ? <Tooltip label="Stop responding"><button key="stop" type="button" className="as-circle send pop" aria-label="Stop responding" onClick={onStop}><Icon name="asStop" /></button></Tooltip>
            : <Tooltip label="Send" keys="↵"><button key="send" type="button" className={'as-circle send pop' + (ready ? ' ready' : '')} aria-label="Send" disabled={!ready} onClick={onSend}><Icon name="asUp" /></button></Tooltip>}
        </div>
      </div>
    </>
  )
}

// The issue the answer cited is delegated to Legan with the task, so the session works on it.
export function startTask(prompt, issue, context) {
  const id = startWork({ issue, prompt, project: issue ? null : context?.project, parent: context?.id ?? null })
  if (!id) {
    toast('Legan doesn’t have access here')
    return false
  }
  navigate('/workbench/' + id)
  return true
}
