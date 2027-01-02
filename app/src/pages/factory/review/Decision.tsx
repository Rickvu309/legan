import { useEffect, useRef, type KeyboardEvent } from 'react'
import type { WorkReview } from '../../../../../shared/index.ts'
import { Button, Field, Icon, IconButton, Textarea } from '../../../design-system/index.ts'
import { mayDeliver } from '../kit/mayDeliver.ts'
import { ReasonButton } from '../kit/ReasonButton.tsx'
import { StageMark } from '../kit/marks.tsx'
import { onGitHub } from '../kit/repository.ts'
import { GithubPicker } from './Github.tsx'
import { TargetNote } from '../target/BuildWith.tsx'
import { useChoices } from './SpecChange.tsx'
import { reviewPath } from './paths.ts'
import { AskedPictures, ShotPicker, addShots } from './Shots.tsx'
import { SHOTS_UPLOADING, SHOT_FAILED, UNFINISHED, type ReviewState } from './useReview.ts'
import { checksOf } from '../gaps.ts'
import { verdictsOf } from './draft.ts'
import { barShort, gapWords, plural, sentBack, verdictShort } from './words.ts'
import { whenText } from '../kit/clock.ts'

const Problem = ({ text }: { text: string | null }) => <p className="fac-rv-problem" role="alert">{text}</p>

const onEscape = (close: () => void) => (event: KeyboardEvent) => {
  if (event.key !== 'Escape') return
  event.stopPropagation()
  close()
}

function Lesson({ review }: { review: ReviewState }) {
  const { draft, set } = review
  if (draft.lesson === null) return <Button kind="ghost" size="sm" icon="plus" onClick={() => set({ lesson: '' })}>Keep a lesson</Button>
  return (
    <div className="fac-rv-extra">
      <Field label="Lesson" description="You decide once more before any build gets it.">
        <Textarea bordered autoSize rows={1} maxLength={1000} placeholder="A short rule for later work orders in this project" value={draft.lesson} onChange={event => set({ lesson: event.target.value })} />
      </Field>
      <IconButton icon="close" label="Remove the lesson" onClick={() => set({ lesson: null })} />
    </div>
  )
}

function Change({ review }: { review: ReviewState }) {
  const { attempt, draft, set } = review
  const choices = useChoices(attempt)
  const open = () => review.setWriting(true)
  if (!draft.change) return <Button kind="ghost" size="sm" icon="plus" onClick={open}>Change the requirement or blueprint</Button>
  const { of, why, unfinished } = draft.change
  const choice = choices.find(item => item.id === of)
  return (
    <div className="fac-rv-extra is-card">
      <p><b>New text for {choice?.key}{unfinished && ', not added yet'}</b><span>{why}</span></p>
      <Button size="sm" onClick={open}>Edit</Button>
      <IconButton icon="close" label={`Remove the change to ${choice?.key}`} onClick={() => set({ change: null })} />
    </div>
  )
}

function NextNote({ review: { builds, next, draft } }: { review: ReviewState }) {
  if (draft.change) return <p className="fac-rv-hint">Decide the new text before you build again.</p>
  if (!next) return null
  if (!builds) return <p className="fac-rv-hint">{next.reason}</p>
  const { blocked, price, sends, warning, computer } = next.target.state
  return (
    <div className="fac-rv-hint">
      {computer && <p>Attempt {next.n} builds on {computer.computer.name}.</p>}
      {!blocked && (price || sends || warning) && <TargetNote target={next.target} />}
    </div>
  )
}

