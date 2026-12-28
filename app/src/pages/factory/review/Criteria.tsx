import { useEffect, useRef } from 'react'
import type { Criterion, SaidCriterion } from '../../../../../shared/index.ts'
import { Button, Icon, Kbd, SegmentedControl, Textarea } from '../../../design-system/index.ts'
import type { Verdict } from './draft.ts'
import { Places } from './Place.tsx'
import { CLAIM } from './said.ts'
import type { ReviewState } from './useReview.ts'
import { VERDICTS } from './words.ts'

const MARKS = VERDICTS.map(({ id, label }) => ({ id, label }))
const ASK: Record<Verdict | 'none', string> = { met: 'Add a note', none: 'Add a note', unmet: 'What’s wrong?', unclear: 'What’s missing?' }

function Says({ said, cut }: { said: SaidCriterion | undefined; cut: boolean }) {
  return (
    <div className="fac-rv-says">
      <p><span className="fac-rv-who">Says the agent</span> {said ? CLAIM[said.claim] : 'Nothing about this'}</p>
      {said && (said.places.length > 0 ? <Places places={said.places} /> : <p className="fac-rv-instead">{cut ? 'No files are listed here. The list was too long for Legan, so some may be left out.' : 'It names no file.'}</p>)}
    </div>
  )
}

function Row({ review, criterion, n }: { review: ReviewState; criterion: Criterion; n: number }) {
  const { draft, set, current, setCurrent, decided, before, judging, noting, setNoting } = review
  const row = useRef<HTMLLIElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const { id } = criterion
  const { said } = review.attempt
  const kept = decided?.criteria.find(item => item.id === id)
  const verdict = judging ? draft.verdicts[id] : kept?.verdict
  const note = draft.notes[id] ?? ''
  const then = before?.review.criteria.find(item => item.id === id && item.verdict !== 'met')
  const open = judging && (noting === id || !!note || verdict === 'unmet' || verdict === 'unclear')
  const shown = VERDICTS.find(item => item.id === verdict)
  const write = () => setNoting(id)
  useEffect(() => { if (noting === id) field.current?.focus() }, [noting, id])
  return (
    <li ref={row} tabIndex={-1} data-criterion={id} className={'fac-rv-crit' + (judging && current === id ? ' is-current' : '')} aria-label={`Criterion ${n}. ${criterion.text}`} onFocus={() => setCurrent(id)}
      onKeyDown={event => {
        if (event.key !== 'Enter' || event.metaKey || event.ctrlKey || event.target !== row.current || !judging) return
        event.preventDefault()
        write()
      }}>
      <span className="fac-rv-crit-n" aria-hidden="true">{n}</span>
      <div className="fac-rv-crit-main">
        <p className="fac-rv-crit-text">{criterion.text}</p>
        {then && judging && <p className="fac-rv-then"><Icon name="reply" /><span><b>{then.verdict === 'unmet' ? 'Not met' : 'Unclear'} in attempt {before?.n}.</b> {then.note}</span></p>}
      </div>
      {said && <Says said={said.criteria.find(item => item.id === id)} cut={!!said.short?.places} />}
      <div className="fac-rv-crit-set">
        {said && <span className="fac-rv-who">Your mark</span>}
        {judging
          ? <SegmentedControl variant="inset" label={`Verdict on criterion ${n}`} {...(verdict && { value: verdict })} options={MARKS} onChange={picked => set({ verdicts: { ...draft.verdicts, [id]: picked as Verdict } })} />
          : <span className="fac-rv-verdict">{shown?.label ?? 'Not judged'}</span>}
        {judging && !open && <Button kind="ghost" size="sm" className="fac-rv-add-note" aria-label={`Add note to criterion ${n}`} onClick={write}>Add note</Button>}
      </div>
      {open && <Textarea ref={field} bordered autoSize rows={1} maxLength={2000} className="fac-rv-crit-note" onBlur={() => setNoting(null)} aria-label={`Note on criterion ${n}`} value={note} placeholder={ASK[verdict ?? 'none']}
        onChange={event => set({ notes: { ...draft.notes, [id]: event.target.value } })}
        onKeyDown={event => {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          row.current?.focus()
        }} />}
      {!judging && kept?.note && <p className="fac-rv-crit-kept">{kept.note}</p>}
    </li>
  )
}

export function Criteria({ review }: { review: ReviewState }) {
  return (
    <section className="fac-rv-criteria" aria-label="Acceptance criteria">
      <div className="fac-rv-head">
        <h2 className="type-section">Acceptance criteria</h2>
        {review.judging && <p className="fac-rv-keys"><Kbd>J</Kbd><Kbd>K</Kbd> move <Kbd>1</Kbd> met <Kbd>2</Kbd> not met <Kbd>3</Kbd> unclear <Kbd>M</Kbd> note</p>}
      </div>
      <ol>{review.attempt.criteria.map((criterion, i) => <Row key={criterion.id} review={review} criterion={criterion} n={i + 1} />)}</ol>
    </section>
  )
}
