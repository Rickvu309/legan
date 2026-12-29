import { useEffect, useState } from 'react'
import type { AgentAccount, AgentId, Computer, PlansLeft } from '../../../../shared/index.ts'
import { namesApart, readyWithoutSignIn, useAccounts } from '../../lib/accounts/accounts.ts'
import { useStore } from '../../lib/store.ts'
import { AGENTS, anyAgent } from '../../lib/agent/computer.ts'
import { leganCommand } from '../../lib/agent/fixes.ts'
import { useTime } from '../../lib/presentation.ts'
import { Button, CodeBlock, SettingsCard, SettingsRow, SettingsSection } from '../../design-system/index.ts'
import { accountView, keyExpired, noAccountView, sourcesOf, type Source } from '../../lib/accounts/accountStates.ts'
import { AllOn, useAccountChoice } from './accounts.tsx'
import { State } from './computerList.tsx'
import { agentsShown, asksSignIn, commandsByItself, commandsFor, problemOf } from './computerFacts.ts'
import { RowMenu } from './kit.tsx'
import { hasPlan, leftLines, planCalls } from './planLeft.ts'
import './computer.css'

function usePlansLeft(accounts: readonly AgentAccount[]): PlansLeft | null {
  const [left, setLeft] = useState<PlansLeft | null>(null)
  const checked = accounts.map(account => account.checkedAt).join()
  useEffect(() => {
    let live = true
    const read = () => { if (document.visibilityState === 'visible') planCalls.left().then(answer => { if (live) setLeft(answer) }, () => {}) }
    read()
    document.addEventListener('visibilitychange', read)
    return () => { live = false; document.removeEventListener('visibilitychange', read) }
  }, [checked])
  return left
}

function SourceRow({ source, choice, left }: { source: Source; choice: ReturnType<typeof useAccountChoice>; left: PlansLeft | null }) {
  const time = useTime()
  const names = namesApart(useStore(s => s.computers) ?? [])
  const nameOf = ({ id, name }: Computer) => names.get(id) ?? name
  const { agent, label, lines, state, tone, connect, connectHere, disconnect } = source
  const said = source.situation !== 'disconnected' && source.held.some(({ account }) => hasPlan(account)) ? [...lines, ...leftLines(left, source.source).map(time)] : lines
  const items = [
    ...connectHere.map(held => ({ id: `connect:${held.account.id}`, label: `Connect on ${nameOf(held.computer)}`, icon: 'check', onSelect: () => choice.connect(held) })),
    ...(disconnect.length === 1 ? [{ id: 'disconnect', label: 'Disconnect account', icon: 'close', danger: true, onSelect: () => choice.disconnect(disconnect[0]!) }] : []),
    ...(disconnect.length > 1 ? [{ id: 'disconnect', label: 'Disconnect account', icon: 'close', danger: true, submenu: disconnect.map(held => ({ id: held.account.id, label: nameOf(held.computer), onSelect: () => choice.disconnect(held) })) }] : []),
  ]
  return (
    <SettingsRow className="pc-row" data-part={`source:${agent}`} label={label} description={said.map(line => <span key={line} className="pc-line">{line}</span>)}>
      <State tone={tone}>{state}</State>
      {connect && <Button size="sm" loading={choice.busy} onClick={() => choice.connect(connect)} aria-label={`Connect ${label} on ${nameOf(connect.computer)}`}>Connect</Button>}
      {items.length > 0 && <RowMenu label={`Actions for the ${label} account`} items={items} />}
    </SettingsRow>
  )
}

const installedOn = (computer: Computer) => agentsShown(computer).filter(id => problemOf(computer, id) !== 'missing')

const outOfDate = (computer: Computer, accounts: readonly AgentAccount[]): string | null => {
  if (accounts.some(account => account.machine === computer.id)) return null
  const { line, agents } = noAccountView({ ...computer, status: 'online' }, agentsShown(computer))
  return agents.length ? null : line
}

function SignIn({ computer, agents, accounts, title }: { computer: Computer; agents: readonly AgentId[]; accounts: readonly AgentAccount[]; title: string }) {
  const old = outOfDate(computer, accounts)
  if (old) return <SettingsCard flush><SettingsRow className="pc-row" label={computer.name} description={old} /></SettingsCard>
  return (
    <SettingsCard flush>
      <SettingsRow className="pc-row" label={title}
        description={agents.length ? `Open Terminal on ${computer.name} and run the command for your program.` : `Install ${anyAgent(computer)} on ${computer.name} first.`} />
      {agents.map(id => <div key={id} className="pc-terminal"><CodeBlock filename={AGENTS[id].label} code={leganCommand(`account login ${id}`, computer.os)} showCopy /></div>)}
    </SettingsCard>
  )
}

export function MySources() {
  const computers = useStore(s => s.computers) ?? []
  const accounts = useStore(s => s.agentAccounts) ?? []
  const choice = useAccountChoice()
  const left = usePlansLeft(accounts)
  const [asked, setAsked] = useState(false)
  const sources = sourcesOf(computers, accounts.map(choice.current))
  const signedOut = asksSignIn(sources)
  const seen = computers.filter(computer => computer.lastSeenAt && !(installedOn(computer).length && installedOn(computer).every(id => keyExpired(accounts, computer, id))))
  const online = seen.filter(computer => computer.status === 'online')
  const list = useAccounts()
  const ownReady = readyWithoutSignIn(list).length > 0
  const lost = ownReady ? null : list.find(one => one.lost)?.lost
  const allOf = (list: readonly Computer[]) => list.map(computer => ({ computer, agents: commandsFor(computer, accounts) }))
  const opens = online.flatMap(computer => { const agents = commandsByItself(computer, accounts); return agents ? [{ computer, agents }] : [] })
  const unfolded = signedOut && opens.length > 0 && !ownReady && !lost
  const holdsMore = !unfolded || allOf(online).flatMap(one => one.agents).length > opens.flatMap(one => one.agents).length
  const signsIn = holdsMore && asked ? allOf(seen) : unfolded ? opens : []
  const checking = ownReady || lost ? undefined : online.find(computer => !commandsByItself(computer, accounts))
  const byItself = checking && accountView(checking, commandsFor(checking, accounts)[0]!, null).byItself
  return (
    <SettingsSection className="s-section" title="My AI" actions={holdsMore && seen.length > 0 && (
      <Button ref={choice.control} size="sm" aria-expanded={asked} onClick={() => setAsked(!asked)}>{asked ? 'Hide commands' : 'Sign-in commands'}</Button>
    )}>
      {sources.length > 0 && <AllOn accounts={accounts} />}
      {sources.length > 0 && <SettingsCard flush>{sources.map(source => <SourceRow key={source.key} source={source} choice={choice} left={left} />)}</SettingsCard>}
      {!sources.length && !signsIn.length && <SettingsCard flush><SettingsRow label={byItself ? 'Account not known yet' : 'No account found'} description={ownReady ? 'Legan can still work through a hub or an AI address that is ready.' : lost ? `${lost.title}. ${lost.text}` : byItself ?? 'Your sign-ins show here once a computer is online.'} /></SettingsCard>}
      {signsIn.map(({ computer, agents }) => <SignIn key={computer.id} computer={computer} agents={agents} accounts={accounts} title={signedOut && signsIn.length === 1 ? 'Choose a program' : computer.name} />)}
    </SettingsSection>
  )
}
