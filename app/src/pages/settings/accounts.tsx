import { useEffect, useRef, useState } from 'react'
import type { AgentAccount, AgentId, Computer } from '../../../../shared/index.ts'
import { getState, useStore } from '../../lib/store.ts'
import { api } from '../../lib/remote/index.ts'
import type { ApiError } from '../../lib/remote/index.ts'
import { AGENTS, AGENT_IDS, knowsAgent } from '../../lib/agent/computer.ts'
import { leganCommand } from '../../lib/agent/fixes.ts'
import { Banner, Button, Icon, ModelLogo, SettingsCard, SettingsRow, toast } from '../../design-system/index.ts'
import { RowMenu, confirmDialog, setIn } from './kit.tsx'
import { CopyChip, DetailSection, State, readiness, type DetailProps } from './computerList.tsx'
import { namesApart, readyWithoutSignIn, useAccounts, type Account } from '../../lib/accounts/accounts.ts'
import { accountRefusal, accountView, noAccountView } from '../../lib/accounts/accountStates.ts'
import { agentsShown, notHereYet } from './computerFacts.ts'
import { OwnSources } from './ownSources.tsx'
import './computer.css'

type Answered = { over: AgentAccount; now: AgentAccount }

function Helped({ help, computer, agent }: { help: ReturnType<typeof accountView>['help']; computer: Computer; agent: AgentId }) {
  if (help === 'sign_in') return <span className="pc-run"><CopyChip text={leganCommand(`account login ${agent}`, computer.os)} /></span>
  if (help === 'fix_agent') return <span className="pc-line">{readiness(computer, agent).text}</span>
  return null
}

export function useAccountChoice() {
  const [answers, setAnswers] = useState<Answered[]>([])
  const [busy, setBusy] = useState(false)
  const control = useRef<HTMLElement>(null)
  const [acted, setActed] = useState(0)
  useEffect(() => {
    if (acted && document.activeElement === document.body) control.current?.focus({ preventScroll: true })
  }, [acted])
  const current = (stored: AgentAccount) => answers.find(answer => answer.over === stored)?.now ?? stored
  const answer = (over: AgentAccount, now: AgentAccount) => setAnswers(all => [...all.filter(one => one.over !== over), { over, now }])
  const storedOf = (id: string) => getState().agentAccounts?.find(account => account.id === id)

  const connect = async ({ computer, account }: { computer: Computer; account: AgentAccount }) => {
    const { agent, method, label, person = null } = account
    const stored = storedOf(account.id)
    setBusy(true)
    try {
      const now = await api().machines.connectAccount(computer.id, { agent, method, label, person })
      if (stored) answer(stored, now)
      toast(`${AGENTS[agent].label} account connected`)
    } catch (error) {
      toast(accountRefusal.connect(error as ApiError, computer.name), { tone: 'error' })
    }
    setBusy(false)
    setActed(n => n + 1)
  }

  const disconnect = async ({ computer, account }: { computer: Computer; account: AgentAccount }) => {
    const { label } = AGENTS[account.agent]
    const isNamed = knowsAgent(account.agent)
    const stored = storedOf(account.id)
    const done = await confirmDialog({
      title: `Disconnect ${isNamed ? label : 'this account'} on ${namesApart(getState().computers ?? []).get(computer.id) ?? computer.name}?`, tone: 'danger', confirm: 'Disconnect account',
      body: `Work that uses this account stops, and Legan starts nothing new with it. ${isNamed ? label : 'The agent'} stays signed in on the computer.`,
      onConfirm: async () => {
        try {
          await api().machines.disconnectAccount(computer.id, account.id)
        } catch (error) {
          if ((error as ApiError).status !== 404) throw new Error(accountRefusal.disconnect(error as ApiError), { cause: error })
        }
        if (stored) answer(stored, { ...account, state: 'disconnected' })
        toast(`${label} account disconnected`)
      },
    })
    if (done) setActed(n => n + 1)
  }

  return { current, connect, disconnect, busy, control }
}

