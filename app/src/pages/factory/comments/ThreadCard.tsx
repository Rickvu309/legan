import { useLayoutEffect, useRef, type CSSProperties, type MouseEvent } from 'react'
import { Button, useCut } from '../../../design-system/index.ts'
import { cutText } from '../../../lib/cutText.ts'
import { CommentThread } from '../kit/RecordComments.tsx'
import { moreOf, type More } from './more.ts'
import type { Placed } from './useDocComments.ts'
import './comments.css'

type ThreadCardProps = { placed: Placed; active: boolean; onActive: (id: string) => void; onQuote?: (() => void) | undefined; label?: string | undefined; className?: string; style?: CSSProperties | undefined }

export function ThreadCard({ placed, active, onActive, onQuote, label, className = '', style }: ThreadCardProps) {
  const { comment, at, edited } = placed
  const { id, quote, messages, resolvedAt } = comment
  const card = useRef<HTMLElement>(null)
  const wants = useRef<More['to'] | null>(null)
  const [measure, cut] = useCut<HTMLElement>()
  const first = messages[0]?.id
  useLayoutEffect(() => {
    measure(active ? null : card.current?.querySelector<HTMLElement>('.fac-message-text') ?? null)
    return () => measure(null)
  }, [measure, active, first])
  useLayoutEffect(() => {
    const to = wants.current
    wants.current = null
    if (active && to) (to === 'reply' ? card.current?.querySelector('.fac-say textarea') as HTMLElement | null : card.current)?.focus({ preventScroll: true })
  }, [active])
  const unfold = (to: More['to']) => {
    wants.current = to
    onActive(id)
  }
  const press = ({ target, currentTarget }: MouseEvent) => {
    if (active || !(target instanceof Element) || !currentTarget.contains(target) || target.closest('button, a, textarea')) return
    if (getSelection()?.isCollapsed !== false) onActive(id)
  }
  const more = active ? null : moreOf({ replies: messages.length - 1, cut, resolved: !!resolvedAt })
  const note = [label, edited && at && (label ? 'edited since' : 'Edited since')].filter(Boolean).join(', ')
  return (
    <article ref={card} className={'cmt-card ' + className} style={style} data-thread={id} data-active={active || undefined} data-folded={!active || undefined}
      tabIndex={-1} aria-label={quote ? `Comment on “${cutText(quote.text, 61)}”` : 'Comment on the whole document'} onClick={press}>
      {note && <p className="cmt-note">{note}</p>}
      <CommentThread comment={{ ...comment, quote: onQuote ? quote : null, messages: active ? messages : messages.slice(0, 1) }} {...(!at && { state: 'older' })} {...(onQuote && at && { onQuote })} {...(!active && { onUnfold: () => onActive(id) })} />
      {more && <Button size="sm" kind="ghost" className="cmt-more" onClick={() => unfold(more.to)}>{more.text}</Button>}
    </article>
  )
}
