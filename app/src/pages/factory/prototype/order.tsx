import { useEffect, useState, type ReactNode } from 'react'
import type { Block, RunState, SessionActivity, WorkAttemptContent, WorkCheck, WorkOrder, WorkReview, WorkTarget } from '../../../../../shared/index.ts'
import {
  Avatar, Button, Callout, CodeBlock, Collapse, Composer, Icon, PropertyRow, PropertySection, StatusIcon, Textarea, WorkSessionMark, WorkSpinner, toast,
} from '../../../design-system/index.ts'
import { hrefTo, navigate } from '../../../lib/router.ts'
import { actions } from '../../../shell/actions.ts'
import { Body, Criteria, STAGES, StageMark, type Side } from './kit.tsx'
import { day, edited, time, useWorld } from './state.tsx'
import { SUMMARY, attempt as newAttempt, delivery, runSteps, sessionOf, REPO_NAME, type World } from './world.ts'
import { Why, type Target } from './targetRows.tsx'
import './order.css'

const AGENT = { claude: 'Claude Code', codex: 'Codex' }

type AttemptState = { words: string; mark: ReactNode }

const FINISHED: Record<string, AttemptState> = {
  none: { words: 'Ready for review', mark: <StatusIcon status="in-review" /> },
  changes_requested: { words: 'Changes requested', mark: <StatusIcon status="in-progress" /> },
  accepted: { words: 'Accepted', mark: <Icon name="check" className="pf-accepted" /> },
}

const RUNNING: Record<Exclude<RunState, 'done'>, AttemptState> = {
  queued: { words: 'Waiting for a computer', mark: <WorkSessionMark status="waiting" /> },
  running: { words: 'Building', mark: <WorkSpinner /> },
  stopping: { words: 'Stopping', mark: <WorkSpinner /> },
  waiting_input: { words: 'Needs your input', mark: <WorkSessionMark status="needs-review" /> },
  failed: { words: 'Build failed', mark: <WorkSessionMark status="failed" /> },
  lost: { words: 'Lost contact', mark: <WorkSessionMark status="failed" /> },
  stopped: { words: 'Stopped', mark: <StatusIcon status="canceled" /> },
}

const STORY_AGE = 612_000
const SAME_VISIT = 3_600_000

const endOf = (a: WorkAttemptContent) => new Date(Date.now() - Date.parse(a.startedAt) > SAME_VISIT ? Date.parse(a.startedAt) + STORY_AGE : Date.now()).toISOString()

export const reviewOf = (world: World, a: WorkAttemptContent) => world.reviews.find(r => r.id === a.review)
export const stateOf = (world: World, a: WorkAttemptContent) => a.state === 'done' ? FINISHED[reviewOf(world, a)?.decision ?? 'none']! : RUNNING[a.state]
export const AttemptMark = ({ a }: { a: WorkAttemptContent }) => <span className="pf-mark">{stateOf(useWorld().world, a).mark}</span>

export const isLive = (a: WorkAttemptContent | undefined) => !!a && ['queued', 'running', 'stopping', 'waiting_input'].includes(a.state)
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

const FIX: Record<string, { way: (a: WorkAttemptContent) => string; command?: (a: WorkAttemptContent) => string }> = {
  account_expired: { way: a => `Sign in again on ${a.target.accountMachineName}, then build again.`, command: a => `legan account login ${a.target.agent}` },
  machine_offline: { way: a => `Check that ${a.target.machineName} is on, then build again.` },
  no_changes: { way: a => `It ran on ${a.target.machineName}. Say in the work order what should change, then build again.` },
}

const sentences = (text: string) => {
  const at = text.indexOf('. ')
  return at < 0 ? [text.replace(/\.$/, ''), ''] : [text.slice(0, at), text.slice(at + 2)]
}

const hasText = (body: Block[]) => body.some(b => 'text' in b && b.text?.trim())
const missing = (o: WorkOrder) => !o.title.trim() ? 'Give it a title first.' : !hasText(o.body) ? 'Write what to build first.' : !o.criteria.length ? 'Add an acceptance criterion first.' : !o.repository ? 'Choose a repository first.' : null

const stepsFor = (n: number, run: string, reviewed: boolean): SessionActivity[] => runSteps(reviewed ? 2 : 1).map((s, i) => ({ ...s, id: `${run}-s${i}-${n}`, runId: run }))

