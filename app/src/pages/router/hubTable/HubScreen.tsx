import { useLayoutEffect, useState, type ComponentProps, type ReactNode } from 'react'
import type { Computer, Hub } from '../../../../../shared/index.ts'
import { ActionMenu, Button, CodeBlock, Dialog, EmptyState, openDialog } from '../../../design-system/index.ts'
import { leganCommand } from '../../../lib/agent/fixes.ts'
import { factoryOn } from '../../../lib/available.ts'
import { useTime } from '../../../lib/presentation.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { addHubAccount } from '../HubAccountDialog.tsx'
import { newestOf } from '../countsLater.ts'
import { hubView } from '../hubFacts.ts'
import { useHubHolds } from '../hubHolds.ts'
import { thisWeek } from '../hubTokens.ts'
import { useCountsAfter, useHubWeek } from '../hubUsage.tsx'
import { useMayHaveHub } from '../mayHave.ts'
import { useMyComputers, useMyHubs } from '../mine.ts'
import { ROUTER, hubDetailsPath, hubPath } from '../moved.ts'
import { AccountsDialog, ComputersDialog } from './HubMore.tsx'
import { DayPart, JobsPart, StaysPart } from './HubParts.tsx'
import { Choosing, Intro, SetupParts, SigningIn } from './HubSetup.tsx'
import { HubTable, placesFor, type TableDoes } from './HubTable.tsx'
import { Dot } from './HubThings.tsx'
import { useJoining } from './joining.ts'
import { useHours, useNow, useOnTimes, useSignInEnd, useWeeks } from './live.ts'
import { useRoom } from './room.ts'
import { standingOf, staysOf } from './stays.ts'
import { choicesOf, heldOn, readyLine, shortName, tableOf, usedByAccount, type Used } from './tableFacts.ts'
import type { Room } from './tableLayout.ts'
import { flowsOf, isSettingUp, isUsed, limitNews, withWork, workOn, type Flow } from './workNow.ts'
import './hubTable.css'

type MenuItem = Extract<ComponentProps<typeof ActionMenu>['items'], readonly unknown[]>[number]

const NONE: never[] = []
const PHONE = '(max-width: 719px)'

function TurnOnDialog({ name, onClose }: { name: string; onClose: () => void }) {
  return (
    <Dialog title="Turn the hub back on" onClose={onClose}>
      <div className="dialog-body hubt-turn-on">
        <p>Run this in Terminal on {name}. This page goes on by itself.</p>
        <CodeBlock filename="Terminal" code={leganCommand('hub on')} showCopy />
      </div>
    </Dialog>
  )
}

const turnOn = (name: string): void => openDialog(close => <TurnOnDialog name={name} onClose={close} />)

function useWork(hub: Hub, now: Date) {
  const agentAccounts = useStore(s => s.agentAccounts) ?? NONE
  const runs = useStore(s => s.agentRuns) ?? NONE
  const sessions = useStore(s => s.agentSessions) ?? NONE
  const factory = useStore(factoryOn)
  const computers = useMyComputers()
  const read = useHubHolds(hub.machine)
  const held = heldOn(hub, read.holds, agentAccounts)
  return { held, read, work: workOn({ hub, held, runs, sessions, computers, factory, now }) }
}

function useUsedThisWeek(id: string, newest: string): Record<string, Used> {
  const { answer } = useHubWeek(id, thisWeek(), 'usage', newest)
  return answer?.week ? usedByAccount(answer.week) : {}
}

const lastUse = ({ callers, guests = [] }: Hub): string => newestOf([...callers, ...guests].map(({ lastUsedAt }) => lastUsedAt))

function News({ text, children }: { text: string; children?: ReactNode }) {
  return <div className="hubt-news" role="status"><p>{text}</p>{children}</div>
}

function Running({ hub, room }: { hub: Hub; room: Room }) {
  const now = useNow()
  const time = useTime()
  const computers = useMyComputers()
  const hubs = useMyHubs()
  const { held, read, work } = useWork(hub, now)
  const { going, failed, bringIn } = useJoining(hub)
  const [open, setOpen] = useState<'computers' | 'accounts' | null>(null)
  const [lit, setLit] = useState<Flow | null>(null)
  const [settingUp, setSettingUp] = useState(false)
  const view = hubView(hub, computers, now)
  const { id, name, state } = view
  const holder = computers.find(computer => computer.id === id)
  const newest = `${useCountsAfter(lastUse(hub))}`
  const { answer: times } = useOnTimes(id, state)
  const { answer: signIn } = useSignInEnd(id, `${state} ${holder?.runnerVersion}`)
  const hours = useHours(id, `${newest} ${now.toDateString()}`)
  const used = useUsedThisWeek(id, newest)

  const unread = read.failed ? 'Couldn’t check it' : read.known ? undefined : 'Checking…'
  const { on, title, status, more, since, text } = standingOf(view, times, holder?.lastSeenAt ?? null, work.waiting.filter(({ forHub }) => forHub).length, now)
  const table = withWork(tableOf({ hub, hubs, computers, held, used, unread, going, failed, now }), work, since)
  const unfinished = on && isSettingUp(table, isUsed(hub, work))
  if (unfinished && read.holds !== null && !settingUp) setSettingUp(true)
  const setup = unfinished || (on && settingUp)
  const ready = setup && !unfinished ? readyLine(table) ?? `The hub on ${shortName(name)} is ready.` : null
  const limit = on && !setup && !read.failed ? limitNews(table, held, now) : null
  const unreadNews = on && !ready ? read.failed : null
  const news = !!(ready ?? unreadNews ?? limit ?? text)
  const { layout } = placesFor(table, room, news)
  const start = (machine: string) => { void bringIn(machine) }
  const does: TableDoes = { act: ({ id: machine }) => start(machine), blocked: hub.on ? undefined : 'Turn the hub on first.', more: setOpen, add: () => addHubAccount(id) }
  return (
    <>
      <div className="hubt-top" data-small={layout.small || undefined} data-off={!on || undefined}>
        <Intro title={title} width={layout.intro}>
          <p className="hubt-status"><span role="status"><Dot tone={on ? 'review' : 'pending'}>{time(status)}</Dot></span>{more && <span>{more}</span>}</p>
          {ready && <News text={ready}><Button kind="primary" onClick={() => setSettingUp(false)}>Open the hub</Button></News>}
          {unreadNews && <News text={unreadNews}><Button onClick={read.again}>Try again</Button></News>}
          {limit && <News text={time(limit.text)}><Button to={hubDetailsPath(id, 'accounts')}>See the limits of {shortName(limit.name)}</Button></News>}
          {text && <News text={text}>{state === 'off' && <Button onClick={() => turnOn(name)}>Turn the hub on</Button>}</News>}
        </Intro>
        <HubTable table={table} room={room} news={news} on={on} does={does} flows={on ? flowsOf(work) : NONE} lit={lit} onLit={setLit} />
      </div>
      {setup ? <SetupParts table={table} does={does} bringIn={start} /> : (
        <div className="hubt-parts">
          <JobsPart work={work} on={on} onLit={setLit} />
          <DayPart hours={hours} times={times} on={on} now={now} holder={holder} />
          <StaysPart id={id} name={name} stays={staysOf(name, times, signIn, now)} />
        </div>
      )}
      {open === 'computers' && <ComputersDialog table={table} does={does} onClose={() => setOpen(null)} />}
      {open === 'accounts' && <AccountsDialog table={table} onAdd={() => { setOpen(null); does.add() }} onClose={() => setOpen(null)} />}
    </>
  )
}

