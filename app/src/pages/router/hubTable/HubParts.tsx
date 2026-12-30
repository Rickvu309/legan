import type { ReactNode } from 'react'
import type { Computer, HubHours, OnTimes } from '../../../../../shared/index.ts'
import { Badge, Button, Icon, ModelLogo, Tooltip } from '../../../design-system/index.ts'
import { useTime } from '../../../lib/presentation.ts'
import { howItUpdates } from '../../../lib/updates/updates.ts'
import { ROUTER, hubDetailsPath } from '../moved.ts'
import { figure } from '../hubTokens.ts'
import { clockAt, dayOf, offToday, type Bar } from './dayHours.ts'
import { WeekStrip } from './HubThings.tsx'
import type { Asked } from './live.ts'
import type { Stay } from './stays.ts'
import { compact, shortName } from './tableFacts.ts'
import type { Flow, HubJob, HubWork } from './workNow.ts'

const ROWS = 4
const AXIS = [0, 6, 12, 18]
const WIDE_ENOUGH = 0.15

export function Part({ id, title, end, children }: { id: string; title: string; end?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={`hubt-${id}`}>
      <header><h2 id={`hubt-${id}`}>{title}</h2>{end}</header>
      {children}
    </section>
  )
}

function JobRow({ job: { title, to, agent, computer, account, says, time }, kind, onLit }: { job: HubJob; kind: 'now' | 'waits' | 'last'; onLit: (flow: Flow | null) => void }) {
  const clock = useTime()
  const inside = (
    <>
      <span className="hubt-job-mark">{kind === 'last' ? <Icon name="check" size={14} /> : <ModelLogo agent={agent} size={16} />}</span>
      <span className="hubt-job-text"><b>{title}</b><span>{says}</span></span>
      {kind === 'waits' ? <Badge dot tone="pending" aria-label="Waiting" /> : time && <span className="hubt-job-time">{clock(time)}</span>}
    </>
  )
  const lights = kind === 'now' ? { onMouseEnter: () => onLit({ computer, account }), onMouseLeave: () => onLit(null), onFocus: () => onLit({ computer, account }), onBlur: () => onLit(null) } : {}
  return <li data-last={kind === 'last' || undefined} data-waits={kind === 'waits' || undefined}>{to ? <Button kind="ghost" className="hubt-job" to={to} {...lights}>{inside}</Button> : <div className="hubt-job" {...lights}>{inside}</div>}</li>
}

export function JobsPart({ work, on, onLit }: { work: HubWork; on: boolean; onLit: (flow: Flow | null) => void }) {
  const { now, waiting, last } = work
  const open = on ? [...now.map(job => ({ job, kind: 'now' as const })), ...waiting.map(job => ({ job, kind: 'waits' as const }))] : [...waiting.map(job => ({ job, kind: 'waits' as const })), ...now.map(job => ({ job, kind: 'now' as const }))]
  const shown = open.length > ROWS ? open.slice(0, ROWS - 1) : open
  const more = open.length - shown.length
  return (
    <Part id="jobs" title={on ? 'Going through the hub' : waiting.every(({ forHub }) => forHub) ? 'Waiting for the hub' : 'Waiting'} end={<Button size="sm" kind="ghost" to={ROUTER}>All jobs</Button>}>
      {!open.length && <p className="hubt-quiet">{on ? 'No job uses the hub now.' : 'No job waits for the hub.'}</p>}
      <ul className="hubt-jobs">
        {shown.map(({ job, kind }) => <JobRow key={job.id} job={job} kind={kind} onLit={onLit} />)}
        {on && last && open.length < ROWS && <JobRow job={last} kind="last" onLit={onLit} />}
      </ul>
      {more > 0 && <p className="hubt-quiet">And {more} more.</p>}
    </Part>
  )
}

const counted = (n: number, one: string): string => `${figure(n)} ${one}${n === 1 ? '' : 's'}`

