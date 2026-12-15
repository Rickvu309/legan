import { useCallback, useEffect, useRef, useState } from 'react'
import { Icon, LeganLogo } from '../../design-system'
import { getState, uid } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import { answer } from './match.js'

const CITE_ICON = { issue: 'issues', project: 'project', doc: 'docLink' }

export function Cite({ c }) {
  return (
    <a className="chip as-cite" href={'#' + c.to}>
      <Icon name={CITE_ICON[c.kind] || 'docLink'} />{c.label}
    </a>
  )
}

// Messages live with the caller (store or local state); the streaming reply lives here.
export function useConversation(messages, commit) {
  const [stream, setStream] = useState(null)
  const ref = useRef(messages)
  ref.current = messages
  const timers = useRef({ wait: 0, tick: 0 })
  const pending = useRef(null)
  const commitRef = useRef(commit)
  commitRef.current = commit

  const settle = useCallback(reply => {
    pending.current = null
    clearTimeout(timers.current.wait); clearInterval(timers.current.tick)
    const next = [...ref.current, { id: uid('m'), role: 'agent', text: reply.text, cites: reply.cites, task: reply.task }]
    ref.current = next
    commitRef.current(next)
    setStream(null)
  }, [])

  const send = useCallback(text => {
    const t = text.trim()
    if (!t || pending.current) return
    const next = [...ref.current, { id: uid('m'), role: 'user', text: t }]
    ref.current = next
    commitRef.current(next)
    const reply = answer(getState(), t)
    pending.current = reply
    setStream({ text: '', thinking: true })
    timers.current.wait = setTimeout(() => {
      let n = 0
      timers.current.tick = setInterval(() => {
        n += 3
        if (n >= reply.text.length) settle(reply)
        else setStream({ text: reply.text.slice(0, n), thinking: false })
      }, 18)
    }, 450)
  }, [settle])

  useEffect(() => () => {
    clearTimeout(timers.current.wait); clearInterval(timers.current.tick)
    if (pending.current) settle(pending.current)
  }, [settle])

  return { stream, send, busy: !!stream }
}

export function Thread({ messages, stream, onTask }) {
  const end = useRef(null)
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [messages.length, stream?.text])
  return (
    <div className="as-thread">
      {messages.map(m => m.role === 'user'
        ? <div key={m.id} className="as-msg user"><div className="as-bubble">{m.text}</div></div>
        : (
          <div key={m.id} className="as-msg agent">
            <LeganLogo size={18} />
            <div className="as-answer">
              <p>{m.text}</p>
              {m.cites?.length > 0 && <div className="as-cites">{m.cites.map(c => <Cite key={c.kind + c.id} c={c} />)}</div>}
              {m.task && <button className="btn secondary sm" onClick={() => onTask?.(m.task)}>Start this task</button>}
            </div>
          </div>
        ))}
      {stream && (
        <div className="as-msg agent">
          <LeganLogo size={18} />
          <div className="as-answer">{stream.thinking ? <p className="as-thinking">Reading your work<span>.</span><span>.</span><span>.</span></p> : <p>{stream.text}<i className="as-caret" /></p>}</div>
        </div>
      )}
      <div ref={end} />
    </div>
  )
}

export const startTask = prompt => navigate('/workbench?prompt=' + encodeURIComponent(prompt))