function RequestStep({ review }: { review: ReviewState }) {
  const { attempt, draft, set, shots, problem, press, close, confirm } = review
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => field.current?.focus({ preventScroll: true }), [])
  const sent = sentBack(verdictsOf(attempt.criteria, draft))
  const missing = draft.change?.unfinished ? UNFINISHED : shots.uploading ? SHOTS_UPLOADING : shots.failed ? SHOT_FAILED : draft.note.trim() || review.unmet > 0 || draft.change || review.github.pick ? null : review.changesOnly ? 'Write a note or choose an item from GitHub.' : 'Say what should change, or mark a criterion not met.'
  return (
    <form className="fac-rv-step" aria-label="Request changes" onKeyDown={onEscape(close)} onSubmit={event => {
      event.preventDefault()
      confirm()
    }}>
      <div className="fac-rv-step-fields" onPaste={event => {
        if (!event.clipboardData.files.length) return
        event.preventDefault()
        addShots(shots, event.clipboardData.files)
      }}>
        <Field label="What should change?" description={review.changesOnly ? 'Your note comes first and appears on the pull request. It’s optional if you choose GitHub items.' : sent ? `The agent also gets ${sent}. The pull request says all of it too.` : 'The agent reads this first on the next attempt. The pull request says it too.'}>
          <Textarea ref={field} bordered autoSize rows={2} maxLength={20_000} value={draft.note} onChange={event => set({ note: event.target.value })} />
        </Field>
        {review.changesOnly && <GithubPicker github={review.github} />}
        <div className="fac-rv-extras"><ShotPicker shots={shots} /><Change review={review} /><Lesson review={review} /></div>
      </div>
      <Problem text={problem} />
      {missing && !problem && <p className="fac-rv-hint">{missing}</p>}
      <NextNote review={review} />
      <div className="fac-rv-acts">
        <Button type="button" onClick={close}>Back</Button>
        {review.builds && <ReasonButton type="button" kind="ghost" reason={missing} onClick={review.sendOnly}>Send only</ReasonButton>}
        <ReasonButton type="submit" kind="primary" kbd="Mod Enter" reason={missing} loading={press.busy}>{review.builds ? 'Send and build' : 'Request changes'}</ReasonButton>
      </div>
    </form>
  )
}

function AcceptStep({ review }: { review: ReviewState }) {
  const { attempt, draft, set, gaps, stop, problem, press, close, confirm } = review
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => list.current?.focus({ preventScroll: true }), [])
  return (
    <form className="fac-rv-step" aria-label={`Accept attempt ${attempt.n}`} onKeyDown={onEscape(close)} onSubmit={event => {
      event.preventDefault()
      confirm()
    }}>
      <div className="fac-rv-step-fields">
        <h2 className="type-section" id="fac-rv-unproved">{gaps.length ? 'Accept with this not proved?' : `Accept attempt ${attempt.n}?`}</h2>
        <ul ref={list} tabIndex={-1} className="fac-rv-gaps" aria-labelledby="fac-rv-unproved">{stop && <li><Icon name="alert" /><span>{stop}</span></li>}{gaps.map((gap, i) => <li key={i}><Icon name="alert" /><span>{gapWords(gap, attempt.criteria)}</span></li>)}</ul>
        <Field label={gaps.length ? 'Why that’s fine' : 'Note'} description="Optional. Kept with your decision.">
          <Textarea bordered autoSize rows={1} maxLength={20_000} value={draft.acceptNote} onChange={event => set({ acceptNote: event.target.value })} />
        </Field>
        <div className="fac-rv-extras"><Lesson review={review} /></div>
      </div>
      <Problem text={problem} />
      <div className="fac-rv-acts"><Button type="button" onClick={close}>Back</Button><Button type="submit" kind="primary" kbd="Mod Enter" loading={press.busy}>{gaps.length ? 'Accept anyway' : `Accept attempt ${attempt.n}`}</Button></div>
    </form>
  )
}

function DecidedHead({ decided, overtaken }: { decided: WorkReview; overtaken: boolean }) {
  const accepted = decided.decision === 'accepted'
  const said = !accepted ? 'You asked for changes' : overtaken ? 'You accepted this attempt before it was built again' : 'You accepted this attempt'
  return <p className="fac-rv-decided-head">{!(accepted && overtaken) && <StageMark stage={decided.decision} />}<b>{said}, {whenText(decided.at, { mid: true })}</b></p>
}

