import { useEffect, useState } from 'react'
import type { Computer, Hub } from '../../../../shared/index.ts'
import { Button, EmptyState, Icon, Inline, SettingsCard, SettingsPage, SettingsRow, SettingsSection, confirmDialog, toast } from '../../design-system/index.ts'
import { anyAgent, isWindows } from '../../lib/agent/computer.ts'
import { hubPlaces } from '../../lib/hubs/hubs.ts'
import { getState, useStore } from '../../lib/store.ts'
import { STOPPING, accountLine, callerRows, hubView, servesLegan, signInsOn, useLabel, type CallerAction, type CallerRow, type HubView, type Mark } from './hubFacts.ts'
import { newestOf } from './countsLater.ts'
import { failedText, hubCalls } from './hubCalls.ts'
import { addHubAccount } from './HubAccountDialog.tsx'
import { works } from './hubHeld.ts'
import { useSignIns } from './hubSignIns.tsx'
import { Guests } from './hubGuests.tsx'
import { HubMessage } from './hubMessage.tsx'
import { HubPower, useHubRequests, type Asking } from './hubPower.tsx'
import { BackToRouter, Command, State, UsedFor } from './hubParts.tsx'
import { GROUPINGS, HUB_WORDS, thisWeek, weekLine } from './hubTokens.ts'
import { Tokens, useCountsAfter, useHubWeek, type WeekRead } from './hubUsage.tsx'
import { UsedHubRow } from './hubUsed.tsx'
import { useMyComputers, useMyHubUses, useMyHubs } from './mine.ts'
import { ROUTER, hubPath } from './moved.ts'

const TRUST = 'Whoever controls this computer holds these accounts and can read every prompt sent through it. If this computer sleeps or is off, no computer that uses the hub has a model. Tailscale’s free plan is for non-commercial use only.'

function useMayHaveHub(asks: boolean): boolean {
  const [open, setOpen] = useState(false)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (!asks) return
    let here = true
    const again = () => setTries(n => n + 1)
    hubCalls.open().then(answer => { if (here) setOpen(answer) }, () => { if (here) window.addEventListener('online', again, { once: true }) })
    return () => {
      here = false
      window.removeEventListener('online', again)
    }
  }, [asks, tries])
  return open
}

function Setup({ computers }: { computers: readonly Computer[] }) {
  const [shown, setShown] = useState(false)
  return (
    <SettingsCard flush>
      <SettingsRow className="pc-row" label="One set of accounts for several computers" description="A hub keeps your AI accounts on one computer. It’s useful when you want several computers to use those accounts over Tailscale.">
        <Button size="sm" aria-expanded={shown} onClick={() => setShown(!shown)}>{shown ? 'Hide setup' : 'Show setup'}</Button>
      </SettingsRow>
      {shown && <SettingsRow className="pc-row" label="Run this on a Mac or Linux computer that stays on" description={TRUST} />}
      {shown && computers.filter(computer => !isWindows(computer)).map(({ id, name }) => (
        <SettingsRow key={id} className="pc-row" to={hubPath(id)} label={`Hub on ${name}`} description="Open it to turn it on from here."><Icon name="chevronRight" /></SettingsRow>
      ))}
      {shown && <Command name="Or in Terminal on that computer" args="on" />}
    </SettingsCard>
  )
}

const withRequests = ({ state, line }: HubView, { answer }: WeekRead): string => state === 'online' && answer?.week ? `${line} ${weekLine(answer.week)}`.trim() : line

const lastUse = ({ callers, guests = [] }: Hub): string => newestOf([...callers, ...guests].map(({ lastUsedAt }) => lastUsedAt))

function HubRow({ hub, view }: { hub: Hub; view: HubView }) {
  const { id, name, tone, label } = view
  const week = useHubWeek(id, thisWeek(), 'usage', `${useCountsAfter(lastUse(hub))}`)
  return <SettingsRow className="pc-row" to={hubPath(id)} label={`Hub on ${name}`} description={withRequests(view, week)}><State tone={tone} label={label} /><Icon name="chevronRight" /></SettingsRow>
}

