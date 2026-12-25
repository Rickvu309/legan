import { useCallback, useEffect, useState } from 'react'
import type { Computer, Hub, OtherComputer, OtherComputers as Answer, OtherReason } from '../../../../shared/index.ts'
import { useStore } from '../../lib/store.ts'
import { recentText } from '../../lib/when.ts'
import { Button, Icon, SettingsCard, SettingsRow, SettingsSection } from '../../design-system/index.ts'
import { State, type DetailProps } from './computerList.tsx'
import { useDates } from './dates.ts'
import { otherComputerCalls } from './otherComputerCalls.ts'
import { failureOf } from './remoteChannels.ts'

const NONE: Computer[] = []
const ICON = 16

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
  const read = useCallback(() => {
    const mine = ++turn.now
    otherComputerCalls.read(id).then(next => {
      if (mine !== turn.now) return
      setAnswer(next)
      setFailed(null)
    }, error => { if (mine === turn.now) setFailed(error) })
  }, [id, turn])
  useEffect(() => {
    read()
    return () => { turn.now++ }
  }, [read, changed, turn])
  useEffect(() => {
    window.addEventListener('focus', read)
    return () => window.removeEventListener('focus', read)
  }, [read])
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

function StateOf({ reason }: Pick<OtherComputer, 'reason'>) {
  if (reason === null) return <State tone="review">Can be used</State>
  const { tone, label } = STATES[reason] ?? NOT_NOW
  return <State tone={tone}>{label}</State>
}

function Line({ name, seenAt, reason, text, warning }: OtherComputer) {
  const d = useDates()
  return (
    <SettingsRow className="pc-detail" icon={<Icon name="computer" size={ICON} />} label={name}
      description={<>{text} {warning && `${warning} `}{seenAt ? <time dateTime={seenAt} title={d.full(seenAt)}>Last heard from {recentText(seenAt) ?? d.when(seenAt)}.</time> : 'Never heard from.'}</>}>
      <StateOf reason={reason} />
    </SettingsRow>
  )
}

const BLIND = 'Legan can’t see a firewall or a rule in Tailscale that blocks the way.'

type ReachProps = { title: string; description: string; couldNot: string; lines: readonly OtherComputer[] | undefined; waiting: readonly Computer[]; failed: unknown; read: () => void }

function Reach({ title, description, couldNot, lines, waiting, failed, read }: ReachProps) {
  if (!(lines ?? waiting).length) return null
  return (
    <SettingsSection className="s-section" title={title} aria-busy={!lines && !failed} description={`${description} ${BLIND}`}>
      <SettingsCard flush>
        {failed ? (
          <SettingsRow label={couldNot} description={failureOf(failed)?.message}><Button onClick={read}>Try again</Button></SettingsRow>
        ) : lines ? lines.map(line => <Line key={line.id} {...line} />)
          : waiting.map(({ id, name }) => <SettingsRow key={id} className="pc-detail" icon={<Icon name="computer" size={ICON} />} label={name} description="Checking…" />)}
      </SettingsCard>
    </SettingsSection>
  )
}

function Others({ computer, builds }: DetailProps & { builds: boolean }) {
  const { answer, failed, read, hub, waiting } = useOthers(computer.id)
  if (answer === null) return null
  const shared = { failed, read }
  return (
    <>
      <Reach {...shared} title="The hub it uses" couldNot="Couldn’t check the hub" description={`Whether ${computer.name} can use it, from what both computers last reported.`} lines={answer && (answer.hub ? [answer.hub] : [])} waiting={hub} />
      {builds && <Reach {...shared} title="Accounts on your other computers" couldNot="Couldn’t check your other computers" description={`Whether a build on ${computer.name} can use them, from what each computer last reported.`} lines={answer?.others} waiting={waiting} />}
    </>
  )
}

export const OtherComputers = ({ computer }: DetailProps) => <Others key={computer.id} computer={computer} builds />

export const HubReach = ({ computer }: DetailProps) => <Others key={computer.id} computer={computer} builds={false} />
