import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import type { AgentId, AiKind, Computer, HeldState, HubAccount, HubHolds } from '../../../../shared/index.ts'
import { Button, Checkbox, CodeBlock, Dialog, Icon, ModelLogo, Select, openDialog, toast } from '../../design-system/index.ts'
import { AGENTS, setComputer } from '../../lib/agent/computer.ts'
import { leganCommand } from '../../lib/agent/fixes.ts'
import { WORK_ROWS } from '../../lib/defaultAgent/workRows.ts'
import { api } from '../../lib/remote/index.ts'
import { getState } from '../../lib/store.ts'
import { failedText } from './hubCalls.ts'
import { connect } from './hubConnect.ts'
import { SUBSCRIPTIONS, choiceOf, elsewhereText, kindsToAsk, mayAsk, questionOf, noteAnswer, signInsIn, subscriptionName, works, type SignIn } from './hubHeld.ts'
import { useHubHolds, type HoldsRead } from './hubHolds.ts'
import { StillWaiting } from './hubWaiting.tsx'
import { useMyComputers, useMyHubs } from './mine.ts'
import './hubAccount.css'

type Way = AgentId | 'key' | 'local'

const MOST_AT_ONCE = 4
const AT_ONCE = ['1', '2', '3', '4']

const Terminal = ({ args }: { args: string }) => <CodeBlock filename="Terminal" code={leganCommand(args)} showCopy />

const CONNECTS: Partial<Record<HeldState, (name: string) => string>> = {
  changed: name => `Another account is signed in on ${name} now. Press Connect if Legan may use it.`,
  disconnected: name => `You disconnected the account on ${name}, so Legan doesn’t use it, also after you sign in again. Press Connect to use it.`,
}

function Connect({ hub, name, signIn }: { hub: string; name: string; signIn: SignIn }) {
  const [busy, setBusy] = useState(false)
  const press = async () => {
    setBusy(true)
    await connect(hub, name, signIn)
    setBusy(false)
  }
  return (
    <>
      <p role="status">{CONNECTS[signIn.state]?.(name)}</p>
      <Button size="sm" kind="primary" loading={busy} onClick={press}>Connect</Button>
    </>
  )
}

function Subscription({ agent, computer, signIn }: { agent: AgentId; computer: Computer; signIn: SignIn | undefined }) {
  const { name } = computer
  const { label, install } = AGENTS[agent]
  const missing = computer.status === 'online' && !computer.agents.some(({ id }) => id === agent)
  const isIn = !!signIn && works(signIn)
  return (
    <>
      {missing && <>
        <h3>First, install {label} on {name}</h3>
        <p>Run this in Terminal there. Legan finds it on its own.</p>
        <CodeBlock filename="Terminal" code={install} showCopy />
      </>}
      <h3>{missing ? 'Then sign in there' : `Run this on ${name}`}</h3>
      <p>Your browser opens there and you sign in. Your sign-in stays on {name}, and Legan never gets it.</p>
      <Terminal args={`account login ${agent}`} />
      <p>{elsewhereText(agent, name)}</p>
      {isIn ? <p>{subscriptionName(agent)} is already signed in there. A computer holds one sign-in for {label}, so another account takes its place.</p>
        : signIn && CONNECTS[signIn.state] ? <Connect hub={computer.id} name={name} signIn={signIn} />
        : <StillWaiting name={name} computer={computer} />}
    </>
  )
}

function Own({ way, computer }: { way: 'key' | 'local'; computer: Computer }) {
  const { name } = computer
  return (
    <>
      <h3>Run this on {name}</h3>
      <p>{way === 'key' ? 'Enter the key there, never in Legan.' : 'Legan finds the models that run there.'}</p>
      <Terminal args={`hub add ${way}`} />
      <StillWaiting name={name} computer={computer} />
    </>
  )
}

const arrivals = (accounts: readonly SignIn[]): Set<string> => new Set(accounts.filter(works).map(({ source }) => source!))

function ListFailed({ failed, again }: { failed: string; again: () => void }) {
  return <><p role="alert" className="pc-problem">{failed}</p><Button size="sm" onClick={again}>Try again</Button></>
}

