import { useEffect, useRef } from 'react'
import { Icon, IconButton, Menu, Panel, WorkSpinner, toast, useHotkey, usePopover } from '../../../design-system'
import { navigate } from '../../../lib/router.js'
import { getState } from '../../../lib/store.js'
import { LatestPill, ReplyPill, Thread, stampOf, startTask, useConversation, useFollow } from '../chat.jsx'
import { newRun, patchRun } from '../runs.js'
import { MODELS } from '../data.js'
import { itemFor } from '../workList.js'
import { openRename, workItemMenu } from './rowMenu.jsx'
import { markUnread } from './triage.js'
import './session-page.css'

// A chat with Legan. The header has the chat's menu, as its Work row does.
export function ChatPage({ run }) {
  const text = run.draft || ''
  const setText = draft => patchRun(run.id, { draft })
  const input = useRef(null)
  const more = usePopover()

  const commit = msgs => patchRun(run.id, { messages: msgs })
  const status = (live, busy) => patchRun(run.id, { live, busy })
  const conv = useConversation(run.messages, commit, status)
  const follow = useFollow([run.messages.length, conv.stream?.text, conv.stream?.label])
  const started = useRef(false)
  useEffect(() => {
    if (!started.current && run.messages.length === 0) { started.current = true; conv.send(run.prompt, run) }
  }, []) // eslint-disable-line
  useEffect(() => { document.title = run.title; return () => { document.title = 'Legan' } }, [run.title])
  // Opening it reads it; Mark as unread from the header then holds until the person opens it again.
  useEffect(() => { if (run.markedUnread) markUnread(run.id, false) }, [run.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const focusReply = t => { if (t != null) setText(t); setTimeout(() => input.current?.focus(), 0) }
  const send = () => {
    const t = text.trim()
    if (!t) return
    conv.send(t, run)
    setText('')
    follow.toEnd()
  }
  // The branch starts from this chat's messages up to the one picked, and sits under it in Work.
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
      <IconButton ref={more.ref} icon="more" label="Chat options" aria-haspopup="menu" pressed={more.open} onClick={more.toggle} />
    </span>
  )
  return (
    <div className="as-session">
      <Panel className="as-sess" title={title} bodyClassName="as-sess-body">
        {more.open && <Menu anchor={more.anchor} onClose={more.close} width={220} items={workItemMenu(itemFor(getState(), run.id) ?? { id: run.id }, { header: true })} />}
        <div ref={follow.ref} className="as-sess-scroll">
          <div className="as-sess-col">
            <Thread follow={false} messages={run.messages} stream={conv.stream} started={run.startedAt} stamp={run.createdAt && stampOf(run.createdAt)} onTask={(prompt, issue) => startTask(prompt, issue, run)} onEdit={m => focusReply(m.text)} onReply={() => focusReply()} onBranch={branch} />
          </div>
        </div>
        <div className="as-sess-col foot">
          <LatestPill follow={follow} />
          <ReplyPill inputRef={input} value={text} onChange={setText} onSend={send} onStop={conv.stop} busy={conv.busy}
            sources={run.sources} onSourcesChange={sources => patchRun(run.id, { sources })}
            model={{ value: run.model || MODELS[0], options: MODELS.map(m => ({ value: m, label: m.replace(/^Claude /, '') })), onChange: m => patchRun(run.id, { model: m }) }} />
        </div>
      </Panel>
    </div>
  )
}