function AccountRow({ computer, agent, stored }: { computer: Computer; agent: AgentId; stored: AgentAccount | null }) {
  const { current, connect, disconnect, busy, control } = useAccountChoice()
  const { label } = AGENTS[agent]
  const account = stored && current(stored)
  const [through] = readyWithoutSignIn(useAccounts(), { machine: computer.id, agent })
  const view = accountView(computer, agent, account, through?.own?.name)

  return (
    <SettingsRow className="pc-row pc-account" data-part={`account:${agent}`} icon={<ModelLogo agent={agent} />} label={view.plan ? `${label} ${view.plan}` : label}
      description={(view.lines.length > 0 || view.help) && (
        <>
          {view.lines.map(line => <span key={line} className="pc-line">{line}</span>)}
          <Helped help={view.help} computer={computer} agent={agent} />
        </>
      )}>
      <State tone={view.tone}>{view.state}</State>
      {view.action === 'connect' && <Button ref={control} size="sm" loading={busy} onClick={() => connect({ computer, account: account! })} aria-label={`Connect ${label}`}>Connect</Button>}
      {view.action === 'disconnect' && (
        <RowMenu ref={control} label={`Actions for the ${label} account`} items={[
          { id: 'disconnect', label: 'Disconnect account', icon: 'close', danger: true, onSelect: () => disconnect({ computer, account: account! }) },
        ]} />
      )}
    </SettingsRow>
  )
}

function NoSignInNeeded({ computer, through }: { computer: Computer; through: Account }) {
  return (
    <SettingsRow className="pc-row pc-account" data-part="account" icon={<ModelLogo agent={through.agent} />} label="No sign-in needed"
      description={<span className="pc-line">{`${AGENTS[through.agent].label} can use ${through.own!.name}. An account you sign in to on ${computer.name} shows here too.`}</span>} />
  )
}

function NoAccount({ computer }: { computer: Computer }) {
  const [through] = readyWithoutSignIn(useAccounts(), { machine: computer.id })
  const { line, agents } = noAccountView(computer, agentsShown(computer))
  if (through) return <NoSignInNeeded computer={computer} through={through} />
  return (
    <SettingsRow className="pc-row pc-account" data-part="account" icon={<Icon name="bot" size={16} />} label="No account found"
      description={(
        <>
          <span className="pc-line">{line}</span>
          {agents.map(({ id, help }) => <Helped key={id} help={help} computer={computer} agent={id} />)}
        </>
      )} />
  )
}

const WAITS: ReadonlySet<AgentAccount['state']> = new Set(['disconnected', 'changed'])

export function AllOn({ accounts }: { accounts: readonly AgentAccount[] }) {
  const factory = useStore(s => s.settings.features?.factory)
  if (!factory || factory.accountsOnSeen || accounts.some(account => WAITS.has(account.state))) return null
  return (
    <Banner className="pc-all-on" onDismiss={() => setIn('features', { factory: { ...factory, accountsOnSeen: true } })}>
      Every sign-in on your computers is on now, also ones you had disconnected. Disconnect any you don’t want used.
    </Banner>
  )
}

export function ComputerAccounts({ computer }: DetailProps) {
  const accounts = useStore(s => s.agentAccounts)
  const own = accounts?.filter(a => a.machine === computer.id && !notHereYet(computer, a.agent)) ?? []
  return (
    <>
      <DetailSection computer={computer} title="Accounts" description="Legan uses an account signed in here until you disconnect it. Legan doesn’t send the sign-in to its server.">
        {own.length > 0 && <AllOn accounts={accounts!} />}
        <SettingsCard flush>
          {own.length === 0
            ? <NoAccount computer={computer} />
            : AGENT_IDS.filter(id => agentsShown(computer).includes(id) || own.some(a => a.agent === id)).map(agent => <AccountRow key={`${computer.id} ${agent}`} computer={computer} agent={agent} stored={own.find(a => a.agent === agent) ?? null} />)}
        </SettingsCard>
      </DetailSection>
      <OwnSources computer={computer} />
    </>
  )
}
