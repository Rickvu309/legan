import { useRef, type ReactNode } from 'react'
import { ActionMenu, Button, IconButton, Tooltip, useDelayedPending, useHotkey, useToastClearance } from '../../../../design-system/index.ts'
import { navigate } from '../../../../lib/router.ts'
import { counted, wordsFor } from './steps.ts'
import type { Review } from './useReview.ts'
import './changes.css'

function Dock({ label, children }: { label: string; children: ReactNode }) {
  const dock = useRef<HTMLDivElement>(null)
  useToastClearance(dock)
  return <div ref={dock} className="doc-dock"><div className="doc-bar" role="toolbar" aria-label={label}>{children}</div></div>
}

const plain = (words: string): string => words.slice(words.indexOf(':') + 2).replace(/^./, first => first.toUpperCase())

export function ReviewBar({ review }: { review: Review }) {
  return (
    <>
      <p className="sr-only" role="status">{review.said}</p>
      {review.active ? <Steps review={review} active={review.active} /> : review.next && <Next next={review.next} />}
    </>
  )
}

function Steps({ review, active }: { review: Review; active: NonNullable<Review['active']> }) {
  const { fitting, at, busy, go, decideOne, decideAll } = review
  const total = fitting.length
  const slow = useDelayedPending(busy, { delay: 300 })
  const words = wordsFor(active.change)
  const accept = () => void decideOne('accept'), reject = () => void decideOne('reject')
  const acceptAll = () => void decideAll('accept'), rejectAll = () => void decideAll('reject')
  useHotkey('mod+enter', accept)
  useHotkey('mod+backspace', reject)
  useHotkey('mod+shift+enter', acceptAll)
  useHotkey('mod+shift+backspace', rejectAll)
  useHotkey('alt+arrowdown', () => go(1))
  useHotkey('alt+arrowup', () => go(-1))
  return (
    <Dock label="Review suggestions">
      <IconButton icon="chevronUp" label="Previous change" keys="Alt ↑" side="top" onClick={() => go(-1)} />
      <span className="doc-bar-at" aria-label={`Change ${at + 1} of ${total}`} role="img"><b>{at + 1}</b> / {total}</span>
      <IconButton icon="chevronDown" label="Next change" keys="Alt ↓" side="top" onClick={() => go(1)} />
      <i />
      <Tooltip label={plain(words.reject)} keys="Mod Backspace" side="top"><Button kind="ghost" data-act="reject" onClick={reject}>Reject</Button></Tooltip>
      <Tooltip label={plain(words.accept)} keys="Mod Enter" side="top"><Button kind="primary" data-act="accept" aria-busy={slow || undefined} onClick={accept}>Accept</Button></Tooltip>
      {total > 1 && <>
        <i />
        <span className="doc-bar-all">
          <Tooltip label={`Reject all ${total} changes`} keys="Mod Shift Backspace" side="top"><Button kind="ghost" data-act="reject-all" onClick={rejectAll}>Reject all</Button></Tooltip>
          <Tooltip label={`Accept all ${total} changes`} keys="Mod Shift Enter" side="top"><Button kind="ghost" data-act="accept-all" onClick={acceptAll}>Accept all {total}</Button></Tooltip>
        </span>
        <ActionMenu size="md" className="doc-bar-more" label="More" data-act="more" side="top" items={[
          { id: 'accept-all', label: `Accept all ${total}`, icon: 'check', shortcut: '⌘ ⇧ Enter', onSelect: acceptAll },
          { id: 'reject-all', label: `Reject all ${total}…`, icon: 'close', shortcut: '⌘ ⇧ ⌫', onSelect: rejectAll },
        ]} />
      </>}
    </Dock>
  )
}

function Next({ next }: { next: NonNullable<Review['next']> }) {
  return (
    <Dock label="Review suggestions">
      <Tooltip label={`${next.title}, ${counted(next.count, 'suggestion')}`} side="top">
        <Button kind="ghost" icon="arrowRight" className="doc-bar-next" data-act="next" onClick={() => navigate(next.path)}>Review next document</Button>
      </Tooltip>
    </Dock>
  )
}

export function ReviewOffer({ count, onReview }: { count: number; onReview: () => void }) {
  if (!count) return null
  return (
    <Dock label="Suggestions">
      <span className="doc-bar-count">{counted(count, 'suggestion')}</span>
      <Button kind="primary" onClick={onReview}>Review</Button>
    </Dock>
  )
}
