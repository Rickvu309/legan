import { Fragment, useEffect, useId, useState, type ReactNode } from 'react'
import type { Computer, MachineRepository, PullRequest, SpecPin, WorkAttempt, WorkDelivery, WorkOrder } from '../../../../../shared/index.ts'
import { Button, Callout, Collapse, Icon, Tooltip, useDelayedPending } from '../../../design-system/index.ts'
import { useTime } from '../../../lib/presentation.ts'
import { mayDeliver } from '../kit/mayDeliver.ts'
import { hrefTo } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { CopyCommand } from '../kit/CopyCommand.tsx'
import { recordPath, type RecordKind } from '../kit/kinds.ts'
import { StepLine } from '../kit/Step.tsx'
import { ReasonButton } from '../kit/ReasonButton.tsx'
import { Section } from '../kit/RecordPage.tsx'
import { onGitHub } from '../kit/repository.ts'
import { revisionPath } from '../work-orders/links.ts'
import { loadProblem } from '../kit/refusal.ts'
import { factoryApi } from '../api.ts'
import { checkState, ENDED_BADLY } from './askIds.ts'
import { landedHead } from '../kit/landed.ts'
import { useAsk, useReader, useShownDelivery } from './useDelivery.tsx'
import { buildsYourself, failureWords, holdsKey, isLate, laterOf, openedOf, pullFacts, pullTrouble, unseenWords, waitingWords, type Opened, type PullTrouble } from './words.ts'
import { recentText, whenText } from '../kit/clock.ts'
import type { BuildAgain } from '../work-orders/slots.ts'
import './delivery.css'

type SlotProps = { order: WorkOrder; attempts: readonly WorkAttempt[] }

export function DeliveryProblem({ order, attempts, buildAgain }: SlotProps & { buildAgain?: BuildAgain }) {
  const found = useShownDelivery(order, attempts)
  const last = useStore(s => s.workDeliveries?.find(one => one.id === order.latestDelivery))
  const late = last?.pullRequest && isLate(last) && order.stage !== 'delivering' && <Late delivery={last} pullRequest={last.pullRequest} stage={order.stage} computer={attempts.find(one => one.id === last.attempt)?.target.machineName ?? 'The computer'} delivers={mayDeliver(attempts.find(one => one.id === last.attempt))} />
  if (!found || !onGitHub(found.attempt.repository)) return late || null
  const { attempt, delivery } = found
  const pull = delivery?.pullRequest
  const trouble = pull && pullTrouble(pull, landedHead(pull, delivery), mayDeliver(attempt))
  return (
    <>
      {late}
      {pull && trouble && !late && <Trouble delivery={delivery} pullRequest={pull} computer={attempt.target.machineName} trouble={trouble} />}
      {delivery?.unseen && order.stage !== 'delivering' && order.stage !== 'canceled' && delivery.pullRequest?.state === 'open' && <Unseen unseen={delivery.unseen} computer={attempt.target.machineName} repository={delivery.repository} delivers={mayDeliver(attempt)} />}
      {delivery && order.stage === 'delivery_failed' && !late && !trouble && <Failure order={order} delivery={delivery} attempt={attempt} {...(buildAgain && { buildAgain })} />}
      {holdsKey(attempt) && order.stage !== 'delivered' && order.stage !== 'closed' && (
        <Callout tone="error" size="sm" title="These changes contain what looks like a key">
          <p>Delivering them publishes the real one on GitHub. If it’s a real key, replace it with a new one before you deliver, or cancel this work order.</p>
        </Callout>
      )}
    </>
  )
}

function useLastChecked(delivery: WorkDelivery | null): WorkDelivery | null {
  const [checked, setChecked] = useState<{ attempt: string; at: string | null | undefined } | null>(null)
  const pull = delivery?.pullRequest
  const attempt = pull?.state === 'open' ? delivery?.attempt : undefined
  const seenAt = pull?.seenAt
  useEffect(() => {
    if (!attempt) return
    let shown = true
    factoryApi().pullRequestText(attempt).then(({ checkedAt }) => { if (shown) setChecked({ attempt, at: checkedAt }) }, () => {})
    return () => { shown = false }
  }, [attempt, seenAt])
  if (!delivery || !pull || !attempt) return delivery
  return { ...delivery, pullRequest: { ...pull, seenAt: laterOf(pull.seenAt, checked?.attempt === attempt ? checked.at : null) } }
}

