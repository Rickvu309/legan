import { useEffect, useState } from 'react'
import type { Computer, Hub } from '../../../../shared/index.ts'
import { Badge, Button, CodeBlock, EmptyState, Icon, Inline, SettingsCard, SettingsPage, SettingsRow, SettingsSection, confirmDialog, toast } from '../../design-system/index.ts'
import { leganCommand } from '../../lib/agent/fixes.ts'
import { hrefTo } from '../../lib/router.ts'
import { getState, useStore } from '../../lib/store.ts'
import { STOPPING, accountLine, callerRows, hubView, kindsUsing, servesLegan, useLabel, type CallerAction, type CallerRow, type HubView } from './hubFacts.ts'
import { failedText, hubCalls } from './hubCalls.ts'
import { GROUPINGS, HUB_WORDS, thisWeek, weekLine } from './hubTokens.ts'
import { Tokens, useHubWeek, type WeekRead } from './hubUsage.tsx'
import { ROUTER, hubPath } from './moved.ts'

const NO_COMPUTERS: Computer[] = []
const NO_HUBS: Hub[] = []

const TRUST = 'Whoever controls this computer holds these accounts and can read every prompt sent through it. If this computer sleeps or is off, no computer that uses the hub has a model. Tailscale’s free plan is for non-commercial use only.'

type Mark = NonNullable<CallerRow['mark']>

const State = ({ tone, label, live = false }: Mark & { live?: boolean }) => <span className="pc-state" role={live ? 'status' : undefined}><Badge dot tone={tone} />{label}</span>

const Command = ({ name, args }: { name: string; args: string }) => <div className="pc-terminal"><CodeBlock filename={name} code={leganCommand(`hub ${args}`)} showCopy /></div>

function useMayHaveHub(asks: boolean): boolean {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!asks) return
    let here = true
    hubCalls.open().then(answer => { if (here) setOpen(answer) }, () => {})
    return () => { here = false }
  }, [asks])
  return open
}

function Setup() {
  const [shown, setShown] = useState(false)
  return (
    <SettingsCard flush>
      <SettingsRow className="pc-row" label="One set of accounts for several computers" description="A hub keeps your AI accounts on one computer. It’s useful when you want several computers to use those accounts over Tailscale.">
        <Button size="sm" aria-expanded={shown} onClick={() => setShown(!shown)}>{shown ? 'Hide setup' : 'Show setup'}</Button>
      </SettingsRow>
      {shown && <SettingsRow className="pc-row" label="Run this on a Mac or Linux computer that stays on" description={TRUST} />}
      {shown && <Command name="Terminal" args="on" />}
    </SettingsCard>
  )
}

const withRequests = ({ state, line }: HubView, { answer }: WeekRead): string => state === 'online' && answer?.week ? `${line} ${weekLine(answer.week)}`.trim() : line

function HubRow({ view }: { view: HubView }) {
  const { id, name, tone, label } = view
  const week = useHubWeek(id, thisWeek())
  return <SettingsRow className="pc-row" to={hubPath(id)} label={`Hub on ${name}`} description={withRequests(view, week)}><State tone={tone} label={label} /><Icon name="chevronRight" /></SettingsRow>
}