function Decided({ review, leave }: { review: ReviewState; leave: () => void }) {
  const { order, attempt, latest, later, overtaken, decided, reopen } = review
  if (!decided) return null
  const accepted = decided.decision === 'accepted'
  const go = !latest ? `Go to ${order.key}` : accepted ? (order.stage === 'accepted' && mayDeliver(attempt) && onGitHub(attempt.repository) ? 'Go to deliver' : `Go to ${order.key}`) : order.stage === 'changes_requested' ? `Go to build attempt ${attempt.n + 1}` : `Go to ${order.key}`
  return (
    <div className="fac-rv-decided">
      <DecidedHead decided={decided} overtaken={overtaken} />
      {review.problem && <Problem text={review.problem} />}
      {decided.githubCount && <p className="fac-rv-hint">You chose {decided.githubCount} GitHub {decided.githubCount === 1 ? 'item' : 'items'} for the next attempt.</p>}
      {decided.note && <p className="fac-rv-note">{decided.note}</p>}
      <AskedPictures pictures={decided.pictures} />
      {accepted && decided.unproved.length > 0 && (
        <div className="fac-rv-unproved">
          <h3>Not proved</h3>
          <ul className="fac-rv-gaps">{decided.unproved.map((gap, i) => <li key={i}><Icon name="alert" /><span>{gapWords(gap, attempt.criteria)}</span></li>)}</ul>
        </div>
      )}
      {later && <p className="fac-rv-hint">{later}</p>}
      <div className="fac-rv-acts">
        {reopen && (overtaken || accepted) && <Button kind={overtaken ? 'primary' : 'secondary'} onClick={reopen}>{overtaken ? 'Decide again' : 'Request changes'}</Button>}
        <Button kind={reopen && overtaken ? 'secondary' : 'primary'} loading={review.press.busy} onClick={leave}>{go}</Button>
      </div>
    </div>
  )
}

function Measured({ review, showChecks }: { review: ReviewState; showChecks: () => void }) {
  const { attempt, openGaps } = review
  const checks = checksOf(attempt)
  const { issues, weak, other } = barShort(openGaps)
  const failed = checks.some(({ status }) => status === 'failed' || status === 'timed_out')
  const tone = failed ? 'fac-rv-open' : issues ? 'fac-rv-hinted' : undefined
  return (
    <>
      <Button kind="ghost" size="sm" className="fac-rv-measured" onClick={showChecks}>
        <Icon name={failed ? 'xCircle' : issues ? 'alert' : 'check'} className={tone ?? 'fac-rv-pass'} />
        <span className={tone}>{issues || `${plural(checks.length, 'check', 'checks')} passed on ${attempt.target.machineName}`}</span>
      </Button>
      {weak && <p className="fac-rv-hinted">{weak}</p>}
      {other && <p className="fac-rv-open">{other}</p>}
    </>
  )
}

export function Decision({ review, leave, showChecks }: { review: ReviewState; leave: () => void; showChecks: () => void }) {
  const { order, attempt, newer, later, overtaken, decided, judging, draft, primary, problem, press, accept, request, changesOnly } = review
  if (newer) {
    return (
      <div className="fac-rv-decided">
        {decided && <DecidedHead decided={decided} overtaken={overtaken} />}
        <p className="fac-rv-hint">Attempt {newer.n} is newer. You can only review the newest finished attempt.</p>
        <div className="fac-rv-acts"><Button to={reviewPath(order.key, newer.id === order.latestAttempt ? undefined : newer.n)}>Go to attempt {newer.n}</Button></div>
      </div>
    )
  }
  if (!judging) return decided ? <Decided review={review} leave={leave} /> : (
    <div className="fac-rv-decided">
      <p className="fac-rv-hint">{order.stage === 'canceled' ? `${order.key} is canceled, so this attempt can’t be decided.` : `Attempt ${attempt.n} hasn’t finished, so there is nothing to decide yet.`}</p>
      <div className="fac-rv-acts"><Button onClick={leave}>Go to {order.key}</Button></div>
    </div>
  )
  if (draft.step === 'changes') return <RequestStep review={review} />
  if (draft.step === 'accept') return <AcceptStep review={review} />
  return (
    <div className="fac-rv-decide">
      {later && <p className="fac-rv-hint">{later}</p>}
      <div aria-live="polite">
        <p className="fac-rv-state">{verdictShort(attempt.criteria, draft.verdicts)}</p>
        <Measured review={review} showChecks={showChecks} />
      </div>
      <Problem text={problem} />
      <div className="fac-rv-acts">
        <Button kind={changesOnly || primary === 'request' ? 'primary' : 'secondary'} onClick={request} {...((changesOnly || primary === 'request') && { kbd: 'Mod Enter' })}>Request changes</Button>
        {!changesOnly && <Button kind={primary === 'accept' ? 'primary' : 'secondary'} onClick={accept} loading={press.busy} {...(primary === 'accept' && { kbd: 'Mod Enter' })}>Accept</Button>}
      </div>
    </div>
  )
}
