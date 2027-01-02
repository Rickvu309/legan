import { useEffect, useRef, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { Badge, Button, Collapse, Icon, ModelLogo, SettingsCard, SettingsRow, SettingsSection, Spinner, copyText, toast } from '../../design-system/index.ts'
import { AGENTS, AGENT_IDS } from '../../lib/agent/computer.ts'
import { agentIssue, leganCommand } from '../../lib/agent/fixes.ts'
import type { AgentAccount, AgentId, Computer } from '../../../../shared/index.ts'
import { readyWithoutSignIn, useAccounts, type Account } from '../../lib/accounts/accounts.ts'
import { useStore } from '../../lib/store.ts'
import { useDates } from './dates.ts'
import { NOT_WINDOWS, ON_WINDOWS, agentsShown, firstShowing, folderWords, isWindows, joinedNote, notTakenWords, unreadyState, unusedSignIn } from './computerFacts.ts'
import { useUnheard } from './unheard.ts'
import './computer.css'

const COPIED_FOR = 1500

type Tone = ComponentProps<typeof Badge>['tone']

type Listed = Pick<Computer, 'id' | 'name' | 'status'> & Partial<Pick<Computer, 'os' | 'agents' | 'lastSeenAt' | 'runnerVersion' | 'updateAvailable' | 'notTaken' | 'updateCommand' | 'pausedAt'>>

type Readiness = { ok: boolean; missing?: boolean; text: ReactNode }

type Copy = [boolean, () => Promise<void>]

export function useCopy(text: string): Copy {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = async () => {
    if (!await copyText(text)) {
      toast('Could not copy. Check clipboard access.', { tone: 'error' })
      return
    }
    setCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), COPIED_FOR)
  }
  return [copied, copy]
}

export function CopyMark({ copied }: { copied: boolean }) {
  return (
    <span className="ac-cmd-icon" aria-hidden="true">
      <Icon name="copy" className={copied ? 'off' : undefined} />
      <Icon name="check" className={copied ? undefined : 'off'} />
    </span>
  )
}

export function CopyChip({ text, wide = false }: { text: string; wide?: boolean }) {
  const [copied, copy] = useCopy(text)
  return (
    <>
      <Button kind="ghost" size="sm" className={'pc-chip' + (wide ? ' is-wide' : '') + (copied ? ' copied' : '')} onClick={copy}>
        <span className="sr-only">Copy </span><code>{text}</code><CopyMark copied={copied} />
      </Button>
      <span className="sr-only" role="status">{copied ? 'Copied' : ''}</span>
    </>
  )
}

const issueThere = (id: AgentId, os: string | undefined, state: 'outdated' | 'sandbox') => agentIssue({ os: os ?? null, agents: { [id]: { version: null, state } } }, id)!
const run = (command: string) => <span className="pc-run"><CopyChip text={command} /></span>