export function HubHome() {
  const computers = useStore(s => s.computers) ?? NO_COMPUTERS
  const hubs = useStore(s => s.hubs) ?? NO_HUBS
  const open = useMayHaveHub(!hubs.length && computers.length > 0)
  if (!hubs.length && !(open && computers.length)) return null
  return (
    <SettingsSection className="s-section" title="Hub">
      {hubs.length ? (
        <SettingsCard flush>
          {hubs.map(hub => <HubRow key={hub.id} view={hubView(hub, computers)} />)}
        </SettingsCard>
      ) : <Setup />}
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
  const computers = useStore(s => s.computers) ?? NO_COMPUTERS
  const hubs = useStore(s => s.hubs) ?? NO_HUBS
  const rows = callerRows(hub, hubs, computers)
  return (
    <SettingsSection className="s-section" title="Computers" description="Joining trusts Legan to name the right computer. Both computers must use the same Tailscale account. Legan sends only Claude Code work through a hub, from a Mac or a Linux computer.">
      <SettingsCard flush>
        {rows.map(row => <CallerLine key={row.machine} hub={hub} name={name} row={row} />)}
        {!rows.length && <SettingsRow label="No other computer yet" description="Add another computer in Router, and it shows here." />}
      </SettingsCard>
    </SettingsSection>
  )
}

function UsedFor({ id }: { id: string }) {
  const kinds = useStore(s => kindsUsing(id, s.computer?.routes))
  return kinds && (
    <SettingsCard flush>
      <SettingsRow className="pc-row" to={ROUTER} label="What goes where" description={`Set to use this hub: ${kinds}.`}><Icon name="chevronRight" /></SettingsRow>
    </SettingsCard>
  )
}

function Accounts({ hub, name, online }: { hub: Hub; name: string; online: boolean }) {
  const [asked, setAsked] = useState(false)
  const none = !hub.accounts.length
  const adding = asked || none
  return (
    <SettingsSection className="s-section" title="Accounts" actions={!none && <Button size="sm" aria-expanded={asked} onClick={() => setAsked(!asked)}>{asked ? 'Hide commands' : 'Add account'}</Button>}>
      {!none && (
        <SettingsCard flush>
          {hub.accounts.map(account => (
            <SettingsRow key={account.id} className="pc-row" label={account.label} description={accountLine(account)}>
              <State tone={account.on && online ? 'review' : 'neutral'} label={account.on ? 'On' : 'Off'} />
            </SettingsRow>
          ))}
          {!hub.accounts.some(servesLegan) && <SettingsRow className="pc-row" label="No account for Claude Code" description="Legan can’t send work through this hub until you turn one on or add one." />}
        </SettingsCard>
      )}
      {adding && (
        <SettingsCard flush>
          <SettingsRow className="pc-row" label={none ? 'Add the first account' : `Open Terminal on ${name}`} description={none ? `Open Terminal on ${name}. Enter keys only there, never in Legan.` : 'Enter keys only there, never in Legan.'} />
          <Command name="API key" args="add key" />
          <Command name="Local model" args="add local" />
        </SettingsCard>
      )}
    </SettingsSection>
  )
}

export function HubPage({ id }: { id: string }) {
  const computers = useStore(s => s.computers) ?? NO_COMPUTERS
  const hub = useStore(s => s.hubs?.find(one => one.machine === id))
  if (hub) return <HubDetail hub={hub} view={hubView(hub, computers)} />
  return (
    <SettingsPage className="s-page">
      <EmptyState title="Hub not found" text="It may be off, or its computer was removed." action={<Button to={ROUTER}>Back to Router</Button>} />
    </SettingsPage>
  )
}

function HubDetail({ hub, view }: { hub: Hub; view: HubView }) {
  const { id, name, state, tone, label } = view
  const current = thisWeek()
  const now = useHubWeek(id, current)
  return (
    <SettingsPage className="s-page" title={`Hub on ${name}`} above={<a className="s-backlink" href={hrefTo(ROUTER)}><Icon name="back" style={{ width: 'var(--space-4)', height: 'var(--space-4)' }} />Router</a>}
      description={<Inline gap={3} wrap><State tone={tone} label={label} /><span>{withRequests(view, now)}</span></Inline>}>
      <SettingsSection className="s-section" aria-label="What goes through this computer">
        {state !== 'online' && <SettingsCard flush>
          {state === 'off' && <SettingsRow className="pc-row" label="Turn the hub back on" description={`Run this in Terminal on ${name}.`} />}
          {state === 'off' && <Command name="Terminal" args="on" />}
          {state === 'offline' && <SettingsRow className="pc-row" label={`Check ${name}`} description="Wake it, or start Legan on it again. While it sleeps or is off, no computer can use this hub." />}
        </SettingsCard>}
        <SettingsCard flush>
          <SettingsRow className="pc-row" label="What goes through this computer" description={TRUST} />
        </SettingsCard>
        <UsedFor id={id} />
      </SettingsSection>
      <Callers hub={hub} name={name} />
      <Accounts hub={hub} name={name} online={state === 'online'} />
      <Tokens key={current} id={id} groupings={GROUPINGS} words={HUB_WORDS} current={current} now={now} description="Every request through this hub is counted, also those from your own tools. Router’s tokens per job count Legan’s jobs only, so the two differ." />
    </SettingsPage>
  )
}
