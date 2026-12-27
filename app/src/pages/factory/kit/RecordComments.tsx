import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { FactoryComment, FactoryCommentMessage, FactoryLink } from '../../../../../shared/index.ts'
import { ActionMenu, ActivityTimeline, Avatar, Button, Composer, IconButton, Tooltip, toast } from '../../../design-system/index.ts'
import type { DraftKey } from './edits.ts'
import { saveDraft } from '../../../lib/drafts.ts'
import { useDisplayPeople, useTime } from '../../../lib/presentation.ts'
import { useStore } from '../../../lib/store.ts'
import { deleteMessage, editMessage, reply, resolveThread, shortTime, startThread, threadsOn } from './comments.ts'
import { whenText } from './clock.ts'
import { useKeptText } from './keptText.ts'
import './comments.css'

type CommentComposerProps = { onSend: (text: string) => void; onCancel?: () => void; placeholder?: string; autoFocus?: boolean; draftKey?: DraftKey; own?: [string, (text: string) => void]; sendLabel?: string }

export function CommentComposer({ onSend, onCancel, placeholder = 'Leave a comment…', autoFocus = false, draftKey, own, sendLabel = 'Send comment' }: CommentComposerProps) {
  const kept = useStore(s => draftKey ? s.composerDrafts[draftKey] : undefined)
  const [text, set] = own ?? [kept ?? '', (value: string) => { if (draftKey) saveDraft(draftKey, value) }]
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const field = box.current?.querySelector('textarea')
    if (!autoFocus || !field) return
    field.focus({ preventScroll: true })
    field.setSelectionRange(field.value.length, field.value.length)
  }, [autoFocus])
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || !onCancel) return
    event.preventDefault()
    event.stopPropagation()
    onCancel()
  }
  return (
    <div ref={box} className="fac-say" onKeyDownCapture={onKey}>
      <Composer variant="reply" enterSends value={text} onChange={set} placeholder={placeholder} label={placeholder.replace('…', '')} submitLabel={sendLabel}
        onSubmit={value => {
          set('')
          onSend(value)
        }} />
    </div>
  )
}

type CommentThreadProps = { comment: FactoryComment; state?: 'older'; onQuote?: () => void; onUnfold?: () => void }

export function CommentThread({ comment, state, onQuote, onUnfold }: CommentThreadProps) {
  const { id, quote, messages, resolvedAt } = comment
  return (
    <div className="fac-thread" data-resolved={!!resolvedAt || undefined}>
      <div className="fac-thread-top">
        {quote && (onQuote
          ? <Button size="sm" kind="ghost" className="fac-thread-quote" onClick={onQuote}><span className="fac-thread-words" dir="auto">{quote.text}</span></Button>
          : <blockquote className="fac-thread-quote"><span className="fac-thread-words" dir="auto">{quote.text}</span></blockquote>)}
        {state === 'older' && <span className="fac-thread-older">Points at older text</span>}
      </div>
      <ol className="fac-thread-list">
        {messages.map((message, i) => (
          <Message key={message.id} thread={id} message={message} onUnfold={onUnfold} end={!i && (
            <IconButton size="sm" icon={resolvedAt ? 'back' : 'check'} label={resolvedAt ? 'Reopen thread' : 'Resolve thread'} onClick={() => {
              resolveThread(id, !resolvedAt)
              toast(resolvedAt ? 'Thread reopened' : 'Thread resolved', { action: 'Undo', onAction: () => resolveThread(id, !!resolvedAt) })
            }} />
          )} />
        ))}
      </ol>
      {!resolvedAt && <CommentComposer onSend={text => reply(id, text)} placeholder="Reply…" sendLabel="Send reply" draftKey={`factory:reply:${id}`} />}
    </div>
  )
}

const editKey = (thread: string, message: string) => `factory:comment-edit:${thread}:${message}` as const

function EditMessage({ thread, message: { id, text }, onClose }: { thread: string; message: FactoryCommentMessage; onClose: () => void }) {
  const [words, setWords, clear] = useKeptText(editKey(thread, id), text)
  return <CommentComposer autoFocus own={[words, setWords]} placeholder="Edit comment…" sendLabel="Save" onCancel={onClose} onSend={next => {
    clear()
    editMessage(thread, id, next)
    onClose()
  }} />
}

function Message({ thread, message, onUnfold, end }: { thread: string; message: FactoryCommentMessage; onUnfold: (() => void) | undefined; end: ReactNode }) {
  const { id, by, text, at, editedAt, agent } = message
  const [editing, setEditing] = useState(false)
  const item = useRef<HTMLLIElement>(null)
  const options = useRef<HTMLElement>(null)
  const closed = useRef(false)
  useLayoutEffect(() => {
    if (editing || !closed.current) return
    closed.current = false
    if (document.activeElement && document.activeElement !== document.body) return
    const to = options.current?.checkVisibility({ visibilityProperty: true }) ? options.current : item.current?.closest<HTMLElement>('[data-thread]')
    to?.focus({ preventScroll: true })
  }, [editing])
  const time = useTime()
  const me = useStore(s => s.session.me)
  const name = useDisplayPeople().find(one => one.id === by)?.name
  const edit = () => {
    setEditing(true)
    onUnfold?.()
  }
  const close = () => {
    closed.current = true
    setEditing(false)
  }
  const drop = () => {
    const undo = deleteMessage(thread, id)
    toast('Comment deleted', { action: 'Undo', onAction: undo })
  }
  return (
    <li ref={item} className="fac-message">
      <div className="fac-message-head">
        <Avatar id={agent ? 'legan' : by} size={18} />
        <span className="fac-message-who"><span className="fac-message-name">{agent ? 'Legan' : name ?? 'Someone who left'}</span>
        <Tooltip label={time(whenText(at))}><time dateTime={at} className="fac-message-time">{shortTime(at)}{editedAt && ', edited'}</time></Tooltip></span>
        {end}
        {by === me && !agent && <ActionMenu ref={options} label="Comment options" items={[{ id: 'edit', label: 'Edit', icon: 'pencil', onSelect: edit }, { id: 'delete', label: 'Delete', icon: 'trash', danger: true, onSelect: drop }]} />}
      </div>
      {editing && !onUnfold
        ? <EditMessage thread={thread} message={message} onClose={close} />
        : <p className="fac-message-text" dir="auto">{text}</p>}
    </li>
  )
}

export type RecordEvent = { id: string; at: string; node: ReactNode }

const NONE: readonly RecordEvent[] = []

export function RecordComments({ on: { kind, id }, project, events = NONE }: { on: FactoryLink; project: string; events?: readonly RecordEvent[] }) {
  const comments = useStore(s => s.factoryComments)
  const rows = useMemo(() => [
    ...events,
    ...threadsOn(comments, { kind, id }).map(comment => ({ id: comment.id, at: comment.createdAt, node: <li className="fac-thread-card"><CommentThread comment={comment} /></li> })),
  ].toSorted((a, b) => a.at.localeCompare(b.at)), [events, comments, kind, id])
  return (
    <ActivityTimeline className="fac-activity" footer={<CommentComposer draftKey={`factory:comment:${kind}:${id}`} onSend={text => startThread({ on: { kind, id }, project, text })} />}>
      {rows.map(row => <Row key={row.id}>{row.node}</Row>)}
    </ActivityTimeline>
  )
}

const Row = ({ children }: { children: ReactNode }) => children