function Add({ computer, read: { holds, failed, again }, start, onArrived, onAdded, onClose }: { computer: Computer; read: HoldsRead; start: Way; onArrived: (account: SignIn) => void; onAdded: ((account: HubAccount) => void) | undefined; onClose: () => void }) {
  const { id, name } = computer
  const [way, setWay] = useState<Way>(start)
  const own = useMyHubs().find(({ machine }) => machine === id)?.accounts ?? []
  const signIns = holds && signInsIn(holds.accounts, new Set(own.map(account => account.id)))
  const [before, setBefore] = useState<{ sources: Set<string>; own: Set<string> } | null>(null)
  if (signIns && !before) setBefore({ sources: arrivals(signIns), own: new Set(own.map(account => account.id)) })
  const arrived = before && signIns?.find(account => works(account) && !before.sources.has(account.source!))
  const added = before && own.find(account => !before.own.has(account.id))
  const isHere = !!(arrived || added)
  const here = useEffectEvent(() => {
    if (arrived) return onArrived(arrived)
    toast(`${added!.label} is on the hub`)
    onAdded?.(added!)
    onClose()
  })
  useEffect(() => { if (isHere) here() }, [isHere])
  const ways: { id: Way; label: string; says: string; mark: ReactNode }[] = [
    ...SUBSCRIPTIONS.map(agent => ({ id: agent, label: `${subscriptionName(agent)} subscription`, says: `Works with ${AGENTS[agent].label}`, mark: <ModelLogo agent={agent} /> })),
    { id: 'key', label: 'API key', says: 'Your provider charges per use', mark: <Icon name="link" /> },
    { id: 'local', label: `Model on ${name}`, says: 'Runs on the hub itself', mark: <Icon name="server" /> },
  ]
  return (
    <div className="dialog-body">
      <div className="hub-add">
        <ul className="hub-add-ways" aria-label="Kinds of account">
          {ways.map(one => (
            <li key={one.id}>
              <Button kind="ghost" aria-pressed={one.id === way} onClick={() => setWay(one.id)}>
                <span className="hub-add-mark" aria-hidden="true">{one.mark}</span>
                <span><b>{one.label}</b><span>{one.says}</span></span>
              </Button>
            </li>
          ))}
        </ul>
        <div className="hub-add-how">
          {failed && <ListFailed failed={failed} again={again} />}
          {way === 'key' || way === 'local' ? <Own key={way} way={way} computer={computer} /> : <Subscription key={way} agent={way} computer={computer} signIn={signIns?.find(({ agent }) => agent === way)} />}
        </div>
      </div>
    </div>
  )
}

