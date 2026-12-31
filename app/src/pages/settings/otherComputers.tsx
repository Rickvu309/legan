import { useCallback, useEffect, useState } from 'react'
import type { Computer, Hub, OtherComputer, OtherComputers as Answer, OtherConnection, OtherReason } from '../../../../shared/index.ts'
import { useStore } from '../../lib/store.ts'
import { recentText } from '../../lib/when.ts'
import { Button, Icon, SettingsCard, SettingsRow, SettingsSection, toast } from '../../design-system/index.ts'
import { State, type DetailProps } from './computerList.tsx'
import { useDates } from './dates.ts'
import { allProved, failsNow, isProved } from './otherComputerChecks.ts'
import { otherComputerCalls } from './otherComputerCalls.ts'
import { failureOf } from './remoteChannels.ts'

const NONE: Computer[] = []
const ICON = 16
const AGAIN_MS = 1000
const PROVED_AGAIN_MS = 60_000

const factsOf = ({ id, name, status, pausedAt, proxy, runnerVersion }: Computer) => [id, name, status, pausedAt, proxy, runnerVersion]
const hubFactsOf = ({ machine, on, accounts, callers }: Hub, id: string) => [machine, on, accounts.map(account => [account.id, account.on]), callers.filter(caller => caller.machine === id).map(({ state, refusal }) => [state, refusal])]