function ChoosingByWeek({ computers, room }: { computers: readonly Computer[]; room: Room }) {
  const [now] = useState(() => new Date())
  const weeks = useWeeks(computers.map(({ id }) => id))
  if (!weeks) return <div aria-busy="true" />
  return <Choosing choices={choicesOf(computers, weeks, {}, now)} room={room} />
}

const NotFound = () => <EmptyState title="Hub not found" text="It may be off, or its computer was removed." action={<Button to={ROUTER}>Back to Router</Button>} />

function Phase({ id, room }: { id: string | undefined; room: Room }) {
  const computers = useMyComputers()
  const hubs = useMyHubs()
  if (!id) return <ChoosingByWeek computers={computers} room={room} />
  const hub = hubs.find(({ machine }) => machine === id)
  if (hub) return <Running hub={hub} room={room} />
  const computer = computers.find(one => one.id === id)
  const [choice] = computer ? choicesOf([computer], {}, {}, new Date()) : []
  return computer && choice?.able ? <SigningIn id={id} name={computer.name} os={computer.os} room={room} /> : <NotFound />
}

export function HubScreen({ id }: { id: string | undefined }) {
  const [ref, room] = useRoom()
  const hubs = useMyHubs()
  const { open: mayHave, failed, again } = useMayHaveHub(!hubs.length)
  const first = id ? undefined : hubs[0]?.machine
  useLayoutEffect(() => { if (first) navigate(hubPath(first), { replace: true }) }, [first])
  const shut = !hubs.length && mayHave === false
  const waits = !!first || (!hubs.length && mayHave === null && !failed)
  return (
    <div ref={ref} className="hubt" aria-busy={waits || undefined}>
      {shut ? <EmptyState title="Hubs aren’t open for this workspace" text="Legan opens them to some workspaces first." action={<Button to={ROUTER}>Back to Router</Button>} />
        : !hubs.length && mayHave === null && failed ? <EmptyState title="Couldn’t open this page" text={failed} action={<Button onClick={again}>Try again</Button>} />
        : room && !waits && <Phase id={id} room={room} />}
    </div>
  )
}

function itemsFor(hub: Hub): MenuItem[] {
  const id = hub.machine
  const open = (label: string, icon: string, part?: string): MenuItem => ({ label, icon, onSelect: () => navigate(hubDetailsPath(id, part)) })
  return [
    ...(matchMedia(PHONE).matches ? [
      { label: 'Add computer', icon: 'computerAdd', onSelect: () => actions.addComputer?.() },
      { label: 'Add AI account', icon: 'plus', onSelect: () => addHubAccount(id) },
      { separator: true },
    ] : []),
    open('Computers', 'computer', 'computers'),
    open('AI accounts', 'server', 'accounts'),
    ...(hub.guests ? [open('Teammates', 'people', 'teammates')] : []),
    open('Tokens', 'insights', 'tokens'),
    { separator: true },
    open('All details', 'gear'),
  ]
}

export function HubHead({ id }: { id: string }) {
  const hubs = useMyHubs()
  const computers = useMyComputers()
  const hub = hubs.find(({ machine }) => machine === id)
  if (!hub) return null
  const nameOf = (machine: string) => computers.find(one => one.id === machine)?.name ?? 'A computer'
  return (
    <div className="hubt-head">
      {hubs.length > 1 && (
        <ActionMenu icon="chevronDown" label="Switch to another hub" width={260} items={hubs.map(({ machine }) => ({ id: machine, label: `Hub on ${shortName(nameOf(machine))}`, radio: true, checked: machine === id, onSelect: () => navigate(hubPath(machine)) }))} />
      )}
      <Button size="sm" icon="computerAdd" onClick={() => actions.addComputer?.()}>Add computer</Button>
      <Button size="sm" icon="plus" onClick={() => addHubAccount(id)}>Add AI account</Button>
      <ActionMenu label="More for the hub" items={() => itemsFor(hub)} />
    </div>
  )
}
