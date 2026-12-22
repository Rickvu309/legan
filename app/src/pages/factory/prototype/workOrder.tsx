import { useState } from 'react'
import type { WorkAttemptContent } from '../../../../../shared/index.ts'
import { ActivityItem, ActivityTimeline, Badge, Button, Callout, CodeBlock, Icon, confirmDialog, toast } from '../../../design-system/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { NotFound, RecordPage } from './kit.tsx'
import { AttemptMark, AttemptView, OrderPins, OrderProperties, OrderText, gist, isLive, nextStep, reviewOf, stateOf, useOrder, type Order } from './order.tsx'
import { day, time, useWorld } from './state.tsx'
import { BuildWith, useTarget } from './targetRows.tsx'

function Attempt({ a, order, blocked }: { a: WorkAttemptContent; order: Order; blocked: boolean }) {
  return (
    <section className="po-now" aria-label={`Attempt ${a.n}`}>
      <header className="po-now-head"><AttemptMark a={a} /><h2>Attempt {a.n}</h2><span>{stateOf(order.world, a).words}</span></header>
      <AttemptView a={a} order={order} blocked={blocked} />
    </section>
  )
}

function Earlier({ a, order }: { a: WorkAttemptContent; order: Order }) {
  const [open, setOpen] = useState(false)
  const words = stateOf(order.world, a).words
  if (open) return (
    <ActivityItem icon={<AttemptMark a={a} />} actorName={`Attempt ${a.n}`} action={words} actions={<Button size="sm" kind="ghost" aria-expanded aria-label={`Hide attempt ${a.n}`} onClick={() => setOpen(false)}>Hide</Button>}>
      <AttemptView a={a} order={order} />
    </ActivityItem>
  )
  return (
    <ActivityItem icon={<AttemptMark a={a} />} actorName={`Attempt ${a.n}`} className="po-folded"
      action={<>{words}. {gist(a)} <time>{time(a.startedAt)}</time><Button size="sm" kind="ghost" aria-expanded={false} aria-label={`Show attempt ${a.n}`} onClick={() => setOpen(true)}>Show</Button></>} />
  )
}

function PullRequestCard({ order }: { order: Order }) {
  const { o, latest, world, pull } = order
  const [open, setOpen] = useState(false)
  const last = world.deliveries.findLast(d => d.order === o.id)
  const review = latest && reviewOf(world, latest)
  if (!latest?.evidence || review?.decision !== 'accepted') return null
  const title = `${o.key} ${latest.title}`
  const words = { passed: 'Passed', failed: 'Failed', timed_out: 'Timed out', not_run: 'Not run' }
  const text = [latest.summary, '', ...latest.criteria.map(c => `${review.criteria.find(v => v.id === c.id)?.verdict === 'met' ? 'Met' : 'Not met'}: ${c.text}`), '', ...latest.evidence.checks.map(c => `${c.name}: ${words[c.status]}`), '',
    `Built from BP-1 revision ${latest.pins.blueprint.revision} and REQ-1 revision ${latest.pins.requirements[0]!.revision}, attempt ${latest.n}, commit ${latest.evidence.head?.slice(0, 7)}.`].join('\n')
  return <>
    {o.stage === 'delivery_failed' && last?.error && (
      <Callout tone="error" size="sm" title={`GitHub’s command line is signed out on ${latest.target.machineName}`}>
        <p>The branch is safe on that computer. Sign in there, then deliver again.</p>
        <CodeBlock code="gh auth login" showCopy />
      </Callout>
    )}
    <section className="po-now" aria-label="Pull request">
      <div className="po-pull-row">
        <Icon name="railReviews" />
        {pull ? <a className="po-pull-title" href={pull.url} target="_blank" rel="noreferrer">{title} #{pull.number}</a> : <span className="po-pull-title">{title}</span>}
        <Badge>{pull ? { open: 'Open', merged: 'Merged', closed: 'Closed' }[pull.state] : 'Not opened yet'}</Badge>
      </div>
      <p className="po-pull-branch type-id">{latest.evidence.branch} → main</p>
      <Button size="sm" kind="ghost" aria-expanded={open} onClick={() => setOpen(v => !v)}>{open ? 'Hide what it says' : 'What it says'}</Button>
      {pull && <Button size="sm" kind="ghost" onClick={() => toast('Pull request #128 is still open')}>Check GitHub</Button>}
      {open && <p className="po-pull-body">{text}</p>}
      <p className="po-trace">
        <a href={hrefTo('/requirement/REQ-1')}>REQ-1 revision {latest.pins.requirements[0]!.revision}</a><span aria-hidden="true">›</span>
        <a href={hrefTo('/blueprint/BP-1')}>BP-1 revision {latest.pins.blueprint.revision}</a><span aria-hidden="true">›</span>
        <span>{o.key}</span><span aria-hidden="true">›</span><a href={hrefTo(`/work-order/${o.key}/review`)}>Attempt {latest.n}</a>
        {pull && <><span aria-hidden="true">›</span><a href={pull.url} target="_blank" rel="noreferrer">#{pull.number}</a></>}
      </p>
    </section>
  </>
}

export function WorkOrderPage({ id }: { id: string }) {
  const { world } = useWorld()
  return world.orders.some(o => o.key === id) ? <OrderPage key={id} id={id} /> : <NotFound tab="work-orders" id={id} />
}

function OrderPage({ id }: { id: string }) {
  const order = useOrder(id)
  const { o, attempts, latest, world, pull } = order
  const target = useTarget(o)
  const cancel = () => confirmDialog({
    title: `Cancel ${o.key}?`, danger: true, confirm: 'Cancel work order', cancel: 'Keep it', body: 'It stays in the list with its attempts and reviews. A build that is running stops.',
    onConfirm: () => { order.stop(); order.edit({ stage: 'canceled' }); toast(`${o.key} canceled`) },
  })
  const over = o.stage === 'delivered' || o.stage === 'canceled'
  return (
    <RecordPage tab="work-orders" record={o} siblings={world.orders.map(x => x.key)} onTitle={over ? undefined : title => order.edit({ title })}
      menu={over ? [] : [{ separator: true }, { id: 'cancel', label: 'Cancel work order', icon: 'xCircle', danger: true, onSelect: cancel }]}
      side={{
        ...nextStep(order, target),
        properties: <><BuildWith target={target} locked={isLive(latest) || over || o.stage === 'delivering'} /><OrderProperties order={order} /><OrderPins order={order} /></>,
      }}>
      <PullRequestCard order={order} />
      {latest && <Attempt key={latest.id} a={latest} order={order} blocked={!!target.state.blocked} />}
      <OrderText order={order} />
      <div className="iss-rule" />
      <ActivityTimeline className="iss-activity">
        <ActivityItem actor="mv" actorName="Tuấn Đỗ" action="created the work order" time={day(o.createdAt)} />
        {attempts.slice(0, -1).map(a => <Earlier key={a.id} a={a} order={order} />)}
        {pull && <ActivityItem icon="railReviews" actorName="Legan" action={<>opened pull request #{pull.number} from attempt {latest!.n}</>} time={time(pull.seenAt)} />}
      </ActivityTimeline>
    </RecordPage>
  )
}
