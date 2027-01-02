import type { ReactNode } from 'react'
import { Button, Icon, Tooltip } from '../../../design-system/index.ts'
import type { WeekRead } from '../hubUsage.tsx'
import { HUB_SETUP, computerPath } from '../moved.ts'
import { useWorkPlace } from '../workPlace.ts'
import { JobRow, Part } from './HubParts.tsx'
import { homeWeek, type HomeJobs } from './homeFacts.ts'
import { compact, shortName } from './tableFacts.ts'

const ROWS = 4
const nothing = () => {}

export type GuideState = {
  computers: number
  online: number
  windowsOnly: boolean
  ready: boolean
  computerNote: string
  aiNote: string
  target: { id: string; name: string } | null
  onAddComputer?: () => void
}

export function HomeJobsPart({ jobs: { now, waiting, latest }, onAll }: { jobs: HomeJobs; onAll: () => void }) {
  const work = useWorkPlace()
  const open = [...now.map(job => ({ job, kind: 'now' as const })), ...waiting.map(job => ({ job, kind: 'waits' as const }))]
  const shown = open.length > ROWS ? open.slice(0, ROWS - 1) : open
  const more = open.length - shown.length
  const past = latest.slice(0, ROWS - shown.length)
  const none = !open.length && !latest.length
  return (
    <Part id="home-jobs" title={now.length ? 'Running now' : waiting.length ? 'Waiting' : 'Latest jobs'} end={!none && <Button size="sm" kind="ghost" onClick={onAll}>All jobs</Button>}>
      {none && <><p className="hubt-quiet">Nothing has run yet. Ask Legan for something, and it shows here.</p><p className="hubt-quiet"><Button size="sm" to={work.to}>Open {work.name}</Button></p></>}
      <ul className="hubt-jobs">
        {shown.map(({ job, kind }) => <JobRow key={job.id} job={job} kind={kind} onLit={nothing} />)}
        {!more && past.map(job => <JobRow key={job.id} job={job} kind="last" onLit={nothing} />)}
      </ul>
      {more > 0 && <p className="hubt-quiet">And {more} more.</p>}
    </Part>
  )
}

export function HomeWeekPart({ read: { answer, busy, again }, now, onAll }: { read: WeekRead; now: Date; onAll: () => void }) {
  const { bars, today, most, tokens, notCounted } = homeWeek(answer?.week ?? null, now)
  if (!answer?.week) return (
    <Part id="home-week" title="This week">
      {answer?.error && !busy ? <p className="hubt-quiet" role="alert">{answer.error} <Button size="sm" onClick={again}>Try again</Button></p> : <p className="hubt-quiet" role="status">Counting…</p>}
    </Part>
  )
  const used = bars.filter(bar => bar.tokens > 0)
  if (!used.length && !notCounted) return <Part id="home-week" title="This week"><p className="hubt-quiet">Nothing counted yet. When a job ends, its tokens show here, day by day.</p></Part>
  return (
    <Part id="home-week" title="This week" end={<Button size="sm" kind="ghost" onClick={onAll}>Details</Button>}>
      <p className="hubt-big">{compact(tokens)}<span>{tokens === 1 ? 'token' : 'tokens'}</span></p>
      <div className="hubt-hours" data-days role="img" aria-label={used.map(bar => `${bar.name}, ${compact(bar.tokens)} tokens`).join('. ') || 'No tokens counted'}>
        {bars.map(({ day, name, tokens: own }) => (
          <Tooltip key={day} label={own ? `${name}, ${compact(own)} tokens` : null}>
            <span className="hubt-hour" data-now={day === today || undefined}><i style={{ height: `${own ? Math.max(4, own / most * 100) : 0}%` }} /></span>
          </Tooltip>
        ))}
      </div>
      <div className="hubt-axis" data-days aria-hidden="true">{bars.map(({ day, name }) => <span key={day}>{name}</span>)}</div>
      {notCounted > 0 && <p className="hubt-quiet">{notCounted} {notCounted === 1 ? 'job' : 'jobs'} not counted.</p>}
    </Part>
  )
}