export function DeliverySlot({ order, attempts }: SlotProps) {
  const found = useShownDelivery(order, attempts)
  const delivery = useLastChecked(found?.delivery ?? null)
  if (!found || !onGitHub(found.attempt.repository)) return null
  const { attempt } = found
  const pull = delivery?.pullRequest
  const above = pull && (isLate(delivery) || pullTrouble(pull, landedHead(pull, delivery)))
  return (
    <Section title="Pull request" action={pull && !above && mayDeliver(attempt) && pull.state !== 'merged' && <CheckAgain delivery={delivery} computer={attempt.target.machineName} />}>
      <Card key={attempt.id} order={order} attempt={attempt} delivery={delivery} />
      <Trace order={order} attempt={attempt} pullRequest={delivery?.pullRequest ?? null} />
    </Section>
  )
}

function PullActs({ delivery, pullRequest: { number, url }, computer, check = true }: { delivery: WorkDelivery; pullRequest: PullRequest; computer: string; check?: boolean }) {
  return (
    <div className="fac-callout-acts">
      <Button size="sm" icon="openOut" href={url} target="_blank" rel="noreferrer">Open pull request #{number}</Button>
      {check && <CheckAgain delivery={delivery} computer={computer} kind="secondary" />}
    </div>
  )
}

function Trouble({ delivery, pullRequest, computer, trouble }: { delivery: WorkDelivery; pullRequest: PullRequest; computer: string; trouble: PullTrouble }) {
  const { title, text, tone, check } = trouble
  return (
    <Callout tone={tone} size="sm" icon={tone === 'error' ? 'alert' : 'woPullClosed'} title={title}>
      {text.map(one => <p key={one}>{one}</p>)}
      <PullActs delivery={delivery} pullRequest={pullRequest} computer={computer} check={check} />
    </Callout>
  )
}

function Unseen({ unseen, computer, repository, delivers }: { unseen: NonNullable<WorkDelivery['unseen']>; computer: string; repository: string; delivers: boolean }) {
  const { title, text, command } = unseenWords(unseen, { computer, repository }, delivers)
  return (
    <Callout tone="pending" size="sm" icon="alert" title={title}>
      <p>{text}</p>
      {command && <div className="fac-callout-acts"><CopyCommand command={command} /></div>}
    </Callout>
  )
}

function Late({ delivery, pullRequest, stage, computer, delivers }: { delivery: WorkDelivery; pullRequest: PullRequest; stage: WorkOrder['stage']; computer: string; delivers: boolean }) {
  const time = useTime()
  const { title, text } = failureWords(delivery, { computer, os: '', repository: delivery.repository }, delivers)
  return (
    <Callout tone="pending" size="sm" icon="alert" title={title}>
      <p>{time(text)}{delivers && pullRequest.state === 'open' && !pullRequest.lost && stage === 'delivery_failed' && ' Deliver again if you want to use it.'}</p>
      <PullActs delivery={delivery} pullRequest={pullRequest} computer={computer} check={delivers} />
    </Callout>
  )
}

function Failure({ order, delivery, attempt, buildAgain }: { order: WorkOrder; delivery: WorkDelivery; attempt: WorkAttempt; buildAgain?: BuildAgain }) {
  const { machine, machineName } = attempt.target
  const os = useStore(s => s.computers?.find(one => one.id === machine)?.os) ?? ''
  const time = useTime()
  const reader = useReader(order)
  const { title, text, command, link, act } = failureWords(delivery, { computer: machineName, os, repository: delivery.repository }, mayDeliver(attempt), buildsYourself(order, delivery.pullRequest, { ...reader, open: reader.open && !!buildAgain }))
  const build = (act === 'build' || act === 'either') && buildAgain
  return (
    <Callout tone="error" size="sm" title={title}>
      <p>{time(text)}</p>
      {(command || link || build) && (
        <div className="fac-callout-acts">
          {command && <CopyCommand command={command} />}
          {link && <Button size="sm" icon="openOut" href={link.href} target="_blank" rel="noreferrer">{link.label}</Button>}
          {build && <ReasonButton size="sm" reason={build.reason} kind={act === 'build' ? 'primary' : 'secondary'} loading={build.busy} onClick={build.press}>{delivery.reason === 'target_rewritten' ? 'Resolve again' : 'Build again'}</ReasonButton>}
        </div>
      )}
      {build && build.note}
    </Callout>
  )
}

const OPENED: Record<Opened, string> = { no: 'Not opened yet', unknown: 'Not known', closed: 'Closed' }

