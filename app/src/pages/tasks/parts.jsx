import { useSyncExternalStore } from 'react'
import { Avatar, Icon, LeganLogo } from '../../design-system'
import { useStore } from '../../lib/store.js'
import { useTime } from '../../lib/presentation.js'
import { RUN_LABEL } from './model.js'
import { engine } from './transport.js'

export const STATUS_ICON = { todo: 'todo', in_progress: 'in-progress', done: 'done' }

// Task.project names a beta project (state.betaProjects, owned by the beta Projects pages).
// Until that slice is in the store, these names stand in for its demo projects.
const BETA_PROJECTS = [
  { id: 'abc-acquisition', name: 'Thẩm định mua lại Công ty ABC' },
  { id: 'x-restructuring', name: 'Tư vấn tái cấu trúc Tập đoàn X' },
  { id: 'family-office-q4', name: 'Family office: báo cáo quý' },
  { id: 'series-b-prep', name: 'Chuẩn bị gọi vốn Series B' },
]
export const useProjects = () => useStore(s => s.betaProjects) ?? BETA_PROJECTS
export const useProject = id => useProjects().find(p => p.id === id)

const RUN_ICON = { queued: 'clock', done: 'checkCircle', failed: 'alertCircle', stopped: 'close' }

export const useEngine = () => useSyncExternalStore(engine.subscribe, engine.get)

export function engineLabel(info) {
  if (info.kind === 'local') return `${info.agents.filter(a => a.available).map(a => a.name).join(' and ')} on this computer`
  if (info.kind === 'preview') return 'Preview, no local worker'
  return 'Looking for a local worker'
}

// The agents a person can pick, for a Select or Menu. Versions show only for the real ones.
export function agentOptions(info) {
  return info.agents.map(a => ({
    value: a.id, label: a.name, icon: 'agent', disabled: !a.available,
    description: !a.available ? 'Not installed' : a.version ?? '',
  }))
}

// Which engine runs tasks: the real Claude Code on this computer, or the recorded preview.
export function EngineNote() {
  const info = useEngine()
  return (
    <span className={'tk-engine is-' + info.kind} role="status"
      title={info.kind === 'local' ? info.agents.filter(a => a.available).map(a => `${a.name} ${a.version}`).join(', ') : undefined}>
      <span className="tk-engine-dot" aria-hidden="true" />
      {engineLabel(info)}
    </span>
  )
}

export function RunState({ run }) {
  if (!run) return null
  return (
    <span className={'tk-state is-' + run.state}>
      {run.state === 'running' ? <span className="tk-spin" aria-hidden="true" /> : <Icon name={RUN_ICON[run.state]} />}
      {RUN_LABEL[run.state]}
    </span>
  )
}

export function OwnerMark({ owner, size = 16 }) {
  const me = useStore(s => s.session.me)
  return owner === 'legan' ? <LeganLogo size={size} /> : <Avatar id={me} size={size} />
}

export const ownerLabel = owner => owner === 'legan' ? 'Legan' : 'Me'

const sameDay = (a, b) => a.toDateString() === b.toDateString()
const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })
const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })

// "9:41 AM" today, "Dec 14" before that. Follows the 12 or 24-hour preference.
export function useWhen() {
  const time = useTime()
  return iso => {
    const date = new Date(iso)
    return sameDay(date, new Date()) ? time(clock.format(date)) : day.format(date)
  }
}

export function seconds(n) {
  if (n < 60) return n === 1 ? '1 second' : `${n} seconds`
  const minutes = Math.round(n / 60)
  return minutes === 1 ? '1 minute' : `${minutes} minutes`
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const cost = value => value < 0.01 ? 'less than $0.01' : usd.format(value)

const counts = new Intl.NumberFormat('en-US')
export const tokens = ({ input, output }) => `${counts.format(input + output)} tokens`

const sizes = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
export const fileSize = bytes => bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${sizes.format(bytes / 1024)} KB` : `${sizes.format(bytes / 1048576)} MB`
