import { useLayoutEffect, useRef, type CSSProperties, type MouseEvent } from 'react'
import { Button } from '../../../design-system/index.ts'
import { CommentThread } from '../kit/RecordComments.tsx'
import type { Placed } from './useDocComments.ts'
import './comments.css'

type ThreadCardProps = { placed: Placed; active: boolean; onActive: (id: string) => void; onQuote?: (() => void) | undefined; label?: string | undefined; className?: string; style?: CSSProperties | undefined }

const repliesText = (count: number) => count === 1 ? 'Show 1 reply' : `Show ${count} replies`

export function ThreadCard({ placed, active, onActive, onQuote, label, className = '', style }: ThreadCardProps) {
  const { comment, at, edited } = placed
  const { id, quote, messages, resolvedAt } = comment
  const card = useRef<HTMLElement>(null)
  const wants = useRef<'card' | 'reply' | null>(null)
  useLayoutEffect(() => {
    const to = wants.current
    wants.current = null
    if (active && to) (to === 'reply' ? card.current?.querySelector('.fac-say textarea') as HTMLElement | null : card.current)?.focus({ preventScroll: true })
  }, [active])
  const unfold = (to: 'card' | 'reply') => {
    wants.current = to
    onActive(id)
  }
  const press = ({ target, currentTarget }: MouseEvent) => {
    if (active || !(target instanceof Element) || !currentTarget.contains(target) || target.closest('button, a, textarea')) return
    if (getSelection()?.isCollapsed !== false) onActive(id)
  }
  const replies = messages.length - 1
  const note = [label, edited && at && (label ? 'edited since' : 'Edited since')].filter(Boolean).join(', ')
  return (
    <article ref={card} className={'cmt-card ' + className} style={style} data-thread={id} data-active={active || undefined} data-folded={!active || undefined}
      tabIndex={-1} aria-label={quote ? `Comment on “${quote.text}”` : 'Comment on the whole document'} onClick={press}>
      {note && <p className="cmt-note">{note}</p>}
      <CommentThread comment={{ ...comment, quote: onQuote ? quote : null, messages: active ? messages : messages.slice(0, 1) }} {...(!at && { state: 'older' })} {...(onQuote && at && { onQuote })} />
      {!active && (replies > 0 || !resolvedAt) && (
        <Button size="sm" kind="ghost" className="cmt-more" onClick={() => unfold(replies ? 'card' : 'reply')}>{replies ? repliesText(replies) : 'Reply'}</Button>
      )}
    </article>
  )
}