const STATE: Record<PullRequest['state'], string> = { open: 'Open', merged: 'Merged', closed: 'Closed' }

function Card({ order, attempt, delivery }: { order: WorkOrder; attempt: WorkAttempt; delivery: WorkDelivery | null }) {
  const time = useTime()
  const computer: (Pick<Computer, 'name' | 'pullOptions'> & { repos?: MachineRepository[] | null }) | undefined = useStore(s => s.computers?.find(one => one.id === attempt.target.machine))
  const target = delivery?.pullRequest?.target ?? delivery?.options?.target ?? computer?.repos?.find(one => one.key === attempt.repository)?.defaultBranch
  const pullRequest = delivery?.pullRequest ?? null
  const tries = useStore(s => s.workDeliveries)?.filter(one => one.attempt === attempt.id) ?? []
  const branch = pullRequest?.branch ?? delivery?.branch ?? attempt.evidence?.branch
  const title = pullRequest?.title ?? `${order.key} ${attempt.title}`
  return (
    <div className="dlv-card">
      <div className="dlv-head">
        <div className="dlv-words">
          {pullRequest
            ? <a className="dlv-title press-link" href={pullRequest.url} target="_blank" rel="noreferrer">{title} <span className="dlv-number">#{pullRequest.number}</span></a>
            : <span className="dlv-title">{title}</span>}
          {branch && <span className="type-id dlv-branch"><span>{branch}</span>{target && <><Icon name="arrowRight" /><span className="sr-only">into</span><span>{target}</span></>}</span>}
        </div>
        {pullRequest ? <Seen pullRequest={pullRequest} /> : <span className="dlv-state">{OPENED[openedOf(tries)]}</span>}
      </div>
      {pullRequest?.targetChanged && <p className="dlv-more" role="status">The target branch may have changed. This pull request may include other commits. Check the commits on GitHub.</p>}
      {pullRequest?.unconfirmed?.length ? <p className="dlv-more" role="status">Legan couldn’t confirm review requests for {pullRequest.unconfirmed.join(', ')}. Check GitHub before asking again.</p> : null}
      {pullRequest?.target && pullRequest.state !== 'merged' && computer && !computer.pullOptions && <p className="dlv-more" role="status">Update Legan on {attempt.target.machineName} to check this pull request. Checks will wait until then.</p>}
      {pullRequest?.unasked?.length ? <p className="dlv-more" role="status">Legan couldn’t ask {pullRequest.unasked.join(', ')} for review. You can ask on GitHub.</p> : null}
      {pullRequest?.otherBranch && pullRequest.state === 'merged' && <p className="dlv-more">Work orders that need this change still wait for it on the default branch.</p>}
      {pullRequest && <PullFacts pullRequest={pullRequest} />}
      {pullRequest && delivery && !pullRequest.lost && pullRequest.head !== landedHead(pullRequest, delivery) && <p className="dlv-more">It has commits that were added after you accepted the work.</p>}
      {pullRequest?.state === 'open' && <p className="dlv-more">Last checked {seenText(pullRequest.seenAt, time)} by {attempt.target.machineName}</p>}
      {delivery?.startedBy && <StepLine does="Delivery started by" step={delivery.startedBy} />}
      <WhatItSays attempt={attempt.id} />
    </div>
  )
}