export function HubHome() {
  const computers = useMyComputers()
  const hubs = useMyHubs()
  const uses = useMyHubUses()
  const accounts = useStore(s => s.agentAccounts)
  const mayHave = useMayHaveHub(!hubs.length && computers.length > 0)
  const starts = !hubs.length && mayHave && computers.length > 0
  if (!hubs.length && !uses.length && !starts) return null
  return (
    <SettingsSection className="s-section" title="Hub">
      {(hubs.length > 0 || uses.length > 0) && (
        <SettingsCard flush>
          {hubs.map(hub => <HubRow key={hub.id} hub={hub} view={hubView(hub, computers, undefined, signInsOn(hub, accounts))} />)}
          {uses.map(use => <UsedHubRow key={use.id} use={use} />)}
        </SettingsCard>
      )}
      {starts && <Setup computers={computers} />}
    </SettingsSection>
  )
}

type Press = { join: string | null; over: Hub | undefined }

const hubNow = (id: string): Hub | undefined => getState().hubs?.find(hub => hub.machine === id)

function CallerLine({ hub, name, row }: { hub: Hub; name: string; row: CallerRow }) {
  const [press, setPress] = useState<Press | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const going = !!press && (press.join === null || (press.over === hub && press.join !== row.join))
  const { machine } = row

  const use = async () => {
    setFailed(null)
    setPress({ join: null, over: hub })
    try {
      const join = await hubCalls.use(machine, hub.machine)
      setPress({ join, over: hubNow(hub.machine) })
    } catch (error) {
      setPress(null)
      setFailed(failedText(error, `Legan couldn’t connect ${row.name} to this hub. Try again.`))
    }
  }

  const cancel = async () => {
    setFailed(null)
    try {
      await hubCalls.stop(machine)
    } catch (error) {
      setFailed(failedText(error, 'Legan couldn’t cancel this. Try again.'))
    }
  }

  const stop = () => {
    setFailed(null)
    void confirmDialog({
      title: `Stop ${row.name} from using this hub?`, body: STOPPING, confirm: 'Stop using',
      onConfirm: async () => {
        try {
          await hubCalls.stop(machine)
        } catch (error) {
          throw new Error(failedText(error, `Legan couldn’t stop this, so ${row.name} still uses the hub. Try again.`), { cause: error })
        }
        toast('Computer stopped using the hub')
      },
    })
  }

  const does: Record<CallerAction, { words: string; run: () => void; joins?: boolean }> = {
    use: { words: useLabel(name), run: use, joins: true },
    again: { words: 'Try again', run: use, joins: true },
    cancel: { words: 'Cancel', run: cancel },
    stop: { words: 'Stop using', run: stop },
  }
  const actions: CallerAction[] = going ? ['cancel'] : row.actions
  const mark: Mark | null = going ? { tone: 'pending', label: 'Joining…' } : row.mark
  return (
    <SettingsRow className="pc-row" data-part={`caller:${machine}`} label={row.name} description={<>
      <span className="pc-line">{going ? 'Checking both computers with Tailscale.' : row.line}</span>
      {failed && <span className="pc-line pc-problem" role="alert">{failed}</span>}
    </>}>
      {mark && <State {...mark} live />}
      {actions.map((action, i) => {
        const { words, run, joins } = does[action]
        return <Button key={i} size="sm" disabledReason={going ? 'Joining…' : joins && !hub.on ? 'Turn the hub on first.' : undefined} aria-label={`${words}: ${row.name}`} onClick={run}>{words}</Button>
      })}
    </SettingsRow>
  )
}

function Callers({ hub, name }: { hub: Hub; name: string }) {
  const computers = useMyComputers()
  const hubs = useMyHubs()
  const rows = callerRows(hub, hubs, computers)
  return (
    <SettingsSection className="s-section" title="Computers" description={`Joining trusts Legan to name the right computer. Both computers must use the same Tailscale account. Legan sends work with ${anyAgent('hub')} through a hub, from a Mac or a Linux computer.`}>
      <SettingsCard flush>
        {rows.map(row => <CallerLine key={row.machine} hub={hub} name={name} row={row} />)}
        {!rows.length && <SettingsRow label="No other computer yet" description="Add another computer in Router, and it shows here." />}
      </SettingsCard>
    </SettingsSection>
  )
}