const Why = ({ icon, title, children }: { icon: string; title: string; children: ReactNode }) => <li><Icon name={icon} size={16} /><span><b>{title}</b><span>{children}</span></span></li>

export const WhyAHub = () => (
  <Part id="home-hub" title="Why a hub" end={<Button size="sm" kind="ghost" to={HUB_SETUP}>Choose a computer</Button>}>
    <ul className="hubt-checks">
      <Why icon="connection" title="Sign in once">Your AI accounts live on one computer, and the others use them.</Why>
      <Why icon="shield" title="Private by design">Your computers meet on your own Tailscale network. Keys never reach Legan.</Why>
      <Why icon="clock" title="Best on a computer that never sleeps">While the hub is off, the others can’t use its accounts.</Why>
    </ul>
  </Part>
)

type StepState = 'done' | 'now' | 'next'

function GuideStep({ id, step, state, title, text, action }: { id: string; step: number; state: StepState; title: string; text: string; action?: ReactNode }) {
  const status = state === 'done' ? 'Done' : state === 'now' ? 'Next step' : null
  return (
    <section aria-labelledby={`hubt-${id}`} className="hubt-guide-step" data-state={state}>
      <header className="hubt-guide-head">
        <span className="hubt-guide-mark" aria-hidden="true">
          {state === 'done' ? <Icon name="checkCircle" size={18} /> : step}
        </span>
        <h2 id={`hubt-${id}`}>{title}</h2>
        {status && <span className="hubt-guide-tag">{status}</span>}
      </header>
      <p className="hubt-quiet">{text}</p>
      {action && <div className="hubt-guide-act">{action}</div>}
    </section>
  )
}

export function GettingStarted({ state }: { state: GuideState }) {
  const { computers, online, windowsOnly, ready, computerNote, aiNote, target, onAddComputer } = state
  const work = useWorkPlace()
  const computerReady = computers > 0 && online > 0 && !windowsOnly
  const step1: StepState = computerReady ? 'done' : 'now'
  const step2: StepState = ready ? 'done' : computerReady ? 'now' : 'next'
  const step3: StepState = ready ? 'now' : 'next'
  const step1Action = computers > 0 && !computerReady
    ? windowsOnly && onAddComputer
      ? <Button size="sm" kind="secondary" onClick={onAddComputer}>Add Mac or Linux</Button>
      : target && <Button size="sm" kind="secondary" to={computerPath(target.id)}>Open {shortName(target.name)}</Button>
    : undefined
  const step2Action = step2 === 'now' && target
    ? <Button size="sm" kind="secondary" to={computerPath(target.id)}>Open {shortName(target.name)}</Button>
    : undefined
  const step3Action = step3 === 'now'
    ? <Button size="sm" kind="primary" icon="openOut" to={work.to}>Open {work.name}</Button>
    : undefined
  return (
    <div className="hubt-parts" data-guide>
      <GuideStep id="how-computer" step={1} state={step1} title="Add a computer" text={computerNote} action={step1Action} />
      <GuideStep id="how-ai" step={2} state={step2} title="Connect your AI" text={aiNote} action={step2Action} />
      <GuideStep id="how-work" step={3} state={step3} title="Start your first job" text={ready ? `Your setup is ready. Ask Legan for something in ${work.name}, and the job appears here.` : `Ask in ${work.where}. Router picks the computer and account, and shows you why.`} action={step3Action} />
    </div>
  )
}

export const HowItWorks = () => (
  <GettingStarted state={{
    computers: 0,
    online: 0,
    windowsOnly: false,
    ready: false,
    computerNote: 'Run one command on a Mac or a Linux computer. Takes under a minute, and Legan detects AI tools already there.',
    aiNote: 'Use your Claude or ChatGPT plan, an API key or a local model. Sign-ins stay on your computer, never in Legan.',
    target: null,
  }} />
)
