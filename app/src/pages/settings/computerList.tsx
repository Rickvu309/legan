import { useEffect, useRef, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { Badge, Button, Collapse, Icon, SettingsCard, SettingsRow, SettingsSection, Spinner, copyText, toast } from '../../design-system/index.ts'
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

export function CopyChip({ text }: { text: string }) {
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
  return <span className="pc-state"><Badge dot tone={tone} />{children}</span>
}

export type DetailProps = { computer: Computer }

export function DetailSection({ computer, ...props }: DetailProps & Omit<ComponentProps<typeof SettingsSection>, 'actions' | 'className'>) {
  const d = useDates()
  const old = computer.status !== 'online' && computer.lastSeenAt
  return <SettingsSection {...props} className="s-section" actions={old ? <time className="pc-asof" dateTime={old} title={d.full(old)}>As of {d.when(old)}</time> : undefined} />
}

const NONE: readonly AgentAccount[] = []
const useSignIns = () => useStore(s => s.agentAccounts) ?? NONE

function Unheard({ os }: { os: string | undefined }) {
  return (
    <div className="pc-agents">
      <div className="pc-agent"><span className="pc-mark"><Badge dot tone="neutral" /></span><span>No word from this computer yet. In {isWindows({ os }) ? 'PowerShell' : 'Terminal'} there, run: {run(leganCommand('restart', os))}</span></div>
      <div className="pc-agent pc-agent-note"><span className="pc-mark" /><span>This updates by itself. If it doesn’t, look in .legan/runner.log in your home folder there.</span></div>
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
      <div className="pc-agent"><span className="pc-mark"><Spinner size="sm" label="Checking" /></span><span>Checking {agentsShown({}).map(id => AGENTS[id].label).join(' and ')} on that computer…</span></div>
    </div>
  )
  const notTaken = notTakenWords(computer)
  const lines = agentsShown(computer).map((id): [AgentId, Readiness] => [id, readiness(computer, id, readyWithoutSignIn(accounts, { machine: computer.id, agent: id })[0], unusedSignIn(computer, id, signIns))])
  const note = joinedNote(computer, lines.map(([id, { ok, missing = false }]) => ({ id, ok, missing })), usual)
  return (
    <ul className="pc-agents">
      {lines.map(([id, line]) => <li key={id} className="pc-agent"><span className="pc-mark"><Badge dot tone={line.ok ? 'review' : unreadyState(computer, id, unusedSignIn(computer, id, signIns)).tone} /></span><span>{line.text}</span></li>)}
      {note && <li className="pc-agent pc-agent-note"><span className="pc-mark" /><span>{note}</span></li>}
      {lines.some(([, line]) => line.missing) && <li className="pc-agent pc-agent-note"><span className="pc-mark" /><span>This updates by itself once it’s installed.</span></li>}
      {isWindows(computer) && <li className="pc-agent pc-agent-note"><span className="pc-mark" /><span>{ON_WINDOWS}. {NOT_WINDOWS}</span></li>}
      {computer.updateAvailable && (
        <li className="pc-agent pc-agent-note">
          <span className="pc-mark" />
          <span>
            {notTaken ? `${notTaken.title}. ${notTaken.says} ${notTaken.brief}`
              : `Update available. ${computer.runnerVersion ? `This computer has runner ${computer.runnerVersion}. ` : ''}It updates by itself when no Legan work runs on it.${computer.updateCommand ? ' To update now, run this on it while no Legan work runs there:' : ''}`}
            {computer.updateCommand && <> <span className="pc-run"><CopyChip text={computer.updateCommand} /></span></>}
          </span>
        </li>
      )}
    </ul>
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
              : <SettingsRow size="sm" className="pc-device pc-waiting" icon={<Spinner size="sm" label="Waiting" />} label="Waiting for your computer…" />}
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
          <SettingsRow key={id} className="pc-device" icon={<Icon name="bot" size={16} />} label={AGENTS[id].label} description={line.note}>
            <State tone={line.tone}>{line.state}</State>
          </SettingsRow>
        )
      })}
    </SettingsCard>
  )
}
