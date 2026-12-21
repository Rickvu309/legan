import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { ActionMenu, Icon, ModelLogo, Panel, WorkSpinner, toast, useHotkey, useToastClearance } from '../../../design-system'
import { navigate } from '../../../lib/router.js'
import { getState } from '../../../lib/store.js'
import { LatestPill, ReplyPill, Thread, stampOf, startTask, useConversation, useFollow } from '../chat.jsx'
import { useMinute } from '../time.js'
import { newRun, patchRun } from '../runs.js'
import { MODELS } from '../data.js'
import { itemFor } from '../workList.js'
import { openRename, workItemMenu } from './rowMenu.jsx'
import { markUnread } from './triage.js'
import './session-page.css'

export function ChatPage({ run }) {
  const text = run.draft || ''
  const setText = draft => patchRun(run.id, { draft })
  const input = useRef(null)
  const foot = useRef(null)
  useToastClearance(foot)

  const commit = msgs => patchRun(run.id, { messages: msgs })
  const status = (live, busy) => patchRun(run.id, { live, busy })
  const conv = useConversation(run.messages, commit, status)
  const follow = useFollow([run.messages.length])
  const now = useMinute()
  const scroller = useRef(null)
  const sent = useRef(null)
  const started = useRef(false)
  useEffect(() => {
    if (!started.current && run.messages.length === 0) { started.current = true; conv.send(run.prompt, run) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { document.title = run.title; return () => { document.title = 'Legan' } }, [run.title])
  useEffect(() => { if (run.markedUnread) markUnread(run.id, false) }, [run.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const focusReply = t => { if (t != null) setText(t); setTimeout(() => input.current?.focus(), 0) }
  const send = () => {
    const t = text.trim()
    if (!t) return
    sent.current = run.messages.length
    conv.send(t, run)
    setText('')
  }
  useLayoutEffect(() => {
    if (sent.current == null || run.messages.length <= sent.current) return
    sent.current = null
    follow.anchor([...scroller.current.querySelectorAll('.as-msg.user')].at(-1))
  }, [run.messages.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const scrollRef = useCallback(node => { scroller.current = node; follow.ref(node) }, [follow.ref])
  const branch = upto => {
    const id = newRun(run)
    if (!id) return toast('Legan doesn’t have access here')
    patchRun(id, { title: run.title + ' (branch)', messages: run.messages.slice(0, upto + 1), live: 'Branched chat', parent: run.id })
    navigate('/workbench/' + id)
    toast('Chat branched')
  }
  useHotkey('shift+r', () => openRename(run.id))

  const title = (
    <span className="as-sess-title">
      <span className="as-sess-mark">{conv.busy ? <WorkSpinner /> : <Icon name="asChat" />}</span>
      <span className="as-sess-name">{run.title}</span>
      <ActionMenu label="Chat options" size="md" align="start" width={220}
        items={() => workItemMenu(itemFor(getState(), run.id) ?? { id: run.id }, { header: true })} />
    </span>
  )
  return (
    <div className="as-session">
      <Panel className="as-sess" title={title} bodyClassName="as-sess-body">
        <div ref={scrollRef} className="as-sess-scroll">
          <div className="as-sess-col">
            <Thread follow={false} messages={run.messages} stream={conv.stream} stamp={stampOf(run.createdAt, now)} onTask={(prompt, issue) => startTask(prompt, issue, run)} onEdit={m => focusReply(m.text)} onReply={() => focusReply()} onBranch={branch} />
          </div>
        </div>
        <div ref={foot} className="as-sess-col foot">
          <LatestPill follow={follow} />
          <ReplyPill inputRef={input} value={text} onChange={setText} onSend={send} onStop={conv.stop} busy={conv.busy}
            sources={run.sources} onSourcesChange={sources => patchRun(run.id, { sources })}
            model={{ value: run.model || MODELS[0], options: MODELS.map(m => ({ value: m, label: m.replace(/^Claude /, ''), iconNode: <ModelLogo model={m} /> })), onChange: m => patchRun(run.id, { model: m }) }} />
        </div>
      </Panel>
    </div>
  )
}