export function useOrder(id: string) {
  const { world, change, edit } = useWorld()
  const o = world.orders.find(x => x.key === id)!
  const attempts = world.attempts.filter(a => a.order === o.id)
  const latest = attempts.at(-1)
  const done = world.deliveries.findLast(d => d.order === o.id && d.state === 'delivered')
  const patch = (from: RunState[], fields: Partial<WorkAttemptContent>, stage: WorkOrder['stage'], say?: (a: WorkAttemptContent) => SessionActivity[]) => (n: number) => change(w => {
    const a = w.attempts.find(x => x.order === o.id && x.n === n)
    if (!a || !from.includes(a.state)) return w
    return {
      ...w, attempts: w.attempts.map(x => x === a ? { ...a, ...fields } : x), orders: w.orders.map(x => x.id === o.id ? { ...x, stage } : x),
      sessions: say ? { ...w.sessions, [a.run]: [...(w.sessions[a.run] ?? []), ...say(a)] } : w.sessions,
    }
  })
  const finish = (n: number, wait: number) => {
    const reviewed = world.reviews.some(r => r.order === o.id)
    const summary = SUMMARY[reviewed ? 2 : 1]!
    const known = world.attempts.find(a => a.order === o.id && a.n === n)
    const ended = known ? endOf(known) : new Date(Date.now() + wait).toISOString()
    setTimeout(() => patch(['running'], { state: 'done', endedAt: ended, summary, evidence: newAttempt(reviewed ? 2 : 1, 'done').evidence }, 'review',
      a => [{ id: `${a.run}-end`, runId: world.sessions[a.run]?.at(-1)?.type === 'elicitation' ? a.run + ':2' : a.run, at: new Date().toISOString(), type: 'response', body: summary }])(n), wait)
  }
  const build = (target: WorkTarget) => {
    const n = attempts.length + 1
    const run = `${o.id}-run-${n}`
    const last = latest && reviewOf(world, latest)
    const reviewed = last?.decision === 'changes_requested'
    const a = newAttempt(n, 'queued', {
      id: `${o.id}-att-${n}`, order: o.id, run, target, pins: o.pins!, title: o.title, body: o.body, outOfScope: o.outOfScope, criteria: o.criteria, startedAt: new Date().toISOString(),
      feedback: reviewed ? [{ attempt: latest!.n, note: last.note, unmet: last.criteria.filter(c => c.verdict === 'unmet').map(c => c.id) }] : [],
    })
    change(w => ({ ...w, attempts: [...w.attempts, a], sessions: { ...w.sessions, [run]: [] }, orders: w.orders.map(x => x.id === o.id ? { ...x, stage: 'queued', attempts: n, latestAttempt: a.id } : x) }))
    setTimeout(() => patch(['queued'], { state: 'running' }, 'running')(n), 1200)
    stepsFor(n, run, reviewed).forEach((s, i) => setTimeout(() => patch(['running'], {}, 'running', () => [s])(n), 1800 + i * 900))
    finish(n, 7600)
  }
  const stop = () => { if (latest) patch(['queued', 'running', 'waiting_input'], { state: 'stopped', endedAt: endOf(latest) }, 'failed')(latest.n) }
  const answer = (text: string) => {
    if (!latest) return
    patch(['waiting_input'], { state: 'running' }, 'running', a => [{ id: `${a.run}-answer`, runId: a.run + ':2', at: new Date().toISOString(), type: 'prompt', body: text } as SessionActivity, { ...runSteps(1)[3]!, id: `${a.run}-after`, runId: a.run + ':2', action: { tool: 'Edit', label: 'Editing server/jobs/invoiceReminders.ts', detail: '', state: 'active' } }])(latest.n)
    finish(latest.n, 6000)
  }
  const deliver = () => {
    change(w => ({ ...w, orders: w.orders.map(x => x.id === o.id ? { ...x, stage: 'delivering' } : x) }))
    setTimeout(() => change(w => ({ ...w, deliveries: [delivery('delivered')], orders: w.orders.map(x => x.id === o.id ? { ...x, stage: 'delivered' } : x) })), 2500)
  }
  return { world, o, attempts, latest, pull: done?.pullRequest ?? null, edit: (fields: Partial<WorkOrder>) => edit('orders', o.id, fields), change, build, stop, answer, deliver }
}

export type Order = ReturnType<typeof useOrder>