export function readiness(computer: Partial<Pick<Computer, 'agents' | 'os' | 'status'>>, id: AgentId, through?: Account, unused?: ReturnType<typeof unusedSignIn>): Readiness {
  const { label, onlyOnLinux, signIn, installUrl, install, update } = AGENTS[id]
  const agent = computer.agents?.find(a => a.id === id)
  const { unsupported } = AGENTS[id].on(computer)
  if (unsupported) return { ok: false, text: onlyOnLinux }
  if ((!agent || agent.problem === 'missing') && !installUrl) return { ok: false, missing: true, text: <>{label} is not installed. To install it, run on that computer: {run(install)}</> }
  if (!agent || agent.problem === 'missing') return { ok: false, missing: true, text: <><span>{label} is not installed.</span> <a className="pc-link" href={installUrl} target="_blank" rel="noreferrer">How to install<span className="sr-only"> {label}</span></a></> }
  if (agent.problem === 'signed_out' && through?.own) return { ok: true, text: `${label} can use ${through.own.name}, and needs no sign-in for it.` }
  if (agent.problem === 'signed_out') return { ok: false, text: <>{label} is not signed in. On that computer, run: <CopyChip text={signIn} /></> }
  if (agent.problem === 'outdated') return { ok: false, text: <>{installUrl ? `${label} needs an update.` : `${label} ${agent.version} is too old. Legan needs ${issueThere(id, computer.os, 'outdated').needs} or newer.`} On that computer, run: {run(update)}</> }
  if (agent.problem === 'unchecked') return { ok: false, text: `Legan couldn’t check the sign-in of ${label}.${computer.status === 'offline' ? '' : ' It will look again.'}` }
  if (agent.problem === 'sandbox') return { ok: false, text: issueThere(id, computer.os, 'sandbox').there! }
  const folder = agent.problem && folderWords(id, agent.problem)
  if (folder) return { ok: false, text: folder }
  if (agent.problem) return { ok: false, text: `${label} isn’t ready on that computer.` }
  if (unused && !through) return { ok: false, text: unused.why }
  return { ok: true, text: `${label} is ready.` }
}

