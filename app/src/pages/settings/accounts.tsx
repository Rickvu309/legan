import { use, useEffect, useRef, useState } from 'react'
import type { AgentAccount, AgentId, Computer } from '../../../../shared/index.ts'
import { useStore } from '../../lib/store.ts'
import { api } from '../../lib/remote/index.ts'
import type { ApiError } from '../../lib/remote/index.ts'
import { AGENTS, AGENT_IDS } from '../../lib/agent/computer.ts'
import { leganCommand } from '../../lib/agent/fixes.ts'
import { Button, Icon, ModelLogo, SettingsCard, SettingsRow, toast } from '../../design-system/index.ts'
import { RowMenu, confirmDialog } from './kit.tsx'
import { CopyChip, DetailSection, State, readiness, type DetailProps } from './computerList.tsx'
import { accountView, connectRefusal, disconnectRefusal, noAccountView, type Help } from './accountStates.ts'
import { ComputersPlace } from './computerFacts.ts'
import './computer.css'

type Answered = { over: AgentAccount; now: AgentAccount | null }

function Helped({ help, computer, agent }: { help: Help; computer: Computer; agent: AgentId }) {
  if (help === 'sign_in') return <span className="pc-run"><CopyChip text={leganCommand(`account login ${agent}`, computer.os)} /></span>
  if (help === 'fix_agent') return <span className="pc-line">{readiness(computer, agent).text}</span>
  return null
}

function useKeptFocus() {
  const control = useRef<HTMLElement>(null)
  const [acted, setActed] = useState(0)
  useEffect(() => {
    if (acted && document.activeElement === document.body) control.current?.focus({ preventScroll: true })
  }, [acted])
  return { control, keepFocus: () => setActed(n => n + 1) }
}

function AccountRow({ computer, agent, stored }: { computer: Computer; agent: AgentId; stored: AgentAccount | null }) {
  const [answered, setAnswered] = useState<Answered | null>(null)
  const [busy, setBusy] = useState(false)
  const { control, keepFocus } = useKeptFocus()
  const { label } = AGENTS[agent]
  const account = answered && answered.over === stored ? answered.now : stored
  const { router } = use(ComputersPlace)
  const view = accountView(computer, agent, account)

  const connect = async () => {
    if (!account || !stored) return
    setBusy(true)
    try {
      const now = await api().machines.connectAccount(computer.id, { agent, method: account.method, label: account.label, person: account.person ?? null })
      setAnswered({ over: stored, now })
      toast(`${label} account connected`)
    } catch (error) {
      toast(connectRefusal(error as ApiError, computer.name), { tone: 'error' })
    }
    setBusy(false)
    keepFocus()
  }

  const disconnect = async () => {
    if (!account || !stored) return
    const done = await confirmDialog({
      title: `Disconnect ${label} on ${computer.name}?`, danger: true, confirm: 'Disconnect account',
      body: router ? `Work that uses this account stops, and Legan starts nothing new with it. ${label} stays signed in on ${computer.name}.` : `No new build can use this account, and one that is running stops. ${label} stays signed in on the computer.`,
      onConfirm: async () => {
        try {
          await api().machines.disconnectAccount(computer.id, account.id)
        } catch (error) {
          if ((error as ApiError).status !== 404) throw new Error(disconnectRefusal(error as ApiError), { cause: error })
        }
        setAnswered({ over: stored, now: account.state === 'signed_out' ? null : { ...account, state: 'disconnected', connectedAt: null } })
        toast(`${label} account disconnected`)
      },
    })
    if (done) keepFocus()
  }

  if (router && !account) return (
    <SettingsRow label={label} description={<>Sign in on {computer.name}.<Helped help="sign_in" computer={computer} agent={agent} /></>}>
      <State tone="neutral">Signed out</State>
    </SettingsRow>
  )
  const controls = (
    <>
      {view.action === 'connect' && <Button ref={control} size="sm" loading={busy} onClick={connect} aria-label={`Connect ${label}`}>Connect</Button>}
      {view.action === 'disconnect' && (
        <RowMenu ref={control} label={`Actions for the ${label} account`} items={[
          { id: 'disconnect', label: 'Disconnect account', icon: 'close', danger: true, onSelect: disconnect },
        ]} />
      )}
    </>
  )
  if (router && account) {
    const who = account.method === 'api_key' ? `Custom address: ${account.label}` : account.label
    return (
      <SettingsRow label={label} description={<span className="pc-line">{account.state === 'changed' ? `Now signed in as ${who}. Connect it if Legan may use it.` : who}</span>}>
        <State tone={view.tone}>{account.state === 'disconnected' ? 'Disconnected' : view.state}</State>
        {controls}
      </SettingsRow>
    )
  }
  return (
    <SettingsRow className="pc-row pc-account" data-part={`account:${agent}`} icon={<ModelLogo agent={agent} />} label={view.plan ? `${label} ${view.plan}` : label}
      description={(view.lines.length > 0 || view.help) && (
        <>
          {view.lines.map(line => <span key={line} className="pc-line">{line}</span>)}
          <Helped help={view.help} computer={computer} agent={agent} />
        </>
      )}>
      <State tone={view.tone}>{view.state}</State>
      {controls}
    </SettingsRow>
  )
}

function NoAccount({ computer }: { computer: Computer }) {
  const { line, agents } = noAccountView(computer, AGENT_IDS)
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

export function ComputerAccounts({ computer }: DetailProps) {
  const { router } = use(ComputersPlace)
  const accounts = useStore(s => s.agentAccounts)
  const own = accounts?.filter(a => a.machine === computer.id) ?? []
  return (
    <DetailSection computer={computer} title="Accounts" description={router ? `Legan uses an account signed in on ${computer.name} until you disconnect it. The sign-in stays on ${computer.name}.` : 'Work orders use an account only after you connect it. The sign-in stays on this computer.'}>
      <SettingsCard flush>
        {own.length === 0
          ? <NoAccount computer={computer} />
          : AGENT_IDS.map(agent => <AccountRow key={`${computer.id} ${agent}`} computer={computer} agent={agent} stored={own.find(a => a.agent === agent) ?? null} />)}
      </SettingsCard>
    </DetailSection>
  )
}
