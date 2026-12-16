import { useEffect, useRef } from 'react'
import { Icon, IconButton, Menu, Panel, WorkSpinner, openDialog, toast, useHotkey, usePopover } from '../../../design-system'
import { navigate } from '../../../lib/router.js'
import { remove, useStore } from '../../../lib/store.js'
import { ReplyPill, Thread, copyChatItem, startTask, useConversation } from '../chat.jsx'
import { newRun, patchRun } from '../runs.js'
import { RenameChat } from '../AgentPanel.jsx'
import { MODELS } from '../data.js'
import './session-page.css'

// A chat with Legan.
export function ChatPage({ run }) {
  const issue = useStore(s => s.issues.find(i => i.id === run.issue))
  const text = run.draft || ''
  const setText = draft => patchRun(run.id, { draft })
  const input = useRef(null)
  const more = usePopover()

  const commit = msgs => patchRun(run.id, { messages: msgs })
  const status = (live, busy) => patchRun(run.id, { live, busy })
  const conv = useConversation(run.messages, commit, status)
  const started = useRef(false)
  useEffect(() => {
    if (!started.current && run.messages.length === 0) { started.current = true; conv.send(run.prompt, run) }
  }, []) // eslint-disable-line
  useEffect(() => { document.title = run.title; return () => { document.title = 'Legan' } }, [run.title])

  const focusReply = t => { if (t != null) setText(t); setTimeout(() => input.current?.focus(), 0) }
  const send = () => {
    const t = text.trim()
    if (!t) return
    conv.send(t, run)
    setText('')
  }
  const branch = upto => {
    const id = newRun(run)
    if (!id) return toast('Legan doesn’t have access here')
    patchRun(id, { title: run.title + ' (branch)', messages: run.messages.slice(0, upto + 1), live: 'Branched chat' })
    navigate('/workbench/' + id)
    toast('Chat branched')
  }
  const rename = () => openDialog(close => <RenameChat title={run.title} onSave={v => patchRun(run.id, { title: v })} close={close} />)
  useHotkey('shift+r', rename)

  const title = (
    <span className="as-sess-title">
      <span className="as-sess-mark">{conv.busy ? <WorkSpinner /> : <Icon name="asChat" />}</span>
      <span className="as-sess-name">{run.title}</span>
      <IconButton ref={more.ref} icon="more" label="Chat options" pressed={more.open} onClick={more.toggle} />
    </span>
  )
  return (
    <div className="as-session">
      <Panel className="as-sess" title={title} bodyClassName="as-sess-body">
        {more.open && (
          <Menu anchor={more.anchor} onClose={more.close} width={233}
            items={[
              { id: 'rename', label: 'Rename…', icon: 'edit', shortcut: '⇧ R', onSelect: rename },
              issue && { id: 'issue', label: 'Open issue', icon: 'issues', onSelect: () => navigate('/issue/' + issue.id) },
              { separator: true },
              copyChatItem(run),
              { id: 'model', label: 'Model', icon: 'asModel', trail: <span className="ap-model">{run.model || MODELS[0]}</span>, submenu: MODELS.map(m => ({ id: m, label: m, checked: m === (run.model || MODELS[0]), onSelect: () => patchRun(run.id, { model: m }) })), submenuWidth: 200 },
              { separator: true },
              { id: 'del', label: 'Delete chat', icon: 'trash', danger: true, onSelect: () => { remove('runs', run.id); navigate('/workbench'); toast('Chat deleted') } },
            ].filter(Boolean)} />
        )}
        <div className="as-sess-scroll">
          <div className="as-sess-col">
            <Thread messages={run.messages} stream={conv.stream} started={run.startedAt} onTask={(prompt, issue) => startTask(prompt, issue, run)} onEdit={m => focusReply(m.text)} onReply={() => focusReply()} onBranch={branch} />
          </div>
        </div>
        <div className="as-sess-col foot">
          <ReplyPill inputRef={input} value={text} onChange={setText} onSend={send} onStop={conv.stop} busy={conv.busy}
            sources={run.sources} onSourcesChange={sources => patchRun(run.id, { sources })}
            model={{ value: run.model || MODELS[0], options: MODELS.map(m => ({ value: m, label: m.replace(/^Claude /, '') })), onChange: m => patchRun(run.id, { model: m }) }} />
        </div>
      </Panel>
    </div>
  )
}