export function nextStep(order: Order, target: Target): Pick<Side, 'primary' | 'note'> {
  const { o, latest, pull, build } = order
  const n = latest?.n ?? 0
  const lacks = missing(o)
  const stop = <Button onClick={() => { order.stop(); toast(`Attempt ${n} stopped`) }}>Stop</Button>
  const again = (label: string, line: string) => ({
    primary: <Button kind="primary" disabled={!!target.state.blocked} onClick={() => build(target.work()!)}>{label}</Button>,
    note: <>{!target.state.blocked && <p>{line}</p>}<Why target={target} /></>,
  })
  switch (o.stage) {
    case 'draft': return {
      primary: <Button kind="primary" disabled={!!lacks} onClick={() => order.edit({ ready: true, stage: 'ready' })}>Mark ready</Button>,
      note: lacks ?? 'Says the text is finished. Nothing is built until you press Build.',
    }
    case 'ready': return again('Build', `Starts attempt 1 on ${target.state.computer?.computer.name}.`)
    case 'queued': return { primary: stop, note: `Waiting for ${latest?.target.machineName}. The build starts when it’s free.` }
    case 'running': return { primary: stop, note: `Building on ${latest?.target.machineName}. You can leave this page.` }
    case 'needs_input': return { primary: <Button kind="primary" onClick={focusAnswer}>Answer</Button>, note: 'The build is waiting for you.' }
    case 'failed': return again('Build again', `Starts attempt ${n + 1}. Attempt ${n} stays here.`)
    case 'review': return { primary: <Button kind="primary" onClick={() => navigate(`/work-order/${o.key}/review`)}>Review attempt {n}</Button>, note: 'The build finished. Nobody has checked it yet.' }
    case 'changes_requested': return again(`Build attempt ${n + 1}`, 'The agent gets your note and the criterion you marked not met.')
    case 'accepted': return { primary: <Button kind="primary" onClick={order.deliver}>Deliver</Button>, note: `Opens a pull request in ${REPO_NAME} from attempt ${n}. Legan doesn’t merge it.` }
    case 'delivering': return { primary: <Button kind="primary" loading>Delivering</Button>, note: `Pushing the branch from ${latest?.target.machineName} and opening the pull request.` }
    case 'delivery_failed': return { primary: <Button kind="primary" onClick={order.deliver}>Deliver again</Button> }
    case 'delivered': return { primary: pull && <Button href={pull.url} target="_blank">Open pull request</Button>, note: pull && `Delivered ${day(pull.seenAt)}, ${time(pull.seenAt)}` }
    case 'canceled': return { note: 'You canceled this work order.' }
  }
}