function PullFacts({ pullRequest }: { pullRequest: PullRequest }) {
  const facts = pullFacts(pullRequest)
  if (!facts.length) return null
  return (
    <ul className="dlv-facts">
      {facts.map(fact => (
        <li key={fact.text} className="dlv-fact" {...(fact.look ? { 'data-tone': fact.look } : {})}>
          <span>{fact.text}</span>
          {fact.names && fact.names.length > 0 && (
            <span className="dlv-names">
              {fact.names.map((one, i) => one.url?.startsWith('https://')
                ? <a key={i} href={one.url} target="_blank" rel="noreferrer">{one.name}</a>
                : <span key={i}>{one.name}</span>)}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

function Seen({ pullRequest: { state, seenAt } }: { pullRequest: PullRequest }) {
  const time = useTime()
  const seen = `Seen ${seenText(seenAt, time)}`
  return <Tooltip label={seen}><span className="dlv-state" data-state={state} tabIndex={0}>{STATE[state]}<span className="sr-only">, {seen}</span></span></Tooltip>
}

const seenText = (at: string | undefined, time: (text: string) => string): string => recentText(at) ?? time(whenText(at, { mid: true }))

function CheckAgain({ delivery, computer, kind = 'ghost' }: { delivery: WorkDelivery; computer: string; kind?: 'ghost' | 'secondary' }) {
  const time = useTime()
  const [asked, setAsked] = useState('')
  const run = useStore(s => s.agentRuns?.find(one => one.id === asked))
  const { busy, ask } = useAsk('refresh', useStore(s => checkState(delivery, s.agentRuns)))
  const live = run?.state === 'queued' || run?.state === 'running' || run?.state === 'stopping'
  const waiting = waitingWords(run ?? null, computer, `This is from ${seenText(delivery.pullRequest?.seenAt, time)}.`)
  const trouble = waiting ?? (run && ENDED_BADLY.has(run.state) ? run.error ?? 'Legan couldn’t check GitHub. Try again.' : null)
  const check = async () => {
    setAsked('')
    const id = await ask(input => factoryApi().refreshDelivery(delivery.id, input))
    if (id) setAsked(id)
  }
  return (
    <span className="dlv-check">
      <span className="dlv-trouble" role="status">{trouble}</span>
      <Button kind={kind} size="sm" loading={busy || live} onClick={() => void check()}>Check GitHub</Button>
    </span>
  )
}

type Text = { state: 'closed' | 'loading' } | { state: 'ready'; body: string } | { state: 'failed'; error: string }

function WhatItSays({ attempt }: { attempt: string }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState<Text>({ state: 'closed' })
  const slow = useDelayedPending(text.state === 'loading', { delay: 200, minDuration: 0 })
  const load = async () => {
    setText({ state: 'loading' })
    try {
      const { body } = await factoryApi().pullRequestText(attempt)
      setText({ state: 'ready', body })
    } catch (error) {
      setText({ state: 'failed', error: loadProblem(error) })
    }
  }
  const toggle = () => {
    if (!open && text.state !== 'ready' && text.state !== 'loading') void load()
    setOpen(!open)
  }
  return (
    <div className="dlv-says">
      <Button kind="ghost" size="sm" icon={open ? 'chevronDown' : 'chevronRight'} aria-expanded={open} aria-controls={id} onClick={toggle}>What it says</Button>
      <div id={id}>
        <Collapse open={open}>
          {text.state === 'ready' && <pre className="dlv-text" tabIndex={0} role="region" aria-label="Pull request text">{text.body}</pre>}
          {text.state === 'loading' && slow && <p className="dlv-more" role="status">Loading the text</p>}
          {text.state === 'failed' && <div className="dlv-failed" role="alert"><p>{text.error}</p><Button size="sm" onClick={() => void load()}>Try again</Button></div>}
        </Collapse>
      </div>
    </div>
  )
}

function Trace({ order, attempt, pullRequest }: { order: WorkOrder; attempt: WorkAttempt; pullRequest: PullRequest | null }) {
  const steps: { id: string; link: ReactNode }[] = [
    ...attempt.pins.requirements.map(pin => ({ id: pin.id, link: <Source kind="requirement" pin={pin} /> })),
    { id: 'blueprint', link: <Source kind="blueprint" pin={attempt.pins.blueprint} /> },
    { id: 'order', link: <a href={hrefTo(recordPath('workOrder', order.key))}>{order.key}</a> },
    { id: 'attempt', link: <a href={hrefTo(`${recordPath('workOrder', order.key)}?attempt=${attempt.n}`)}>Attempt {attempt.n}</a> },
    ...(pullRequest ? [{ id: 'pull', link: <a href={pullRequest.url} target="_blank" rel="noreferrer">#{pullRequest.number}</a> }] : []),
  ]
  return (
    <ol className="dlv-trace" aria-label="Built from">
      {steps.map(({ id, link }, i) => <Fragment key={id}><li>{i > 0 && <Icon name="chevronRight" />}{link}</li></Fragment>)}
    </ol>
  )
}

function Source({ kind, pin }: { kind: Extract<RecordKind, 'requirement' | 'blueprint'>; pin: SpecPin }) {
  const revision = useStore(s => s.factoryRevisions?.find(one => one.of === pin.id && one.n === pin.revision))
  const record = useStore(s => (kind === 'blueprint' ? s.blueprints : s.requirements)?.find(one => one.id === pin.id))
  const key = revision?.key ?? record?.key ?? pin.id
  return <a href={hrefTo(revisionPath(kind, key, pin.revision))} title={revision?.title ?? record?.title}>{key} revision {pin.revision}</a>
}
