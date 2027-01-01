import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ActivityItem, Button } from '../../../design-system/index.ts'
import { useTime } from '../../../lib/presentation.ts'
import { useRoute } from '../../../lib/router.ts'
import { StageMark } from '../kit/marks.tsx'
import type { AttemptProps, SlotProps } from '../work-orders/slots.ts'
import { AttemptCard } from './AttemptCard.tsx'
import { useReviewOf } from './useAttempt.ts'
import { moveEnd } from './move.ts'
import { gist, stateOf } from './words.ts'
import { whenText } from '../kit/clock.ts'

export function AttemptsSlot({ order, attempts, open }: SlotProps & { open: number | null }) {
  const latest = attempts.find(one => one.id === order.latestAttempt)
  return latest ? <ol className="fac-at-latest" aria-label="Latest attempt"><AttemptCard key={latest.id} order={order} attempts={attempts} attempt={latest} seek={open === latest.n} latest /></ol> : null
}

export function AttemptLine({ order, attempts, attempt }: AttemptProps) {
  const time = useTime()
  const { query } = useRoute()
  const { n, startedAt, state } = attempt
  const linked = query['attempt'] === String(n)
  const [open, setOpen] = useState(linked)
  const button = useRef<HTMLElement>(null)
  const pressed = useRef(false)
  const review = useReviewOf(attempt)
  const { words, stage } = stateOf(attempt, review)
  useEffect(() => { if (linked) setOpen(true) }, [linked])
  useLayoutEffect(() => {
    if (pressed.current) button.current?.focus({ preventScroll: true })
    pressed.current = false
  }, [open])
  const said = state === 'stopped' ? moveEnd(attempts, attempt) ?? gist(attempt) : gist(attempt)
  const toggle = (
    <Button ref={button} size="sm" kind="ghost" aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} attempt ${n}`} onClick={() => {
      pressed.current = true
      setOpen(!open)
    }}>{open ? 'Hide' : 'Show'}</Button>
  )
  if (open) return <AttemptCard order={order} attempts={attempts} attempt={attempt} seek={linked} actions={toggle} />
  return <ActivityItem className="fac-at-line" icon={<StageMark stage={stage} latestAttempt={state} />} actorName={`Attempt ${n}`} action={<>{[`${words}.`, said].filter(Boolean).join(' ')} <time>{time(whenText(startedAt))}</time> {toggle}</>} />
}