export function State({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className="pc-state" data-tone={tone}><Badge dot tone={tone} /><span>{children}</span></span>
}

export type DetailProps = { computer: Computer }

export function DetailSection({ computer, ...props }: DetailProps & Omit<ComponentProps<typeof SettingsSection>, 'actions' | 'className'>) {
  const d = useDates()
  const old = computer.status !== 'online' && computer.lastSeenAt
  return <SettingsSection {...props} className="s-section" actions={old ? <time className="pc-asof" dateTime={old} title={d.full(old)}>As of {d.when(old)}</time> : undefined} />
}

const NONE: readonly AgentAccount[] = []
const useSignIns = () => useStore(s => s.agentAccounts) ?? NONE

function JoinAgentRow({ computer, id, through, unused }: { computer: Listed; id: AgentId; through: Account | undefined; unused: ReturnType<typeof unusedSignIn> }) {
  const { label, signIn, installUrl, install, update } = AGENTS[id]
  const agent = computer.agents?.find(a => a.id === id)
  const { unsupported } = AGENTS[id].on(computer)
  if (unsupported) {
    return (
      <li className="pc-agent">
        <div className="pc-agent-main">
          <ModelLogo agent={id} size={15} />
          <span className="pc-agent-name">{label}</span>
          <span className="pc-agent-status">Linux only</span>
        </div>
      </li>
    )
  }
  if (!agent || agent.problem === 'missing') {
    if (installUrl) {
      return (
        <li className="pc-agent">
          <div className="pc-agent-main">
            <ModelLogo agent={id} size={15} />
            <span className="pc-agent-name">{label}</span>
            <span className="pc-agent-status">Not installed</span>
          </div>
          <a className="pc-install-btn" href={installUrl} target="_blank" rel="noreferrer">
            Install<span className="sr-only"> {label}</span><Icon name="openOut" size={12} />
          </a>
        </li>
      )
    }
    return (
      <li className="pc-agent is-stacked">
        <div className="pc-agent-top">
          <div className="pc-agent-main">
            <ModelLogo agent={id} size={15} />
            <span className="pc-agent-name">{label}</span>
            <span className="pc-agent-status">Not installed</span>
          </div>
        </div>
        <div className="pc-agent-action"><CopyChip text={install} wide /></div>
      </li>
    )
  }
  if (agent.problem === 'signed_out' && through?.own) {
    return (
      <li className="pc-agent" aria-label={`${label}: Ready`}>
        <div className="pc-agent-main">
          <ModelLogo agent={id} size={15} />
          <span className="pc-agent-name">{label}</span>
          <span className="pc-agent-status">Uses {through.own.name}</span>
        </div>
        <State tone="review">Ready</State>
      </li>
    )
  }
  if (agent.problem === 'signed_out') {
    return (
      <li className="pc-agent">
        <div className="pc-agent-main">
          <ModelLogo agent={id} size={15} />
          <span className="pc-agent-name">{label}</span>
          <span className="pc-agent-status is-pending">Not signed in</span>
        </div>
        <CopyChip text={signIn} />
      </li>
    )
  }
  if (agent.problem === 'outdated') {
    return (
      <li className="pc-agent is-stacked">
        <div className="pc-agent-top">
          <div className="pc-agent-main">
            <ModelLogo agent={id} size={15} />
            <span className="pc-agent-name">{label}</span>
            <span className="pc-agent-status is-pending">Update needed</span>
          </div>
        </div>
        <div className="pc-agent-action"><CopyChip text={update} wide /></div>
      </li>
    )
  }
  const line = readiness(computer, id, through, unused)
  if (line.ok) {
    return (
      <li className="pc-agent" aria-label={`${label}: Ready`}>
        <div className="pc-agent-main">
          <ModelLogo agent={id} size={15} />
          <span className="pc-agent-name">{label}</span>
        </div>
        <State tone="review">Ready</State>
      </li>
    )
  }
  const st = unreadyState(computer, id, unused)
  return (
    <li className="pc-agent is-stacked">
      <div className="pc-agent-top">
        <div className="pc-agent-main">
          <ModelLogo agent={id} size={15} />
          <span className="pc-agent-name">{label}</span>
          <span className={'pc-agent-status' + (st.tone === 'pending' ? ' is-pending' : '')}>{st.state}</span>
        </div>
      </div>
      <div className="pc-agent-detail">{line.text}</div>
    </li>
  )
}

function Unheard({ os }: { os: string | undefined }) {
  return (
    <div className="pc-agents">
      <div className="pc-agent is-stacked">
        <div className="pc-agent-top">
          <span className="pc-mark"><Badge dot tone="neutral" /></span>
          <span className="pc-agent-detail-inline">No word from this computer yet. In {isWindows({ os }) ? 'PowerShell' : 'Terminal'} there, run:</span>
        </div>
        <div className="pc-agent-action"><CopyChip text={leganCommand('restart', os)} wide /></div>
      </div>
      <div className="pc-card-note">This updates by itself. If it doesn’t, look in .legan/runner.log in your home folder there.</div>
    </div>
  )
}

function Agents({ computer, unheard }: { computer: Listed; unheard: boolean }) {
  const accounts = useAccounts()
  const signIns = useSignIns()
  const usual = useStore(s => s.computer?.agent)
  if (unheard) return <Unheard os={computer.os} />
  if (!computer.lastSeenAt) return (
    <div className="pc-agents">
      <div className="pc-checking"><Spinner size="sm" label="Checking" /><span>Checking agents…</span></div>
    </div>
  )
  const notTaken = notTakenWords(computer)
  const lines = agentsShown(computer).map((id): [AgentId, Readiness] => [id, readiness(computer, id, readyWithoutSignIn(accounts, { machine: computer.id, agent: id })[0], unusedSignIn(computer, id, signIns))])
  const note = joinedNote(computer, lines.map(([id, { ok, missing = false }]) => ({ id, ok, missing })), usual)
  const missing = lines.some(([, line]) => line.missing)
  return (
    <div className="pc-agents-wrap">
      <ul className="pc-agents">
        {lines.map(([id]) => (
          <JoinAgentRow
            key={id}
            computer={computer}
            id={id}
            through={readyWithoutSignIn(accounts, { machine: computer.id, agent: id })[0]}
            unused={unusedSignIn(computer, id, signIns)}
          />
        ))}
      </ul>
      {note && <div className="pc-card-note">{note}</div>}
      {missing && <div className="pc-card-note">Updates automatically once installed.</div>}
      {isWindows(computer) && <div className="pc-card-note">{ON_WINDOWS}. {NOT_WINDOWS}</div>}
      {computer.updateAvailable && (
        <div className="pc-card-note">
          <span>
            {notTaken ? `${notTaken.title}. ${notTaken.says} ${notTaken.brief}`
              : `Update available. ${computer.runnerVersion ? `This computer has runner ${computer.runnerVersion}. ` : ''}It updates by itself when no Legan work runs on it.${computer.updateCommand ? ' To update now, run this on it while no Legan work runs there:' : ''}`}
          </span>
          {computer.updateCommand && <div className="pc-note-run"><CopyChip text={computer.updateCommand} wide /></div>}
        </div>
      )}
    </div>
  )
}

const device = <Icon name="computer" size={16} />

export function ComputerList({ computers = [], joining = false, joined = null, stalled = false, empty }: { computers?: Listed[]; joining?: boolean; joined?: Listed | null | undefined; stalled?: boolean; empty?: string }) {
  const unheard = useUnheard(joining ? joined : null)
  return (
    <SettingsCard flush className="pc-list">
      {!computers.length && !joining && empty && <SettingsRow size="sm" className="pc-device pc-waiting" icon={device} label={empty} />}
      {computers.map(c => (
        <SettingsRow key={c.id} size="sm" className="pc-device" icon={device} label={c.name}>
          {c.status === 'online' ? <State tone="review">Online</State> : <State tone="neutral">Offline</State>}
        </SettingsRow>
      ))}
      {joining && (
        <div className="pc-join" role="status">
          {joined
            ? <SettingsRow className="pc-device pc-joined" icon={device} label={joined.name}>{unheard ? <State tone="neutral">Offline</State> : <State tone="review">Connected</State>}</SettingsRow>
            : stalled
              ? <SettingsRow size="sm" className="pc-device pc-waiting" icon={device} label="Waiting for a command" />
              : <SettingsRow size="sm" className="pc-device pc-waiting" icon={<Spinner size="sm" label="Waiting" />} label="Waiting for computer…" />}
          <Collapse open={!!joined}>{joined && <Agents computer={joined} unheard={unheard} />}</Collapse>
        </div>
      )}
    </SettingsCard>
  )
}

function agentLine(computers: Listed[], id: AgentId, accounts: readonly Account[], signIns: readonly AgentAccount[]): { tone: Tone; state: string; note: ReactNode } {
  if (!computers.length) return { tone: 'neutral', state: 'No computer', note: 'Add a computer that has it.' }
  const reported = computers.filter(c => c.lastSeenAt)
  if (!reported.length) return { tone: 'neutral', state: 'Not checked yet', note: 'Legan checks when a computer comes online.' }
  const ready = reported.filter(c => readiness(c, id, readyWithoutSignIn(accounts, { machine: c.id, agent: id })[0], unusedSignIn(c, id, signIns)).ok)
  if (ready.length) return { tone: 'review', state: 'Ready', note: `On ${ready.map(c => c.name).join(', ')}` }
  const first = firstShowing(reported, id) ?? reported[0]!
  const unused = unusedSignIn(first, id, signIns)
  const { text } = readiness(first, id, undefined, unused)
  return { ...unreadyState(first, id, unused), note: reported.length > 1 && !unused?.namesComputer ? <>{text} ({first.name})</> : text }
}

export function AgentList({ computers = [] }: { computers?: Listed[] }) {
  const accounts = useAccounts()
  const signIns = useSignIns()
  return (
    <SettingsCard flush className="pc-list">
      {AGENT_IDS.filter(id => computers.some(computer => agentsShown(computer).includes(id)) || (!computers.length && agentsShown({}).includes(id))).map(id => {
        const line = agentLine(computers, id, accounts, signIns)
        return (
          <SettingsRow key={id} className="pc-device" icon={<ModelLogo agent={id} size={16} />} label={AGENTS[id].label} description={line.note}>
            <State tone={line.tone}>{line.state}</State>
          </SettingsRow>
        )
      })}
    </SettingsCard>
  )
}
