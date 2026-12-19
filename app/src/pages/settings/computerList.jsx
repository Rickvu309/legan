import { useEffect, useRef, useState } from 'react'
import { Badge, Button, Collapse, Icon, SettingsCard, SettingsRow, Spinner, copyText, toast } from '../../design-system'
import { AGENTS, AGENT_IDS } from '../../lib/agent/computer.js'
import './computer.css'

const COPIED_FOR = 1500

export function useCopy(text) {
  const [copied, setCopied] = useState(false)
  const timer = useRef()
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = async () => {
    if (!await copyText(text)) return toast('Could not copy. Check clipboard access.', { tone: 'error' })
    setCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), COPIED_FOR)
  }
  return [copied, copy]
}

export function CopyMark({ copied }) {
  return (
    <span className="ac-cmd-icon" aria-hidden="true">
      <Icon name="copy" className={copied ? 'off' : undefined} />
      <Icon name="check" className={copied ? undefined : 'off'} />
    </span>
  )
}

function CopyChip({ text }) {
  const [copied, copy] = useCopy(text)
  return (
    <>
      <Button kind="ghost" size="sm" className={'pc-chip' + (copied ? ' copied' : '')} onClick={copy}>
        <span className="sr-only">Copy </span><code>{text}</code><CopyMark copied={copied} />
      </Button>
      <span className="sr-only" role="status">{copied ? 'Copied' : ''}</span>
    </>
  )
}

export function readiness(computer, id) {
  const { label, signIn, installUrl } = AGENTS[id]
  const agent = computer.agents?.find(a => a.id === id)
  if (!agent) return { ok: false, missing: true, text: <><span>{label} is not installed.</span> <a className="pc-link" href={installUrl} target="_blank" rel="noreferrer">How to install<span className="sr-only"> {label}</span></a></> }
  if (agent.problem === 'signed_out') return { ok: false, text: <>{label} is not signed in. On that computer, run: <CopyChip text={signIn} /></> }
  if (agent.problem === 'outdated') return { ok: false, text: `${label} needs an update.` }
  if (agent.problem === 'sandbox') return { ok: false, text: `${label} can’t start its safety sandbox on that computer.` }
  return { ok: true, text: `${label} is ready.` }
}

export function State({ tone, children }) {
  return <span className="pc-state"><Badge dot tone={tone} />{children}</span>
}

function Agents({ computer }) {
  if (!computer.lastSeenAt) return (
    <div className="pc-agents">
      <div className="pc-agent"><span className="pc-mark"><Spinner size="sm" label="Checking" /></span><span>Checking {AGENT_IDS.map(id => AGENTS[id].label).join(' and ')} on that computer…</span></div>
    </div>
  )
  const lines = AGENT_IDS.map(id => [id, readiness(computer, id)])
  return (
    <ul className="pc-agents">
      {lines.map(([id, line]) => <li key={id} className="pc-agent"><span className="pc-mark"><Badge dot tone={line.ok ? 'review' : 'pending'} /></span><span>{line.text}</span></li>)}
      {lines.some(([, line]) => line.missing) && <li className="pc-agent pc-agent-note"><span className="pc-mark" /><span>This updates by itself once it’s installed.</span></li>}
      {computer.updateAvailable && (
        <li className="pc-agent pc-agent-note">
          <span className="pc-mark" />
          <span>{computer.runnerVersion
            ? `Update available. This computer has runner ${computer.runnerVersion}. It updates by itself when it isn’t working, or run the command again to update now.`
            : 'Update available. Run the command again on this computer.'}</span>
        </li>
      )}
    </ul>
  )
}

const device = <Icon name="computer" size={16} />

export function ComputerList({ computers = [], joining = false, joined = null, stalled = false, empty }) {
  return (
    <SettingsCard flush className="pc-list">
      {!computers.length && !joining && empty && <SettingsRow compact className="pc-device pc-waiting" icon={device} label={empty} />}
      {computers.map(c => (
        <SettingsRow key={c.id} compact className="pc-device" icon={device} label={c.name}>
          {c.status === 'online' ? <State tone="review">Online</State> : <State tone="neutral">Offline</State>}
        </SettingsRow>
      ))}
      {joining && (
        <div className="pc-join" role="status">
          {joined
            ? <SettingsRow className="pc-device pc-joined" icon={device} label={joined.name}><State tone="review">Connected</State></SettingsRow>
            : stalled
              ? <SettingsRow compact className="pc-device pc-waiting" icon={device} label="Waiting for a command" />
              : <SettingsRow compact className="pc-device pc-waiting" icon={<Spinner size="sm" label="Waiting" />} label="Waiting for your computer…" />}
          <Collapse open={!!joined}>{joined && <Agents computer={joined} />}</Collapse>
        </div>
      )}
    </SettingsCard>
  )
}

const PROBLEM = { signed_out: 'Not signed in', sandbox: 'Can’t start', missing: 'Not installed' }

function agentLine(computers, id) {
  if (!computers.length) return { tone: 'neutral', state: 'No computer', note: 'Add a computer that has it.' }
  const reported = computers.filter(c => c.lastSeenAt)
  if (!reported.length) return { tone: 'neutral', state: 'Not checked yet', note: 'Legan checks when a computer comes online.' }
  const ready = reported.filter(c => readiness(c, id).ok)
  if (ready.length) return { tone: 'review', state: 'Ready', note: `On ${ready.map(c => c.name).join(', ')}` }
  const first = reported[0]
  const problem = first.agents?.find(a => a.id === id)?.problem ?? 'missing'
  return { tone: 'pending', state: PROBLEM[problem] ?? 'Not ready', note: reported.length > 1 ? <>{readiness(first, id).text} ({first.name})</> : readiness(first, id).text }
}

export function AgentList({ computers = [] }) {
  return (
    <SettingsCard flush className="pc-list">
      {AGENT_IDS.map(id => {
        const line = agentLine(computers, id)
        return (
          <SettingsRow key={id} className="pc-device" icon={<Icon name="bot" size={16} />} label={AGENTS[id].label} description={line.note}>
            <State tone={line.tone}>{line.state}</State>
          </SettingsRow>
        )
      })}
    </SettingsCard>
  )
}
