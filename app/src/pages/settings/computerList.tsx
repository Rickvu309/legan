import { useEffect, useRef, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { Badge, Button, Collapse, Icon, SettingsCard, SettingsRow, SettingsSection, Spinner, copyText, toast } from '../../design-system/index.ts'
import { AGENTS, AGENT_IDS } from '../../lib/agent/computer.ts'
import type { AgentId, Computer } from '../../../../shared/index.ts'
import { readyWithoutSignIn, useAccounts, type Account } from '../../lib/accounts/accounts.ts'
import { useDates } from './dates.ts'
import { NOT_WINDOWS, ON_WINDOWS, agentsShown, isWindows, notTakenWords, problemWords } from './computerFacts.ts'
import './computer.css'

const COPIED_FOR = 1500

type Tone = ComponentProps<typeof Badge>['tone']

type Listed = Pick<Computer, 'id' | 'name' | 'status'> & Partial<Pick<Computer, 'os' | 'agents' | 'lastSeenAt' | 'runnerVersion' | 'updateAvailable' | 'notTaken' | 'updateCommand'>>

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

const holdsMore = (name: string, whose: string, what: string) => `${name} on that computer is set to your home folder, or to another folder that holds more than ${whose} own files. Legan can’t close it to the work it starts, so it starts ${what} there.`
const WRONG_FOLDER: Record<string, (id: AgentId) => string> = {
  own_folder: id => holdsMore(id === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME', `${AGENTS[id].label}’s`, `none with ${AGENTS[id].label}`),
  legan_folder: () => holdsMore('LEGAN_HOME', 'Legan’s', 'no work'),
  system_folder: () => 'A folder setting on that computer (CLAUDE_CONFIG_DIR, CODEX_HOME or LEGAN_HOME) is set to a system folder, or to a folder that holds one. Legan can’t close it to the work it starts, so it starts no work there.',
  codex_folder: () => 'Legan’s own folder on that computer is in a system folder that Codex can always read, so Legan starts no work with Codex there.',
}
const NEW_FOLDER = 'to a new folder in a terminal on that computer, then run a fresh command from Add computer in the same terminal. After that, remove the old computer here.'
const THEN: Record<string, string> = {
  own_folder: 'Set it to a folder of its own, then restart Legan on that computer.',
  legan_folder: `Set it ${NEW_FOLDER}`,
  system_folder: `If it is CLAUDE_CONFIG_DIR or CODEX_HOME, set it to a folder of its own, then restart Legan on that computer. If it is LEGAN_HOME, set it ${NEW_FOLDER}`,
  codex_folder: `Use Claude Code, or give Legan a folder outside the system folders: set LEGAN_HOME ${NEW_FOLDER}`,
}

export function readiness(computer: Partial<Pick<Computer, 'agents'>>, id: AgentId, through?: Account): Readiness {
  const { label, signIn, installUrl, install } = AGENTS[id]
  const agent = computer.agents?.find(a => a.id === id)
  if (!agent) return { ok: false, missing: true, text: <><span>{label} is not installed.</span> <a className="pc-link" href={installUrl} target="_blank" rel="noreferrer">How to install<span className="sr-only"> {label}</span></a></> }
  if (agent.problem && through?.own) return { ok: true, text: `${label} can use ${through.own.name}, and needs no sign-in for it.` }
  if (agent.problem === 'signed_out') return { ok: false, text: <>{label} is not signed in. On that computer, run: <CopyChip text={signIn} /></> }
  if (agent.problem === 'outdated') return { ok: false, text: <>{label} needs an update. On that computer, run: <span className="pc-run"><CopyChip text={install + '@latest'} /></span></> }
  if (agent.problem === 'sandbox') return { ok: false, text: `${label} can’t start its safety sandbox on that computer.` }
  if (agent.problem && Object.hasOwn(WRONG_FOLDER, agent.problem)) return { ok: false, text: `${WRONG_FOLDER[agent.problem]!(id)} ${THEN[agent.problem]}` }
  if (agent.problem) return { ok: false, text: `${label} isn’t ready on that computer.` }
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

function Agents({ computer }: { computer: Listed }) {
  const accounts = useAccounts()
  if (!computer.lastSeenAt) return (
    <div className="pc-agents">
      <div className="pc-agent"><span className="pc-mark"><Spinner size="sm" label="Checking" /></span><span>Checking {agentsShown({}).map(id => AGENTS[id].label).join(' and ')} on that computer…</span></div>
    </div>
  )
  const notTaken = notTakenWords(computer)
  const lines = agentsShown(computer).map((id): [AgentId, Readiness] => [id, readiness(computer, id, readyWithoutSignIn(accounts, { machine: computer.id, agent: id })[0])])
  return (
    <ul className="pc-agents">
      {lines.map(([id, line]) => <li key={id} className="pc-agent"><span className="pc-mark"><Badge dot tone={line.ok ? 'review' : 'pending'} /></span><span>{line.text}</span></li>)}
      {lines.some(([, line]) => line.missing) && <li className="pc-agent pc-agent-note"><span className="pc-mark" /><span>This updates by itself once it’s installed.</span></li>}
      {isWindows(computer) && <li className="pc-agent pc-agent-note"><span className="pc-mark" /><span>{ON_WINDOWS}. {NOT_WINDOWS}</span></li>}
      {computer.updateAvailable && (
        <li className="pc-agent pc-agent-note">
          <span className="pc-mark" />
          <span>
            {notTaken ? `${notTaken.title}. ${notTaken.says} It takes the next version by itself. You don’t need to do anything.`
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
            ? <SettingsRow className="pc-device pc-joined" icon={device} label={joined.name}><State tone="review">Connected</State></SettingsRow>
            : stalled
              ? <SettingsRow size="sm" className="pc-device pc-waiting" icon={device} label="Waiting for a command" />
              : <SettingsRow size="sm" className="pc-device pc-waiting" icon={<Spinner size="sm" label="Waiting" />} label="Waiting for your computer…" />}
          <Collapse open={!!joined}>{joined && <Agents computer={joined} />}</Collapse>
        </div>
      )}
    </SettingsCard>
  )
}

function agentLine(computers: Listed[], id: AgentId, accounts: readonly Account[]): { tone: Tone; state: string; note: ReactNode } {
  if (!computers.length) return { tone: 'neutral', state: 'No computer', note: 'Add a computer that has it.' }
  const reported = computers.filter(c => c.lastSeenAt)
  if (!reported.length) return { tone: 'neutral', state: 'Not checked yet', note: 'Legan checks when a computer comes online.' }
  const ready = reported.filter(c => readiness(c, id, readyWithoutSignIn(accounts, { machine: c.id, agent: id })[0]).ok)
  if (ready.length) return { tone: 'review', state: 'Ready', note: `On ${ready.map(c => c.name).join(', ')}` }
  const first = reported[0]!
  const problem = first.agents?.find(a => a.id === id)?.problem ?? 'missing'
  return { tone: 'pending', state: problemWords(problem), note: reported.length > 1 ? <>{readiness(first, id).text} ({first.name})</> : readiness(first, id).text }
}

export function AgentList({ computers = [] }: { computers?: Listed[] }) {
  const accounts = useAccounts()
  return (
    <SettingsCard flush className="pc-list">
      {AGENT_IDS.filter(id => computers.some(computer => agentsShown(computer).includes(id)) || (!computers.length && agentsShown({}).includes(id))).map(id => {
        const line = agentLine(computers, id, accounts)
        return (
          <SettingsRow key={id} className="pc-device" icon={<Icon name="bot" size={16} />} label={AGENTS[id].label} description={line.note}>
            <State tone={line.tone}>{line.state}</State>
          </SettingsRow>
        )
      })}
    </SettingsCard>
  )
}
