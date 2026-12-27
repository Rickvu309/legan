import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type { AgentChat, ChatMessage } from '../../../../../shared/index.ts'
import { ActionMenu, Icon, ModelLogo, Panel, WorkSpinner, toast, useArrived, useHotkey, useToastClearance } from '../../../design-system/index.ts'
import { cutTitle } from '../../../lib/titles/titles.ts'
import { getRoute, hrefTo, navigate } from '../../../lib/router.ts'
import { productOf } from '../../../lib/places/places.ts'
import { getState } from '../../../lib/store.ts'
import { ReplyPill, Thread, stampOf, startTask, useConversation } from '../chat.tsx'
import { LatestPill, useFollow } from '../kit/follow.tsx'
import { useMinute } from '../time.ts'
import { newRun, patchRun } from '../runs.ts'
import { MODELS } from '../data.ts'
import { itemFor } from '../workList.ts'
import { openRename, workItemMenu } from './rowMenu.tsx'
import { markUnread } from './triage.ts'
import './session-page.css'

function ChatThread(props: Omit<Parameters<typeof Thread>[0], 'arrived'>) {
  const arrived = useArrived(props.messages.map(m => m.id))
  return <Thread {...props} arrived={arrived} />
}

export function ChatPage({ run }: { run: AgentChat }) {
  const text = run.draft || ''
  const setText = (draft: string) => patchRun(run.id, { draft })
  const input = useRef<HTMLTextAreaElement>(null)
  const foot = useRef<HTMLDivElement>(null)
  useToastClearance(foot)

  const commit = (msgs: ChatMessage[]) => patchRun(run.id, { messages: msgs })
  const status = (live: string, busy: boolean) => patchRun(run.id, { live, busy })
  const conv = useConversation(run.messages, commit, status)
  const follow = useFollow([run.messages.length])
  const now = useMinute()
  const scroller = useRef<HTMLElement | null>(null)
  const sent = useRef<number | null>(null)
  const started = useRef(false)
  useEffect(() => {
    if (!started.current && run.messages.length === 0) { started.current = true; conv.send(run.prompt, run) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { document.title = run.title; return () => { document.title = productOf(getRoute().path)?.title ?? 'Legan' } }, [run.title])
  useEffect(() => { if (run.markedUnread) markUnread(run.id, false) }, [run.id]) // eslint-disable-line react-hooks/exhaustive-deps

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
    follow.anchor([...scroller.current!.querySelectorAll<HTMLElement>('.as-msg.user')].at(-1) ?? null)
  }, [run.messages.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const scrollRef = useCallback((node: HTMLElement | null) => { scroller.current = node; follow.ref(node) }, [follow.ref])
  const runRef = useRef(run)
  useLayoutEffect(() => { runRef.current = run }, [run])
  const workspace = hrefTo('/')
  const thread = useMemo(() => {
    const focusReply = (draft?: string) => {
      if (draft != null) patchRun(runRef.current.id, { draft })
      setTimeout(() => input.current?.focus(), 0)
    }
    const branch = (upto: number): ReturnType<typeof toast> | void => {
      const source = runRef.current
      const id = newRun(source)
      if (!id) return toast('Legan doesn’t have access here')
      patchRun(id, { title: cutTitle(source.title, ' (branch)'), messages: source.messages.slice(0, upto + 1), live: 'Branched chat', parent: source.id })
      navigate('/workbench/' + id)
      toast('Chat branched')
    }
    return <ChatThread key={workspace} follow={false} messages={run.messages} stream={conv.stream} stamp={stampOf(run.createdAt, now)}
      onTask={(prompt, issue) => startTask(prompt, issue, runRef.current)} onEdit={m => focusReply(m.text)} onReply={() => focusReply()} onBranch={branch} />
  }, [run.messages, run.createdAt, conv.stream, now, workspace])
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
          <div className="as-sess-col">{thread}</div>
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