function Accounts({ hub, name, online }: { hub: Hub; name: string; online: boolean }) {
  const { signIns, rows, known } = useSignIns(hub)
  const none = !hub.accounts.length && !signIns.length
  return (
    <SettingsSection className="s-section" title="Accounts" actions={<Button size="sm" onClick={() => addHubAccount(hub.machine)}>Add account</Button>}>
      <SettingsCard flush>
        {rows}
        {hub.accounts.map(account => (
          <SettingsRow key={account.id} className="pc-row" label={account.label} description={accountLine(account)}>
            <State tone={account.on && online ? 'review' : 'neutral'} label={account.on ? 'On' : 'Off'} />
          </SettingsRow>
        ))}
        {none && known && <SettingsRow className="pc-row" label="No account yet" description={`Sign in to a Claude or ChatGPT subscription on ${name}, or add an API key or a model that runs there.`} />}
        {!none && !hub.accounts.some(servesLegan) && !signIns.some(works) && <SettingsRow className="pc-row" label={`No account for ${anyAgent('hub')}`} description="Legan can’t send work through this hub until you turn one on or add one." />}
      </SettingsCard>
    </SettingsSection>
  )
}

export function HubPage({ id }: { id: string }) {
  const computers = useMyComputers()
  const hub = useStore(s => s.hubs?.find(one => one.machine === id))
  const accounts = useStore(s => s.agentAccounts)
  const computer = computers.find(one => one.id === id)
  const asking = useHubRequests(id, `${hub?.on} ${computer?.status} ${computer?.runnerVersion}`)
  if (hub) return <HubDetail hub={hub} view={hubView(hub, computers, undefined, signInsOn(hub, accounts))} asking={asking} computer={computer} />
  if (computer && !isWindows(computer) && (asking.unread || (asking.answer !== null && asking.answer?.not !== 'not_open'))) return (
    <SettingsPage className="s-page" title={`Hub on ${computer.name}`} above={<BackToRouter />} aria-busy={!asking.answer && !asking.unread}
      description={asking.answer && <Inline gap={3} wrap><State tone="neutral" label="Off" /><span>No computer uses it.</span></Inline>}>
      {asking.answer !== undefined || asking.unread ? (
        <SettingsSection className="s-section" aria-label="Turn on the hub">
          <HubPower asking={asking} name={computer.name} computer={computer} hub={undefined} />
          <SettingsCard flush><SettingsRow className="pc-row" label="What goes through this computer" description={TRUST} /></SettingsCard>
        </SettingsSection>
      ) : null}
    </SettingsPage>
  )
  return (
    <SettingsPage className="s-page">
      <EmptyState title="Hub not found" text="It may be off, or its computer was removed." action={<Button to={ROUTER}>Back to Router</Button>} />
    </SettingsPage>
  )
}

function HubDetail({ hub, view, asking, computer }: { hub: Hub; view: HubView; asking: Asking; computer: Computer | undefined }) {
  const { id, name, state, tone, label } = view
  const current = thisWeek()
  const [unnamed, setUnnamed] = useState(0)
  const newest = `${unnamed} ${useCountsAfter(lastUse(hub))}`
  const now = useHubWeek(id, current, 'usage', newest)
  return (
    <SettingsPage className="s-page" title={`Hub on ${name}`} above={<BackToRouter />}
      description={<Inline gap={3} wrap><State tone={tone} label={label} /><span>{withRequests(view, now)}</span></Inline>}>
      <SettingsSection className="s-section" aria-label="What goes through this computer">
        <HubPower asking={asking} name={name} computer={computer} hub={hub} />
        {state === 'offline' && <SettingsCard flush>
          <SettingsRow className="pc-row" label={`Check ${name}`} description="Wake it, or start Legan on it again. While it sleeps or is off, no computer can use this hub." />
        </SettingsCard>}
        <SettingsCard flush>
          <SettingsRow className="pc-row" label="What goes through this computer" description={TRUST} />
          <SettingsRow className="pc-row" label="The hub’s log" description={`The log on ${name} names the computer or the teammate, the account and the result of each request to a model, never the prompt or a key. While the hub is on, it removes lines older than 30 days once a day.`} />
        </SettingsCard>
        <UsedFor hub={hub.machine} />
      </SettingsSection>
      <Callers hub={hub} name={name} />
      <Guests hub={hub} view={view} unnamed={() => setUnnamed(n => n + 1)} />
      <Accounts hub={hub} name={name} online={state === 'online'} />
      <HubMessage />
      <Tokens key={current} id={id} groupings={GROUPINGS} words={HUB_WORDS} current={current} now={now} newest={newest} description="This counts requests through this hub, also those from your own tools. Router’s tokens per job count Legan’s jobs only, so the two differ." />
    </SettingsPage>
  )
}
