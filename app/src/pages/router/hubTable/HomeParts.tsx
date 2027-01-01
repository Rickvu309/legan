import type { ReactNode } from 'react'
import { Button, Icon, Tooltip } from '../../../design-system/index.ts'
import type { WeekRead } from '../hubUsage.tsx'
import { HUB_SETUP } from '../moved.ts'
import { JobRow, Part } from './HubParts.tsx'
import { homeWeek, type HomeJobs } from './homeFacts.ts'
import { compact } from './tableFacts.ts'

const ROWS = 4
const nothing = () => {}

const OFFICE = '/workspace'

export function HomeJobsPart({ jobs: { now, waiting, latest }, onAll }: { jobs: HomeJobs; onAll: () => void }) {
  const open = [...now.map(job => ({ job, kind: 'now' as const })), ...waiting.map(job => ({ job, kind: 'waits' as const }))]
  const shown = open.length > ROWS ? open.slice(0, ROWS - 1) : open
  const more = open.length - shown.length
  const past = latest.slice(0, ROWS - shown.length)
  const none = !open.length && !latest.length
  return (
    <Part id="home-jobs" title={now.length ? 'Running now' : waiting.length ? 'Waiting' : 'Latest jobs'} end={!none && <Button size="sm" kind="ghost" onClick={onAll}>All jobs</Button>}>
      {none && <><p className="hubt-quiet">Nothing has run yet. Ask Legan for something, and it shows here.</p><p className="hubt-quiet"><Button size="sm" to={OFFICE}>Open Office</Button></p></>}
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

export const HowItWorks = () => (
  <div className="hubt-parts">
    <Part id="how-computer" title="1. Add a computer"><p className="hubt-quiet">Run one command on a Mac or a Linux computer. Legan finds the AI that’s already there.</p></Part>
    <Part id="how-ai" title="2. Use the AI you pay for"><p className="hubt-quiet">Your plan, an API key or a local model. Sign-ins stay on your computer, never in Legan.</p></Part>
    <Part id="how-work" title="3. Hand over work"><p className="hubt-quiet">Ask in Office. Router picks the computer and the account, and shows you why.</p></Part>
  </div>
)
