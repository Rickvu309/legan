import { useCallback, useEffect, useState } from 'react'
import type { Computer, OtherComputer, OtherComputers as Answer, OtherReason } from '../../../../shared/index.ts'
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

function useOthers(id: string) {
  const computers = useStore(s => s.computers) ?? NONE
  const accounts = useStore(s => s.agentAccounts)
  const changed = JSON.stringify([computers.map(factsOf), accounts?.map(account => [account.id, account.state])])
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
  return { answer, failed, read, waiting: computers.filter(computer => computer.id !== id) }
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
      description={<>{text} {warning && `${warning} `}{seenAt ? <time dateTime={seenAt} title={d.full(seenAt)}>Last reported {recentText(seenAt) ?? d.when(seenAt)}.</time> : 'Never reported.'}</>}>
      <StateOf reason={reason} />
    </SettingsRow>
  )
}

function Others({ computer }: DetailProps) {
  const { answer, failed, read, waiting } = useOthers(computer.id)
  if (answer === null || (answer ? !answer.others.length : !waiting.length)) return null
  return (
    <SettingsSection className="s-section" title="Accounts on your other computers" aria-busy={answer === undefined && !failed}
      description={`Whether a build on ${computer.name} can use them, from what each computer last reported. Legan can’t see a firewall or a rule in Tailscale that blocks the way.`}>
      <SettingsCard flush>
        {failed ? (
          <SettingsRow label="Couldn’t check your other computers" description={failureOf(failed)?.message}><Button onClick={read}>Try again</Button></SettingsRow>
        ) : answer ? answer.others.map(other => <Line key={other.id} {...other} />)
          : waiting.map(({ id, name }) => <SettingsRow key={id} className="pc-detail" icon={<Icon name="computer" size={ICON} />} label={name} description="Checking…" />)}
      </SettingsCard>
    </SettingsSection>
  )
}

export const OtherComputers = ({ computer }: DetailProps) => <Others key={computer.id} computer={computer} />
