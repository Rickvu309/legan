import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { EmptyState, SegmentedControl } from '../../../design-system/index.ts'
import type { DocContent } from '../docs/content.ts'
import { startThread } from '../kit/comments.ts'
import { CommentComposer } from '../kit/RecordComments.tsx'
import { ThreadCard } from './ThreadCard.tsx'
import type { DocComments, Placed } from './useDocComments.ts'
import './comments.css'

type View = 'open' | 'resolved'

type CommentsListProps = { comments: DocComments; content: DocContent; active: string | null; onActive: (id: string | null) => void; onQuote: (placed: Placed) => void; readOnly?: boolean }

const EMPTY = {
  open: { title: 'No open comments', text: 'Select some text and choose Comment, or write about the whole document below.' },
  resolved: { title: 'No resolved comments', text: 'A thread moves here when you resolve it.' },
}

export function CommentsList({ comments, content, active, onActive, onQuote, readOnly = false }: CommentsListProps) {
  const { on, project, threads, open } = comments
  const [view, setView] = useState<View>('open')
  const list = useRef<HTMLDivElement>(null)
  const shown = threads.filter(one => !!one.comment.resolvedAt === (view === 'resolved'))
  const latest = useRef({ threads, view })
  latest.current = { threads, view }

  useEffect(() => {
    const chosen = active && latest.current.threads.find(one => one.comment.id === active)
    if (chosen) setView(chosen.comment.resolvedAt ? 'resolved' : 'open')
  }, [active])
  useLayoutEffect(() => {
    if (active) list.current?.querySelector(`[data-thread="${CSS.escape(active)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active, view])

  const held = useRef<string | null>(null)
  const before = useRef<{ view: View; ids: string[] }>({ view, ids: [] })
  const ids = shown.map(one => one.comment.id)
  useLayoutEffect(() => {
    const last = before.current
    before.current = { view, ids }
    const gone = last.view === view ? last.ids.find(id => !ids.includes(id) && (id === held.current || id === active)) : undefined
    if (!gone) return
    const at = last.ids.indexOf(gone)
    const next = [...last.ids.slice(at + 1), ...last.ids.slice(0, at).toReversed()].find(id => ids.includes(id)) ?? null
    const focused = document.activeElement
    if (held.current === gone && (!focused || focused === document.body)) {
      const to = next ? list.current?.querySelector<HTMLElement>(`[data-thread="${CSS.escape(next)}"]`) : list.current?.querySelector<HTMLElement>('[role=radio][aria-checked=true]')
      to?.focus({ preventScroll: true })
      held.current = next
    }
    if (active === gone) onActive(next)
  })

  const labelOf = ({ comment, at }: Placed) => {
    if (!comment.quote) return 'Whole document'
    const n = at?.length ? content.criteria.findIndex(one => one.id === at[0]!.block) : -1
    return n < 0 ? undefined : `Criterion ${n + 1}`
  }
  return (
    <div ref={list} className="cmt-list" onFocus={event => { held.current = event.target.closest<HTMLElement>('[data-thread]')?.dataset['thread'] ?? null }}>
      <div className="cmt-list-head">
        <SegmentedControl label="Which comments" value={view} onChange={id => { setView(id as View); onActive(null) }}
          options={[{ id: 'open', label: open ? `Open ${open}` : 'Open' }, { id: 'resolved', label: 'Resolved' }]} />
      </div>
      {shown.length
        ? <div className="cmt-list-threads">{shown.map(placed => {
            const { id, quote } = placed.comment
            return <ThreadCard key={id} placed={placed} active={id === active} onActive={onActive} label={labelOf(placed)} onQuote={quote ? () => { onActive(id); onQuote(placed) } : undefined} />
          })}</div>
        : <EmptyState variant="compact" {...EMPTY[view]} />}
      {view === 'open' && !readOnly && (
        <div className="cmt-list-foot">
          <CommentComposer placeholder="Comment on the document…" draftKey={`factory:comment:${on.kind}:${on.id}`} onSend={text => onActive(startThread({ on, project, text }))} />
        </div>
      )}
    </div>
  )
}