const barText = ({ hour, tokens, requests }: Bar): string => `${clockAt(hour)}, ${counted(tokens, 'token')} in ${counted(requests, 'request')}`

export function DayPart({ hours: { answer, busy, failed, again }, times, on, now, holder }: { hours: Asked<HubHours>; times: OnTimes | null; on: boolean; now: Date; holder: Computer | undefined }) {
  const time = useTime()
  if (!answer) return (
    <Part id="day" title="Work today">
      {busy ? <p className="hubt-quiet" role="status">Counting…</p>
        : failed ? <p className="hubt-quiet" role="alert">Legan couldn’t load the counts. <Button size="sm" onClick={again}>Try again</Button></p>
          : <p className="hubt-quiet">Nothing is counted yet.</p>}
    </Part>
  )
  if (!answer.known) return (
    <Part id="day" title="Work today">
      <p className="hubt-quiet">Legan on {shortName(holder?.name ?? 'the hub’s computer')} is too old to show today. {howItUpdates('hub_today', holder)}</p>
    </Part>
  )
  const { bars, hour, most, tokens, requests, yesterday, change, notCounted } = dayOf(answer, now)
  const end = on ? change : yesterday > 0 ? `${compact(yesterday)} yesterday` : null
  const off = times ? offToday(times, now) : []
  const used = bars.filter(bar => bar.requests > 0)
  const says = [...used.map(barText), ...(off.length ? ['The hub was off for a part of today'] : [])].join('. ')
  return (
    <Part id="day" title="Work today" end={end && <span>{time(end)}</span>}>
      <p className="hubt-big">{compact(tokens)}<span>{tokens === 1 ? 'token' : 'tokens'}, {counted(requests, 'request')}</span></p>
      <div className="hubt-hours" role="img" aria-label={time(says || 'No request today yet')}>
        {bars.map(bar => (
          <Tooltip key={bar.hour} label={bar.requests ? time(barText(bar)) : null}>
            <span className="hubt-hour" data-now={(on && bar.hour === hour) || undefined}><i style={{ height: `${bar.tokens ? Math.max(4, bar.tokens / most * 100) : 0}%` }} /></span>
          </Tooltip>
        ))}
        {off.map(({ from, to }) => <span key={from} className="hubt-gone" style={{ left: `${from * 100}%`, width: `${(to - from) * 100}%` }}>{to - from > WIDE_ENOUGH && 'Hub off'}</span>)}
      </div>
      <div className="hubt-axis" aria-hidden="true">{AXIS.map(at => <span key={at}>{time(clockAt(at))}</span>)}</div>
      {notCounted > 0 && <p className="hubt-quiet">{counted(notCounted, 'request')} not counted.</p>}
    </Part>
  )
}

export function StaysPart({ id, name, stays }: { id: string; name: string; stays: readonly Stay[] }) {
  const time = useTime()
  const short = shortName(name)
  return (
    <Part id="stays" title="Stays on 24/7" end={<Button size="sm" kind="ghost" to={hubDetailsPath(id)}>Details</Button>}>
      <ul className="hubt-checks">
        {stays.map(({ id: key, ok, name: what, says, week }) => (
          <li key={key} data-ok={ok || undefined} data-late={ok === false || undefined}>
            <Icon name={ok ? 'checkCircle' : ok === null ? 'clock' : 'alert'} size={16} />
            <span><b>{what}</b><span>{time(says)}</span></span>
            {week && <WeekStrip week={week} />}
          </li>
        ))}
        <li><Icon name="shield" size={16} /><span><b>Who can read your prompts</b><span>Whoever controls {short} holds these accounts and can read every prompt sent through it.</span></span></li>
        <li><Icon name="people" size={16} /><span><b>Tailscale for work</b><span>Its free plan is for non-commercial use. For work you need a paid one.</span></span></li>
      </ul>
    </Part>
  )
}