function Question({ computer, account, holds, arrived, today, onClose }: { computer: Computer; account: SignIn; holds: HubHolds; arrived: boolean; today: boolean; onClose: () => void }) {
  const question = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (arrived) question.current?.focus() }, [arrived])
  const { id, name, atOnce } = computer
  const computers = useMyComputers()
  const [offered] = useState(() => {
    const state = getState()
    return kindsToAsk(account, computer, { rows: WORK_ROWS.filter(({ shown }) => shown?.(state) ?? true), routes: state.computer.routes, computers, shares: holds.shares, today })
  })
  const [chosen, setChosen] = useState<ReadonlySet<AiKind>>(() => new Set(offered.filter(({ on }) => on).map(({ kind }) => kind)))
  const [jobs, setJobs] = useState(atOnce === undefined ? null : today ? atOnce : MOST_AT_ONCE)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const flip = (kind: AiKind, on: boolean) => setChosen(now => on ? new Set([...now, kind]) : new Set([...now].filter(one => one !== kind)))
  const say = questionOf(account, name, offered)

  const no = () => {
    if (!today) noteAnswer(id, account)
    onClose()
  }
  const yes = async () => {
    setFailed(null)
    setSaving(true)
    try {
      if (jobs !== null && jobs !== atOnce) await api().machines.setAtOnce(id, jobs)
    } catch (error) {
      setSaving(false)
      return setFailed(failedText(error, `Legan couldn’t change the jobs at once on ${name}, so nothing changed. Try again.`))
    }
    const before = new Set(today ? offered.filter(({ on }) => on).map(({ kind }) => kind) : [])
    setComputer({ routes: choiceOf(account, id, new Set([...chosen].filter(kind => !before.has(kind))), getState().computer.routes, new Set([...before].filter(kind => !chosen.has(kind)))) })
    noteAnswer(id, account)
    toast(today ? 'Saved for new work' : `New work uses ${account.name} on ${name}`)
    onClose()
  }

  return (
    <>
      <div className="dialog-body hub-ask">
        <p ref={question} tabIndex={-1} className="hub-ask-question">{say}</p>
        <ul aria-label="Work that uses this account">
          {offered.map(({ kind, label, note }) => (
            <li key={kind}>
              <Checkbox checked={chosen.has(kind)} label={label} aria-describedby={note ? `hub-ask-${kind}` : undefined} onChange={on => flip(kind, on)} />
              <span><b>{label}</b>{note && <span id={`hub-ask-${kind}`}>{note}</span>}</span>
            </li>
          ))}
        </ul>
        {jobs !== null && <div className="hub-ask-jobs">
          <span><b>Jobs at once on {name}</b><span>More jobs than this wait in line, oldest first.</span></span>
          <Select variant="field" align="end" value={String(jobs)} options={AT_ONCE} onChange={n => setJobs(Number(n))} ariaLabel={`Jobs at once on ${name}`} width={80} />
        </div>}
        <p>{elsewhereText(account.agent, name)}</p>
        <p>{today ? 'Work you untick goes back to your default.' : `To change this later, choose ${account.name} on this hub’s page, then Choose work.`}</p>
        {failed && <p role="alert" className="pc-problem">{failed}</p>}
      </div>
      <div className="dialog-foot">
        <Button onClick={no}>{today ? 'Cancel' : 'Not now'}</Button>
        <Button kind="primary" loading={saving} disabledReason={today || chosen.size ? undefined : 'Choose at least one kind of work.'} onClick={yes}>{today ? 'Save' : `Use ${account.name}`}</Button>
      </div>
    </>
  )
}

type Props = { hub: string; way?: Way | undefined; ask?: string | undefined; today?: boolean | undefined; onAdded?: ((account: HubAccount) => void) | undefined; onClose: () => void }

export function HubAccountDialog({ hub, way = SUBSCRIPTIONS[0] ?? 'key', ask, today = false, onAdded, onClose }: Props) {
  const computer = useMyComputers().find(({ id }) => id === hub)
  const read = useHubHolds(hub)
  const { holds, failed, again } = read
  const [source, setSource] = useState(ask ?? null)
  if (!computer) return null
  const account = source === null ? undefined : holds && signInsIn(holds.accounts, new Set()).find(one => one.source === source)
  const arrived = (account: SignIn) => {
    if (mayAsk(hub, account, getState().computer.routes)) return setSource(account.source)
    toast(`${account.name} is on the hub`)
    onClose()
  }
  const title = source === null ? 'Add an AI account' : today ? `Choose work for ${account?.name ?? 'this account'}` : account ? `${account.name} is on the hub` : 'AI account'
  return (
    <Dialog title={title} width={source === null ? 680 : 520} onClose={onClose}>
      {source === null
        ? <Add computer={computer} read={read} start={way} onArrived={arrived} onAdded={onAdded} onClose={onClose} />
        : holds && account ? <Question computer={computer} account={account} holds={holds} arrived={!ask} today={today} onClose={onClose} />
        : <div className="dialog-body hub-ask">{failed ? <ListFailed failed={failed} again={again} /> : <p role="status">{holds ? `This account is no longer on ${computer.name}.` : 'Loading…'}</p>}</div>}
    </Dialog>
  )
}

export const addHubAccount = (hub: string, way?: Way, onAdded?: (account: HubAccount) => void): void => openDialog(close => <HubAccountDialog hub={hub} way={way} onAdded={onAdded} onClose={close} />)

export const chooseWork = (hub: string, source: string): void => openDialog(close => <HubAccountDialog hub={hub} ask={source} today onClose={close} />)

export const askAboutAccount = (hub: string, source: string): void => openDialog(close => <HubAccountDialog hub={hub} ask={source} onClose={close} />)