export function OrderProperties({ order, onStage }: { order: Order; onStage?: (() => void) | undefined }) {
  const { o, pull } = order
  return (
    <PropertySection title="Properties">
      <PropertyRow icon={<StageMark stage={o.stage} />} label="Stage" {...(onStage && { onClick: onStage })}>{STAGES[o.stage].words}</PropertyRow>
      {pull && <PropertyRow icon="railReviews" label="Pull request" href={pull.url}>Pull request #{pull.number}</PropertyRow>}
      <PropertyRow icon="folder" label="Repository" placeholder="No repository">{o.repository?.replace(/^github\.com\//, '')}</PropertyRow>
    </PropertySection>
  )
}

export function OrderPins({ order }: { order: Order }) {
  const { o, world } = order
  const blueprint = world.blueprints.find(b => b.id === o.pins?.blueprint.id)
  if (!o.pins || !blueprint) return null
  const row = (record: { key: string; revisionMark: string | null }, revision: number, path: string) => (
    <PropertyRow key={record.key} icon="docRow" label="Builds from" onClick={() => navigate(path + record.key)} {...(edited(record) && { trailing: 'Edited since' })}>{record.key}, revision {revision}</PropertyRow>
  )
  return (
    <PropertySection title="Builds from">
      {row(blueprint, o.pins.blueprint.revision, '/blueprint/')}
      {o.pins.requirements.map(p => { const r = world.requirements.find(x => x.id === p.id); return r && row(r, p.revision, '/requirement/') })}
    </PropertySection>
  )
}

export function OrderText({ order }: { order: Order }) {
  const { o, edit } = order
  const locked = o.stage === 'delivered' || o.stage === 'canceled'
  return <>
    <Body id={o.id} value={o.body} placeholder="What should the agent build?" {...(!locked && { onChange: body => edit({ body }) })} />
    <section className="pf-section" aria-label="Out of scope">
      <h2 className="pf-head">Out of scope</h2>
      <Textarea bare autoSize rows={1} className="po-scope type-reading" aria-label="Out of scope" placeholder="What should the agent leave alone?" value={o.outOfScope} readOnly={locked} onChange={e => edit({ outOfScope: e.target.value })} />
    </section>
    <Criteria value={o.criteria} {...(!locked && { onChange: criteria => edit({ criteria }) })} />
  </>
}

const clock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  return `${h ? h + ':' : ''}${h ? String(Math.floor(s / 60) % 60).padStart(2, '0') : Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function Elapsed({ from }: { from: string }) {
  const [opened] = useState(() => Date.now())
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  const start = Date.parse(from)
  const ms = opened - start > SAME_VISIT ? now - opened + STORY_AGE : now - start
  return <span className="po-clock" role="timer" aria-label="Elapsed time">{clock(ms / 1000)}</span>
}

const span = (ms: number) => ms < 60_000 ? plural(Math.max(1, Math.round(ms / 1000)), 'second') : plural(Math.round(ms / 60_000), 'minute')

function AttemptBar({ a, onStop }: { a: WorkAttemptContent; onStop: () => void }) {
  const where = `${a.target.machineName}, ${AGENT[a.target.agent]} on ${a.target.accountMachineName}`
  return (
    <div className="po-bar">
      {isLive(a) && a.state !== 'queued' && <Elapsed key={a.id} from={a.startedAt} />}
      <span className="po-where">{isLive(a) ? where : `${time(a.startedAt)}${a.endedAt ? `, ${span(Date.parse(a.endedAt) - Date.parse(a.startedAt))}` : ''}, ${where}`}</span>
      {a.state === 'waiting_input' && <Button size="sm" onClick={onStop}>Stop</Button>}
    </div>
  )
}

const CHECK: Record<WorkCheck['status'], { words: string; icon: string }> = {
  passed: { words: 'Passed', icon: 'check' }, failed: { words: 'Failed', icon: 'close' }, timed_out: { words: 'Timed out', icon: 'clock' }, not_run: { words: 'Not run', icon: 'statusBacklog' },
}

function CheckRow({ check }: { check: WorkCheck }) {
  const [open, setOpen] = useState(false)
  const { words, icon } = CHECK[check.status]
  return (
    <li className="po-check" data-status={check.status}>
      <div className="po-check-row">
        <span className="pf-mark"><Icon name={icon} /></span>
        <span className="po-check-name">{check.name}</span>
        <span className="po-check-words">{words}{check.durationMs != null && check.status !== 'not_run' && `, ${span(check.durationMs)}`}</span>
        {check.log && <Button size="sm" kind="ghost" aria-expanded={open} onClick={() => setOpen(v => !v)}>{open ? 'Hide log' : 'Show log'}</Button>}
      </div>
      {check.log && <Collapse open={open}><div className="po-log"><CodeBlock code={check.log} language={check.command} /></div></Collapse>}
    </li>
  )
}

function Evidence({ a, order }: { a: WorkAttemptContent; order: Order }) {
  if (!a.evidence) return null
  const { files, checks } = a.evidence
  const sum = (key: 'added' | 'removed') => files.reduce((n, f) => n + (f[key] ?? 0), 0)
  return (
    <div className="po-evidence">
      <a className="pf-ref po-files" href={hrefTo(`/work-order/${order.o.key}/review?attempt=${a.n}`)}>
        <span className="pf-mark"><Icon name="file" /></span><span className="pf-ref-title">{plural(files.length, 'file')} changed</span><span className="po-diff"><span>+{sum('added')}</span> <span>−{sum('removed')}</span></span>
      </a>
      <ul className="po-checks" aria-label="Checks">{checks.map(c => <CheckRow key={c.name} check={c} />)}</ul>
    </div>
  )
}

function Review({ review, a }: { review: WorkReview; a: WorkAttemptContent }) {
  const met = review.criteria.filter(c => c.verdict === 'met').length
  const open = review.criteria.filter(c => c.verdict !== 'met')
  return (
    <section className="po-review" aria-label={`Review of attempt ${a.n}`}>
      <p className="po-review-head"><Avatar id={review.by} size={16} /><span><b>{review.decision === 'accepted' ? 'You accepted this attempt' : 'You asked for changes'}</b> <time>{time(review.at)}</time></span></p>
      {review.note && <p className="po-review-note">{review.note}</p>}
      <p className="po-review-met">{met} of {review.criteria.length} criteria met</p>
      {open.length > 0 && (
        <ul className="po-unmet">{open.map(c => {
          const at = a.criteria.findIndex(x => x.id === c.id)
          return <li key={c.id}><span className="po-unmet-n">{at + 1}</span><span><span>{a.criteria[at]?.text}</span><small>{c.verdict === 'unmet' ? 'Not met' : 'Not clear'}{c.note && `. ${c.note}`}</small></span></li>
        })}</ul>
      )}
    </section>
  )
}

function viewOf(a: WorkAttemptContent, activities: SessionActivity[]) {
  const settled = !['queued', 'running', 'stopping', 'done'].includes(a.state)
  const base = sessionOf(settled ? { ...a, state: 'done', error: null, endedAt: a.endedAt ?? activities.at(-1)?.at ?? a.startedAt } : a, activities)
  if (!activities.some(x => x.runId === a.run + ':2')) return base
  const answered = activities.findLast(x => x.runId === a.run)?.at ?? a.startedAt
  return { ...base, runs: [{ ...base.runs[0]!, state: 'done' as const, endedAt: answered }, { ...base.runs[0]!, id: a.run + ':2', startedAt: activities.find(x => x.runId === a.run + ':2')!.at }] }
}

const ANSWER = 'po-answer'

export const focusAnswer = () => setTimeout(() => {
  const box = document.getElementById(ANSWER)
  box?.scrollIntoView({ block: 'center' })
  box?.querySelector('textarea')?.focus({ preventScroll: true })
}, 60)

function Answer({ onSend }: { onSend: (text: string) => void }) {
  const [text, setText] = useState('')
  return (
    <div id={ANSWER} className="po-answer">
      <Composer variant="comment" label="Your answer" placeholder="Write your answer…" value={text} onChange={setText} onSubmit={value => { if (value.trim()) onSend(value.trim()) }} submitLabel="Send answer" />
    </div>
  )
}

export function AttemptView({ a, order, blocked = false }: { a: WorkAttemptContent; order: Order; blocked?: boolean }) {
  const { world } = order
  const SessionBody = actions.SessionBody!
  const activities = world.sessions[a.run] ?? []
  const review = reviewOf(world, a)
  const failed = a.state === 'failed' || a.state === 'lost'
  const [title, rest] = sentences(a.error ?? '')
  const fix = FIX[a.reason ?? '']
  const asked = a.feedback.at(-1)
  return (
    <div className="po-attempt ses-threaded">
      <AttemptBar a={a} onStop={() => { order.stop(); toast(`Attempt ${a.n} stopped`) }} />
      {asked && <div className="po-asked"><span>You asked after attempt {asked.attempt}</span><p>{asked.note}</p></div>}
      {failed && (
        <Callout tone="error" size="sm" title={title || 'The build failed'}>
          <p>{[rest, blocked ? '' : fix?.way(a) ?? 'Read what it did, then build again.'].filter(Boolean).join(' ')}</p>
          {fix?.command && !blocked && <CodeBlock code={fix.command(a)} showCopy />}
        </Callout>
      )}
      {(activities.length > 0 || isLive(a)) && <SessionBody session={viewOf(a, activities)} />}
      {a.state === 'queued' && <p className="po-quiet">Nothing has started yet. What the agent does shows here as it works.</p>}
      {a.state === 'stopped' && <p className="po-quiet">You stopped this build. The steps so far are kept here.</p>}
      {a.state === 'waiting_input' && <Answer onSend={order.answer} />}
      <Evidence a={a} order={order} />
      {review && <Review review={review} a={a} />}
    </div>
  )
}

export const gist = (a: WorkAttemptContent) => {
  if (!a.evidence) return a.error ? sentences(a.error)[0]! : ''
  const bad = a.evidence.checks.filter(c => c.status === 'failed' || c.status === 'timed_out')
  return `${plural(a.evidence.files.length, 'file')} changed${bad.length ? `, ${bad.map(c => `${c.name} ${CHECK[c.status].words.toLowerCase()}`).join(', ')}` : ''}`
}
