import { useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Computer, Hub } from '../../../../../shared/index.ts'
import { ActionMenu, Button, EmptyState } from '../../../design-system/index.ts'
import { factoryOn } from '../../../lib/available.ts'
import { useTime } from '../../../lib/presentation.ts'
import { getRoute, navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { addHubAccount } from '../HubAccountDialog.tsx'
import { lastUse } from '../countsLater.ts'
import { useQuestions } from '../hubAccountActs.ts'
import { hubView } from '../hubFacts.ts'
import { signInsIn } from '../hubHeld.ts'
import { useHubHolds } from '../hubHolds.ts'
import { useHubRequests } from '../hubAsking.ts'
import { HUB_ACTIONS, powerOf } from '../hubRequests.ts'
import { thisWeek } from '../hubTokens.ts'
import { useCountsAfter, useHubWeek } from '../hubUsage.tsx'
import { useMayHaveHub } from '../mayHave.ts'
import { useIsJoined, useMyComputers, useMyHubs } from '../mine.ts'
import { ROUTER, hubPath, type HubQuery } from '../moved.ts'
import { headingIn } from './brief.ts'
import { CountsDialog, InviteDialog, PowerDialog } from './HubDialogs.tsx'
import { AccountsDialog, ComputersDialog } from './HubMore.tsx'
import { HubDetail, isThere } from './HubPanes.tsx'
import { DayPart, JobsPart, StaysPart } from './HubParts.tsx'
import { Choosing, Intro, SetupParts, SigningIn } from './HubSetup.tsx'
import { HubTable, placesFor, type TableDoes } from './HubTable.tsx'
import { Dot } from './HubThings.tsx'
import { useJoining } from './joining.ts'
import { useHours, useNow, useOnTimes, useSignInEnd, useWeeks } from './live.ts'
import { actionOf, dialogAt, openOf, paneAt, questionOf, type Pane, type Shows } from './panes.ts'
import { useRoom } from './room.ts'
import { standingOf, staysOf } from './stays.ts'
import { choicesOf, heldOn, idsOf, readyLine, shortName, tableOf, usedByAccount } from './tableFacts.ts'
import type { Room } from './tableLayout.ts'
import { onSince } from '../../../lib/onTimes/onTimes.ts'
import { flowsOf, isUsed, limitNews, setupNow, withWork, workOn, type Flow } from './workNow.ts'
import './hubTable.css'

type MenuItem = Extract<ComponentProps<typeof ActionMenu>['items'], readonly unknown[]>[number]

const NONE: never[] = []
const PHONE = '(max-width: 719px)'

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

function News({ text, alert = false, children }: { text: string; alert?: boolean; children?: ReactNode }) {
  return <div className="hubt-news" role={alert ? 'alert' : 'status'}><p>{text}</p>{children}</div>
}

const toTable = (row: HTMLElement) => {
  const active = document.activeElement
  if (active === document.body || active === row.firstElementChild) row.querySelector<HTMLElement>('.hubt-stage')?.focus({ preventScroll: true })
}

function Running({ hub, room, row, query }: { hub: Hub; room: Room; row: HTMLElement; query: HubQuery }) {
  const now = useNow()
  const time = useTime()
  const computers = useMyComputers()
  const hubs = useMyHubs()
  const { held, read, work } = useWork(hub, now)
  const question = useQuestions(hub.machine, read.holds)
  const { going, failed, bringIn } = useJoining(hub)
  const [list, setList] = useState<'computers' | 'accounts' | null>(null)
  const [lit, setLit] = useState<Flow | null>(null)
  const [settingUp, setSettingUp] = useState(false)
  const signIns = signInsIn(held, idsOf(hub)).filter(({ state: at }) => at !== 'disconnected').length
  const view = hubView(hub, computers, now, signIns || read.known ? signIns : null)
  const { id, name, state } = view
  const holder = computers.find(computer => computer.id === id)
  const [unnamed, setUnnamed] = useState(0)
  const newest = `${unnamed} ${useCountsAfter(lastUse(hub.callers, hub.guests))}`
  const current = thisWeek()
  const week = useHubWeek(id, current, 'usage', newest)
  const { answer: times } = useOnTimes(id, state)
  const { answer: signIn } = useSignInEnd(id, `${state} ${holder?.runnerVersion}`)
  const hours = useHours(id, `${newest} ${now.toDateString()}`)

  const asking = useHubRequests(id, `${hub.on} ${holder?.status} ${holder?.runnerVersion}`)
  const { answer, refused, pressed, ask } = asking
  const power = powerOf(answer ?? { requests: [] }, hub.on, name, pressed)
  const { going: turning, failed: unturned } = power
  const problem = turning || state === 'offline' ? null : refused ?? power.problem
  const mayTurn = answer?.not === null && holder?.status === 'online'

  const unread = read.failed ? 'Couldn’t check it' : read.known ? undefined : 'Checking…'
  const standing = standingOf(view, times, holder?.lastSeenAt ?? null, work.waiting.filter(({ forHub }) => forHub).length, now)
  const { on, status, more, since, text } = standing
  const table = withWork(tableOf({ hub, hubs, computers, held, used: week.answer?.week ? usedByAccount(week.answer.week) : {}, unread, going, failed, now }), work, since)
  const unfinished = on && setupNow(table, isUsed(hub, work), read)
  if (unfinished && read.holds !== null && !settingUp) setSettingUp(true)
  const setup = unfinished || (on && settingUp)
  const ready = setup && unfinished === false ? readyLine(table) ?? `The hub on ${shortName(name)} is ready.` : null
  const limit = on && !setup && !problem && !read.failed ? limitNews(table, held, now) : null
  const unreadNews = on && !ready && !problem ? read.failed : null
  const news = !!(problem ?? ready ?? unreadNews ?? limit ?? text)
  const { layout } = placesFor(table, room, news)
  const title = headingIn(layout.intro, layout.small, standing)
  const start = (machine: string) => { void bringIn(machine) }
  const show = (next: HubQuery) => navigate(hubPath(id, next), { replace: !!query.open || !!query.show })
  const open = (pane: Pane) => show(query.open === openOf(pane) ? {} : { open: openOf(pane) })
  const retried = useRef(false)
  const readAgain = () => {
    retried.current = true
    read.again()
  }
  useLayoutEffect(() => {
    if (!retried.current || read.failed) return
    retried.current = false
    if (document.activeElement === document.body) row.querySelector<HTMLElement>('[data-accounts]')?.focus({ preventScroll: true })
  }, [read.failed, row])
  const asked = paneAt(query.open, id)
  const there = !!asked && isThere(asked, { table, held })
  const isLost = !!asked && !there && (asked.is !== 'account' || read.known || !!read.failed)
  useLayoutEffect(() => {
    if (!isLost) return
    toTable(row)
    navigate(hubPath(id), { replace: true })
  }, [isLost, id, row])
  const pane = there ? asked : null
  const dialog = dialogAt(query.show, hub.on, !!hub.guests)
  const isStale = !!query.show && !dialog
  const kept: HubQuery = query.open ? { open: query.open } : {}
  const { open: keptOpen } = kept
  useLayoutEffect(() => { if (isStale) navigate(hubPath(id, keptOpen ? { open: keptOpen } : {}), { replace: true }) }, [isStale, id, keptOpen])
  const shut = () => show(kept)
  const action = dialog && actionOf(dialog)
  const turnOn = () => mayTurn ? void ask('hub_on') : show({ ...kept, show: 'on' })
  const does: TableDoes = {
    open, act: ({ id: machine }) => start(machine), blocked: hub.on ? undefined : 'Turn the hub on first.', more: setList, add: () => addHubAccount(id) }
  return (
    <>
      <div className="hubt-top" data-small={layout.small || undefined} data-off={!on || undefined}>
        <Intro title={title} follows={turning} width={layout.intro}>
          <p className="hubt-status"><span role="status"><Dot tone={turning || !on ? 'pending' : 'review'}>{turning ? HUB_ACTIONS[turning].mark : time(status)}</Dot></span>{more && !turning && <span>{more}</span>}</p>
          {on && problem && <News alert text={problem}>{unturned && <Button onClick={() => show({ ...kept, show: questionOf(unturned) })}>Try again</Button>}</News>}
          {ready && !problem && <News text={ready}><Button kind="primary" onClick={() => setSettingUp(false)}>Open the hub</Button></News>}
          {unreadNews && <News text={unreadNews}><Button onClick={readAgain}>Try again</Button></News>}
          {limit && <News text={time(limit.text)}><Button onClick={() => open({ is: 'account', id: limit.account })}>See the limits of {shortName(limit.name)}</Button></News>}
          {text && <News alert={!!problem} text={problem ?? text}>{state === 'off' && <Button disabledReason={turning ? HUB_ACTIONS[turning].mark : undefined} onClick={turnOn}>{unturned ? 'Try again' : 'Turn the hub on'}</Button>}</News>}
        </Intro>
        <HubTable table={table} room={room} news={news} on={on} does={does} flows={on ? flowsOf(work) : NONE} lit={lit} onLit={setLit} picked={pane} />
      </div>
      {setup ? <SetupParts table={table} does={does} bringIn={start} /> : unfinished === null ? <div className="hubt-parts" aria-busy="true" /> : (
        <div className="hubt-parts">
          <JobsPart work={work} on={on} onLit={setLit} />
          <DayPart hours={hours} times={times} on={on} now={now} holder={holder} />
          <StaysPart name={name} stays={staysOf(view, times, signIn, now)} onDetails={() => open({ is: 'hub', id: null })} />
        </div>
      )}
      {list === 'computers' && <ComputersDialog table={table} does={does} onOpen={one => { setList(null); show({ open: openOf({ is: 'computer', id: one }) }) }} onClose={() => setList(null)} />}
      {list === 'accounts' && <AccountsDialog table={table} onOpen={one => { setList(null); show({ open: openOf({ is: 'account', id: one }) }) }} onAdd={() => { setList(null); does.add() }} onClose={() => setList(null)} />}
      {dialog === 'counts' && <CountsDialog id={id} name={name} week={week} current={current} newest={newest} onClose={shut} />}
      {dialog === 'invite' && <InviteDialog name={name} on={hub.on} onClose={shut} />}
      {action && <PowerDialog key={action} action={action} asking={asking} hub={hub} computer={holder} name={name} onClose={shut} />}
      {pane && createPortal(<HubDetail pane={pane} onClose={() => show({})} at={{
        hub, view, table, held, read, question, week, standing, going, failed, startedAt: on && times ? onSince(times.hub) : null, now, does,
        part: query.part, allCounts: () => show({ ...kept, show: 'counts' }), invite: () => show({ ...kept, show: 'invite' }), unnamed: () => setUnnamed(n => n + 1),
      }} />, row)}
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

function Phase({ id, room, row, query }: { id: string | undefined; room: Room; row: HTMLElement; query: HubQuery }) {
  const computers = useMyComputers()
  const hubs = useMyHubs()
  if (!id) return <ChoosingByWeek computers={computers} room={room} />
  const hub = hubs.find(({ machine }) => machine === id)
  if (hub) return <Running hub={hub} room={room} row={row} query={query} />
  const computer = computers.find(one => one.id === id)
  const [choice] = computer ? choicesOf([computer], {}, {}, new Date()) : []
  return computer && choice?.able ? <SigningIn computer={computer} room={room} /> : <NotFound />
}

export function HubScreen({ id, query }: { id: string | undefined; query: HubQuery }) {
  const [ref, room] = useRoom()
  const [row, setRow] = useState<HTMLElement | null>(null)
  const hubs = useMyHubs()
  const { open: mayHave, failed, again } = useMayHaveHub(!hubs.length)
  const first = id ? undefined : hubs[0]?.machine
  useLayoutEffect(() => { if (first) navigate(hubPath(first), { replace: true }) }, [first])
  const joined = useIsJoined()
  const shut = !hubs.length && mayHave === false
  const waits = !!first || (!hubs.length && mayHave === null && !failed)
  return (
    <div ref={setRow} className="hubt-row"><div ref={ref} className="hubt" aria-busy={waits || undefined}>
      {joined ? <EmptyState title="A hub belongs to your own workspace" text="Switch to your own workspace to open or set up a hub." action={<Button to={ROUTER}>Back to Router</Button>} />
        : shut ? <EmptyState title="Hubs aren’t open for this workspace" text="Legan opens them to some workspaces first." action={<Button to={ROUTER}>Back to Router</Button>} />
        : !hubs.length && mayHave === null && failed ? <EmptyState title="Couldn’t open this page" text={failed} action={<Button onClick={again}>Try again</Button>} />
        : room && row && !waits && <Phase id={id} room={room} row={row} query={query} />}
    </div></div>
  )
}

function itemsFor({ machine: id, guests, on }: Hub): MenuItem[] {
  const to = (label: string, query: HubQuery): MenuItem => ({ label, onSelect: () => navigate(hubPath(id, query)) })
  const show = (label: string, dialog: Shows): MenuItem => {
    const { open } = getRoute().query
    return to(label, { ...(open && { open }), show: dialog })
  }
  return [
    ...(matchMedia(PHONE).matches ? [
      { label: 'Add computer', onSelect: () => actions.addComputer?.() },
      { label: 'Add AI account', onSelect: () => addHubAccount(id) },
      { separator: true },
    ] : []),
    ...(guests ? [show('Invite a teammate', 'invite'), to('Teammates', { open: 'hub', part: 'teammates' }), { separator: true }] : []),
    show('All counts', 'counts'),
    to('About this hub', { open: 'hub' }),
    { separator: true },
    ...(on ? [show('Restart the hub', 'restart'), show('Turn off the hub', 'off')] : [show('Turn on the hub', 'on')]),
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