function useOthers(id: string) {
  const computers = useStore(s => s.computers) ?? NONE
  const accounts = useStore(s => s.agentAccounts)
  const hubs = useStore(s => s.hubs)
  const changed = JSON.stringify([hubs?.map(hub => hubFactsOf(hub, id)), computers.map(factsOf), accounts?.map(account => [account.id, account.state])])
  const [answer, setAnswer] = useState<Answer | null | undefined>(undefined)
  const [failed, setFailed] = useState<unknown>(null)
  const [turn] = useState(() => ({ now: 0 }))
  const read = useCallback(async () => {
    const mine = ++turn.now
    await otherComputerCalls.read(id).then(next => {
      if (mine !== turn.now) return
      setAnswer(next)
      setFailed(null)
    }, error => { if (mine === turn.now) setFailed(error) })
  }, [id, turn])
  useEffect(() => {
    void read()
    return () => { turn.now++ }
  }, [read, changed, turn])
  const lines = answer ? [...answer.others, answer.hub ?? []].flat() : []
  const againMs = lines.some(line => line.connection?.check?.state === 'checking') ? AGAIN_MS : lines.some(isProved) ? PROVED_AGAIN_MS : null
  useEffect(() => {
    const look = () => { if (!document.hidden) void read() }
    const timer = againMs === null ? undefined : setInterval(look, againMs)
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [read, againMs])
  const hub = hubs?.find(one => one.callers.some(({ machine }) => machine === id))?.machine
  return { answer, failed, read, hub: computers.filter(computer => computer.id === hub), waiting: computers.filter(computer => computer.id !== id) }
}

const NOT_NOW = { tone: 'pending', label: 'Can’t be used' } as const
const NOT_KNOWN = { tone: 'neutral', label: 'Not known' } as const
const STATES: Partial<Record<OtherReason, { tone: 'pending' | 'neutral'; label: string }>> = {
  not_open: { tone: 'neutral', label: 'Not open yet' },
  offline: { tone: 'neutral', label: 'Can’t be used' },
  two_networks: { tone: 'neutral', label: 'May not work' },
  runner_outdated: NOT_KNOWN,
  not_reported: NOT_KNOWN,
  tailscale_unreadable: NOT_KNOWN,
  hub_waiting: { tone: 'neutral', label: 'Joining…' },
}

function StateOf({ reason, connection }: Pick<OtherComputer, 'reason' | 'connection'>) {
  if (reason === null && !failsNow(connection?.check)) return <State tone="review">Can be used</State>
  const { tone, label } = (reason && STATES[reason]) ?? NOT_NOW
  return <State tone={tone}>{label}</State>
}

function CheckOf({ mayCheck, text, check, target, onCheck }: OtherConnection & { target: string; onCheck: () => Promise<void> }) {
  const d = useDates()
  const [asking, setAsking] = useState(false)
  const busy = asking || check?.state === 'checking'
  const press = async () => {
    setAsking(true)
    await onCheck()
    setAsking(false)
  }
  return (
    <>
      <span className="pc-line" role="status">{check && <>{check.text}{check.at && ` Checked ${recentText(check.at) ?? d.when(check.at)}.`}</>}</span>
      {text && <span className="pc-line">{text}</span>}
      {mayCheck && <span className="pc-run"><Button size="sm" disabled={busy} aria-label={`Check connection to ${target}`} onClick={press}>{busy ? 'Checking…' : 'Check connection'}</Button></span>}
    </>
  )
}

function Line({ line: { name, seenAt, reason, text, warning, connection }, hub, onCheck }: { line: OtherComputer; hub: boolean; onCheck: () => Promise<void> }) {
  const d = useDates()
  const check = connection?.check
  const told = check?.state === 'fails' && (reason === null ? check.newest : check.text === text)
  return (
    <SettingsRow className="pc-detail" icon={<Icon name="computer" size={ICON} />} label={name}
      description={<>
        {!told && `${text} `}{warning && `${warning} `}{seenAt ? <time dateTime={seenAt} title={d.full(seenAt)}>Last heard from {recentText(seenAt) ?? d.when(seenAt)}.</time> : 'Never heard from.'}
        {connection && <CheckOf {...connection} target={hub ? `the hub on ${name}` : name} onCheck={onCheck} />}
      </>}>
      <StateOf reason={reason} connection={connection} />
    </SettingsRow>
  )
}

const BLIND = 'Legan can’t see a firewall or a rule in Tailscale that blocks the way until you check the connection.'

type ReachProps = { title: string; description: string; couldNot: string; lines: readonly OtherComputer[] | undefined; waiting: readonly Computer[]; failed: unknown; read: () => Promise<void>; id: string; hub: boolean }

function Reach({ title, description, couldNot, lines, waiting, failed, read, id, hub }: ReachProps) {
  const check = async (holder: string) => {
    try {
      await otherComputerCalls.check(id, holder, hub ? 'hub' : 'accounts')
    } catch (error) {
      toast(failureOf(error)?.message ?? 'Couldn’t check it. Try again.', { tone: 'error' })
    }
    await read()
  }
  if (!(lines ?? waiting).length) return null
  return (
    <SettingsSection className="s-section" title={title} aria-busy={!lines && !failed} description={allProved(lines) ? description : `${description} ${BLIND}`}>
      <SettingsCard flush>
        {failed ? (
          <SettingsRow label={couldNot} description={failureOf(failed)?.message}><Button onClick={read}>Try again</Button></SettingsRow>
        ) : lines ? lines.map(line => <Line key={line.id} line={line} hub={hub} onCheck={() => check(line.id)} />)
          : waiting.map(({ id, name }) => <SettingsRow key={id} className="pc-detail" icon={<Icon name="computer" size={ICON} />} label={name} description="Checking…" />)}
      </SettingsCard>
    </SettingsSection>
  )
}

function Others({ computer, builds }: DetailProps & { builds: boolean }) {
  const { answer, failed, read, hub, waiting } = useOthers(computer.id)
  if (answer === null) return null
  const shared = { failed, read, id: computer.id }
  return (
    <>
      <Reach {...shared} hub title="The hub it uses" couldNot="Couldn’t check the hub" description={`Whether ${computer.name} can use it, from what both computers last reported.`} lines={answer && (answer.hub ? [answer.hub] : [])} waiting={hub} />
      {builds && <Reach {...shared} hub={false} title="Accounts on your other computers" couldNot="Couldn’t check your other computers" description={`Whether a build on ${computer.name} can use them, from what each computer last reported.`} lines={answer?.others} waiting={waiting} />}
    </>
  )
}

export const OtherComputers = ({ computer }: DetailProps) => <Others key={computer.id} computer={computer} builds />

export const HubReach = ({ computer }: DetailProps) => <Others key={computer.id} computer={computer} builds={false} />

export function HubReachOf({ id }: { id: string }) {
  const computer = useStore(s => s.computers?.find(one => one.id === id))
  return computer && <HubReach computer={computer} />
}
