import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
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
import { useHubRequests, waitOf } from '../hubAsking.ts'
import { HUB_ACTIONS, isPower, newestPower, powerOf, waitsText } from '../hubRequests.ts'
import { thisWeek } from '../hubTokens.ts'
import { useCountsAfter, useHubWeek } from '../hubUsage.tsx'
import { useMayHaveHub } from '../mayHave.ts'
import { useIsJoined, useMyComputers, useMyHubPlan, useMyHubUses, useMyHubs } from '../mine.ts'
import { useTailscale, useTailscaleBook, useTold } from '../tailscaleAsking.ts'
import { HUB_SETUP, ROUTER, computerPath, hubPath, type HubQuery } from '../moved.ts'
import { hideEnd } from '../planNow.ts'
import { asksSoon } from '../staysOn.ts'
import { headingIn } from './brief.ts'
import { CountsDialog, InviteDialog, PowerDialog } from './HubDialogs.tsx'
import { AccountsDialog, ComputersDialog } from './HubMore.tsx'
import { HubAsks, MoveEnd, MoveParts, MovePick, moveTitle } from './HubMoving.tsx'
import { HubDetail, isThere } from './HubPanes.tsx'
import { DayPart, JobsPart, StaysPart } from './HubParts.tsx'
import { Choosing, Intro, SetupParts, SigningIn } from './HubSetup.tsx'
import { HubTable, placesFor, type TableDoes } from './HubTable.tsx'
import { Dot } from './HubThings.tsx'
import { isRead, useJoining } from './joining.ts'
import { useEachStaysOn, useHours, useNow, useOnTimes, useSoon, useStaysOn, useWeeks } from './live.ts'
import { noteFocus, useLook, useStayed } from './looks.ts'
import { ENDED, SEE, failureText, needOf, topOf } from './needs.ts'
import { isInPane, nextStep } from './nextStep.ts'
import { isMove, moveStepOf, oldHub } from './moveFacts.ts'
import { goesTo, hubsFirst, phaseOf, type Chosen, type PhaseAsk } from './phase.ts'
import { askAgain, useAsking } from './planAsking.ts'
import { hubText, isStopped } from './planFacts.ts'
import { actionOf, dialogAt, openOf, paneAt, questionOf, type Pane, type Shows } from './panes.ts'
import { useRoom } from './room.ts'
import { standingOf, staysOf } from './stays.ts'
import { batteriesOf, choicesOf, heldOn, idsOf, readyLine, shortName, tableOf, usedByAccount } from './tableFacts.ts'
import type { Room } from './tableLayout.ts'
import { onSince } from '../../../lib/onTimes/onTimes.ts'
import { useNextAtLimit } from '../order/AtItsLimit.tsx'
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

export function Running({ hub, room, row, query, notice = null }: { hub: Hub; room: Room; row: HTMLElement; query: HubQuery; notice?: string | null }) {
  const now = useNow()
  const time = useTime()
  const computers = useMyComputers()
  const hubs = useMyHubs()
  const { held, read, work } = useWork(hub, now)
  const question = useQuestions(hub.machine, read.holds)
  const mine = useMyHubPlan()
  const isOver = !!mine?.from?.endedAt
  const plan = mine?.hub.machine === hub.machine && !isOver ? mine : undefined
  const [move, moved] = [isMove(plan) ? plan : null, isMove(mine) && isOver && mine.hub.machine === hub.machine ? mine : null]
  const goesAway = isMove(mine) && mine.from.machine === hub.machine ? mine : null
  const isPaused = move?.hub.reason === 'paused'
  const uses = useMyHubUses()
  const book = useTailscaleBook(hub.machine, computers)
  const told = useTold(book)
  const { going, failed, asked: pressedOn, leftOut, bringIn, leave } = useJoining(hub, book.read, plan)
  const ended = useEnded()
  const again = new Set(!plan ? [] : [...pressedOn].filter(machine => !isRead(told[machine]?.state)))
  const [list, setList] = useState<'computers' | 'accounts' | null>(null)
  const [lit, setLit] = useState<Flow | null>(null)
  const [settingUp, setSettingUp] = useState(false)
  const signIns = signInsIn(held, idsOf(hub)).filter(({ state: at }) => at !== 'disconnected').length
  const hubName = computers.find(computer => computer.id === hub.machine)?.name ?? 'the hub'
  const needs = Object.fromEntries(computers.map(computer => [computer.id, needOf(told[computer.id]?.state, { name: computer.name, hub: computer.id === hub.machine ? undefined : hubName, computer })]))
  const view = hubView({ ...hub, callers: hub.callers.filter(({ machine }) => !needs[machine]) }, computers, now, signIns || read.known ? signIns : null)
  const { id, name, state } = view
  const holder = computers.find(computer => computer.id === id)
  const [unnamed, setUnnamed] = useState(0)
  const newest = `${unnamed} ${useCountsAfter(lastUse(hub.callers, hub.guests))}`
  const current = thisWeek()
  const week = useHubWeek(id, current, 'usage', newest)
  const { answer: times } = useOnTimes(id, state)
  const hours = useHours(id, `${newest} ${now.toDateString()}`)

  const away = holder?.status !== 'online'
  const asking = useHubRequests(id, `${hub.on} ${holder?.status} ${holder?.runnerVersion}`, away)
  const { answer, pressed, ask } = asking
  const requests = answer?.requests ?? NONE
  const refused = asking.refused && isPower(asking.refused.action) ? asking.refused.text : null
  const staysOn = useStaysOn(id, holder?.status === 'online' ? state : 'offline', `${state} ${needs[id]?.label} ${holder?.runnerVersion} ${requests.map(({ id: request, state: at }) => `${request}:${at}`).join(' ')}`)
  const wait = waitOf(asking, away)
  const power = powerOf({ requests }, hub.on, name, pressed, away)
  const turning = power.going ?? (!hub.on && plan?.hub.state === 'turning_on' && holder?.status === 'online' ? 'hub_on' : null)
  const unturned = power.failed
  const planned = hubText(hub.on && !isPaused ? undefined : plan, shortName(name), holder?.status === 'online', holder?.os)
  const mayTurn = answer?.not === null && holder?.status === 'online'

  const resuming = useAsking()
  const asked = paneAt(query.open, id)
  const own = useTailscale(book, { computer: holder, machine: id, name, open: asked?.is === 'hub' })
  const need = needs[id] ?? null

  const unread = read.failed ? 'Couldn’t check it' : read.known ? undefined : 'Checking…'
  const standing = standingOf(view, times, holder?.lastSeenAt ?? null, work.waiting.filter(({ forHub }) => forHub).length, now)
  const { on, status, more, since, text } = standing
  const table = withWork(tableOf({ hub: leftOut.length ? { ...hub, leftOut: [...hub.leftOut ?? [], ...leftOut] } : hub, hubs, computers, held, used: week.answer?.week ? usedByAccount(week.answer.week) : {}, unread, going, asked: again, failed, needs, plan, move: mine, uses, batteries: staysOn.answer ? batteriesOf({ [id]: staysOn.answer }) : {}, now }), work, since)
  const stopped = isStopped(plan, hub.on)
  const found = topOf({ state, turning, need, problem: refused ?? failureText(power.problem, newestPower(requests)?.reason, own.state, name) ?? planned.problem, failed: unturned, text: waitsText(newestPower(requests), away, shortName(name)) ?? planned.text ?? text, goesOn: planned.goesOn && !power.problem && !refused, stopped })
  const top = move && turning === 'hub_on' && found?.does === 'turn_on' ? null : found
  const settingUpNow = setupNow(table, isUsed(hub, work), read)
  useSoon(staysOn.again, asksSoon(staysOn.answer, move ? null : settingUpNow))
  const unfinished = on && !move && settingUpNow
  if (unfinished && read.holds !== null && !settingUp) setSettingUp(true)
  const setup = !move && (unfinished || (on && settingUp))
  const ready = setup && unfinished === false ? readyLine(table) ?? `The hub on ${shortName(name)} is ready.` : null
  const nextAtLimit = useNextAtLimit()
  const limit = on && !setup && !top && !read.failed ? limitNews(table, held, now, nextAtLimit) : null
  const unreadNews = on && !ready && !top ? read.failed : null
  const oldLine = move && moveStepOf(move) === 'accounts' ? oldHub(move.from, computers.find(one => one.id === move.from.machine)).says : null
  const awayTo = goesAway && shortName(computers.find(one => one.id === goesAway.hub.machine)?.name ?? 'another computer')
  const mayMove = !on && !turning && !!top && !top.goOn && !goesAway && !(isMove(mine) && !isOver)
  const said = oldLine ?? awayTo ?? top ?? ready ?? unreadNews ?? limit
  const news = ended || !!(said ?? notice)
  const { layout } = placesFor(table, room, news)
  const title = headingIn(layout.intro, layout.small, standing)
  const show = (next: HubQuery) => navigate(hubPath(id, next), { replace: !!query.open || !!query.show })
  const open = (pane: Pane) => show(query.open === openOf(pane) ? {} : { open: openOf(pane) })
  const [look, lookAt] = useLook()
  const see = (machine: string, takes = true) => {
    setList(null)
    if (takes) lookAt(machine)
    show({ open: openOf(machine === id ? { is: 'hub', id: null } : { is: 'computer', id: machine }) })
  }
  const stays = useStayed(query.open, query.part, query.show, list)
  const start = (machine: string) => {
    const [stayed, held] = [stays(), noteFocus()]
    void bringIn(machine, () => {
      if (stayed()) see(machine, held())
    })
  }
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
  const there = !!asked && isThere(asked, { table, held })
  const isLost = !!asked && !there && (asked.is !== 'account' || read.known || !!read.failed)
  useLayoutEffect(() => {
    if (!isLost) return
    toTable(row)
    navigate(hubPath(id), { replace: true })
  }, [isLost, id, row])
  const pane = there ? asked : null
  const next = goesAway || (moved && !top?.main) ? null : nextStep({ top, on, ready: !!ready && !top, table })
  const inPane = isInPane(next, pane, id)
  const main = inPane || (move && !top?.main) ? null : next
  const dialog = dialogAt(query.show, hub.on, !!hub.guests)
  const isStale = !!query.show && !dialog
  const kept: HubQuery = query.open ? { open: query.open } : {}
  const { open: keptOpen } = kept
  useLayoutEffect(() => { if (isStale) navigate(hubPath(id, keptOpen ? { open: keptOpen } : {}), { replace: true }) }, [isStale, id, keptOpen])
  const shut = () => show(kept)
  const action = dialog && actionOf(dialog)
  const turnOn = () => mayTurn ? void ask('hub_on') : show({ ...kept, show: 'on' })
  const does: TableDoes = {
    open, see: machine => see(machine), act: ({ id: machine }) => start(machine), blocked: hub.on ? undefined : turning === 'hub_on' ? 'The hub is turning on.' : 'Turn the hub on first.', more: setList, add: () => addHubAccount(id) }
  return (
    <>
      {moved && <MoveEnd plan={moved} main={!top?.main && !inPane} onInvite={() => show({ ...kept, show: 'invite' })} />}
      <HubAsks hub={hub} name={name} drawn={move ? move.from.missing : NONE} ended={moved ? moved.from.missing : NONE} onGone={() => toTable(row)} />
      <div className="hubt-top" data-small={layout.small || undefined} data-off={!on || undefined}>
        <Intro title={(move && moveTitle(move, name)) ?? title} follows={`${turning} ${stopped} ${!!moved}`} width={layout.intro}>
          <p className="hubt-status"><span role="status"><Dot tone={turning || !on ? 'pending' : 'review'}>{turning ? HUB_ACTIONS[turning].mark : time(status)}</Dot></span>{more && !turning && <span>{more}</span>}</p>
          {top && (
            <News alert={top.alert} text={top.text}>
              {top.does === 'see' && <Button kind={main ? 'primary' : 'secondary'} onClick={() => see(id)}>{SEE}</Button>}
              {top.does === 'again' && <Button kind={top.main && !top.goOn && !goesAway ? 'primary' : 'secondary'} disabledReason={wait} onClick={() => on ? show({ ...kept, show: questionOf(unturned!) }) : turnOn()}>Try again</Button>}
              {top.goOn && <Button kind="primary" disabledReason={resuming.busy ? 'One moment…' : undefined} onClick={() => { void resuming.ask(() => askAgain(plan!.id, id), 'Legan couldn’t go on with the setup. Try again.') }}>Continue setup</Button>}
              {top.goOn && resuming.failed && <span className="hubt-failed" role="alert">{resuming.failed}</span>}
              {top.does === 'turn_on' && <Button kind={turning || goesAway ? 'secondary' : 'primary'} disabledReason={turning ? HUB_ACTIONS[turning].mark : wait} onClick={turnOn}>Turn the hub on</Button>}
              {isPaused && <Button kind={inPane ? 'secondary' : 'primary'} onClick={() => navigate(computerPath(id))}>Open {shortName(name)}</Button>}
              {mayMove && <Button onClick={() => navigate(hubPath(id, { show: 'move' }))}>Use another computer</Button>}
            </News>
          )}
          {awayTo && <News text={goesAway!.from.stays ? `You ${isOver ? 'went' : 'are going'} back to ${awayTo}.` : `You ${isOver ? 'moved' : 'are moving'} to ${awayTo}.`}><Button kind="primary" to={hubPath(goesAway!.hub.machine)}>See the move</Button></News>}
          {oldLine && <News text={oldLine} />}
          {ended && <News text={ENDED} />}
          {ready && !top && <News text={ready}><Button kind={main?.does === 'ready' ? 'primary' : 'secondary'} onClick={() => setSettingUp(false)}>Open the hub</Button></News>}
          {unreadNews && <News text={unreadNews}><Button onClick={readAgain}>Try again</Button></News>}
          {notice && !said && !ended && <News text={notice} />}
          {limit && <News text={time(limit.text)}><Button onClick={() => open({ is: 'account', id: limit.account })}>See the limits of {shortName(limit.name)}</Button></News>}
        </Intro>
        <HubTable table={table} room={room} news={news} on={on} main={main?.does === 'use' ? main.machine : null} does={does} flows={on ? flowsOf(work) : NONE} lit={lit} onLit={setLit} picked={pane} />
      </div>
      {move ? <MoveParts plan={move} held={held} own={hub} usable={table.accounts.some(({ usable, unsure }) => usable || unsure)} main={!top?.main && !inPane && !isPaused} now={now} bringIn={start} leave={leave} onInvite={() => show({ ...kept, show: 'invite' })} /> : setup ? <SetupParts table={table} main={main} does={does} bringIn={start} /> : unfinished === null ? <div className="hubt-parts" aria-busy="true" /> : (
        <div className="hubt-parts">
          <JobsPart work={work} on={on} onLit={setLit} />
          <DayPart hours={hours} times={times} on={on} now={now} holder={holder} />
          {settingUpNow === false && <StaysPart name={name} read={staysOn} wait={holder?.status === 'online' ? wait : `${name} is offline.`} ask={ask}
            stays={staysOf({ holder: holder ?? { name, os: '' }, times, facts: staysOn.failed ? null : staysOn.answer, asked: { ...asking, requests }, state, need: turning ? null : need?.short.label ?? null, now })} onDetails={() => open({ is: 'hub', id: null })} />}
        </div>
      )}
      {list === 'computers' && <ComputersDialog table={table} does={does} onOpen={one => { setList(null); show({ open: openOf({ is: 'computer', id: one }) }) }} onClose={() => setList(null)} />}
      {list === 'accounts' && <AccountsDialog table={table} onOpen={one => { setList(null); show({ open: openOf({ is: 'account', id: one }) }) }} onAdd={() => { setList(null); does.add() }} onClose={() => setList(null)} />}
      {dialog === 'counts' && <CountsDialog id={id} name={name} week={week} current={current} newest={newest} onClose={shut} />}
      {dialog === 'invite' && <InviteDialog name={name} on={hub.on} onClose={shut} />}
      {action && <PowerDialog key={action} action={action} asking={asking} hub={hub} computer={holder} name={name} keepsAwake={!!staysOn.answer?.changes} onClose={shut} />}
      {pane && createPortal(<HubDetail pane={pane} onClose={() => show({})} at={{
        hub, view, table, held, read, question, week, standing, going, failed, leave, startedAt: on && times ? onSince(times.hub) : null, now, does, own, look, book, plan, main: inPane ? next!.machine : null,
        part: query.part, allCounts: () => show({ ...kept, show: 'counts' }), invite: () => show({ ...kept, show: 'invite' }), unnamed: () => setUnnamed(n => n + 1),
      }} />, row)}
    </>
  )
}

const useEnded = (): boolean => useStore(s => !!s.hubPlanNews?.elsewhere)

function useChoices(computers: readonly Computer[]) {
  const now = useNow()
  const ids = computers.map(({ id }) => id)
  const changes = computers.map(({ status, runnerVersion }) => `${status} ${runnerVersion}`).join(' ')
  const weeks = useWeeks(ids, changes)
  const stays = useEachStaysOn(ids, changes)
  return weeks && stays && choicesOf(computers, weeks, stays, now)
}

function ChoosingByWeek({ computers, room, first, onMade }: { computers: readonly Computer[]; room: Room; first: string | undefined; onMade: () => void }) {
  const choices = useChoices(computers)
  const ended = useEnded()
  return choices ? <Choosing ended={ended} choices={choices} room={room} first={first} onMade={onMade} /> : <div aria-busy="true" />
}

function PickByWeek({ from, room, first }: { from: Hub; room: Room; first: string | undefined }) {
  const choices = useChoices(useMyComputers().filter(({ id }) => id !== from.machine))
  return choices ? <MovePick from={from} choices={choices} room={room} first={first} /> : <div aria-busy="true" />
}

const NotFound = ({ ended }: { ended: boolean }) => <EmptyState title="Hub not found" text={ended ? ENDED : 'It may be off, or its computer was removed.'} action={<Button to={ROUTER}>Back to Router</Button>} />

function Phase({ ask, room, row, query, choose }: { ask: PhaseAsk; room: Room; row: HTMLElement; query: HubQuery; choose: (chosen: Chosen) => void }) {
  const computers = useMyComputers()
  const hubs = useMyHubs()
  const plan = useMyHubPlan()
  const ended = useEnded()
  const { id, chosen: { chooses } } = ask
  const is = phaseOf(ask)
  const isFirst = is === 'choose'
  useLayoutEffect(() => { if (isFirst && !chooses) choose({ chooses: true, leaves: false }) }, [isFirst, chooses, choose])
  if (is === 'hub') return <Running hub={hubs.find(({ machine }) => machine === id)!} room={room} row={row} query={query} />
  if (is === 'pick') return <PickByWeek from={hubs.find(({ machine }) => machine === id)!} room={room} first={query.choose} />
  const back = async (end: () => Promise<boolean>) => {
    choose({ chooses: false, leaves: true })
    const from = plan?.from?.machine
    if (await end()) {
      if (from && hubs.some(({ machine }) => machine === from)) {
        choose({ chooses: false, leaves: false })
        return navigate(hubPath(from, { show: 'move', choose: id! }), { replace: true })
      }
      choose({ chooses: true, leaves: false })
      navigate(`${HUB_SETUP}?${new URLSearchParams({ choose: id! })}`, { replace: true })
    } else choose({ chooses: false, leaves: false })
  }
  if (is === 'sign_in') return <SigningIn key={plan!.id} computer={computers.find(one => one.id === id)!} plan={plan!} room={room} onBack={end => { void back(end) }} />
  if (is === 'leaves') return <div aria-busy="true" />
  return isFirst ? <ChoosingByWeek computers={computers} room={room} first={id ?? query.choose} onMade={() => choose({ chooses: false, leaves: false })} /> : <NotFound ended={ended} />
}

export function HubScreen({ id, query }: { id: string | undefined; query: HubQuery }) {
  const [ref, room] = useRoom()
  const [row, setRow] = useState<HTMLElement | null>(null)
  const [chosen, choose] = useState<Chosen>({ chooses: !id && query.choose !== undefined, leaves: false })
  const hubs = useMyHubs()
  const known = useMyHubPlan()
  const plan = known?.from?.endedAt ? undefined : known
  const { open: mayHave, failed, again } = useMayHaveHub(!hubs.length && !plan)
  const computers = useMyComputers()
  const ask: PhaseAsk = { id, known: computers.some(one => one.id === id), hubs: hubsFirst(hubs, new Set(computers.flatMap(({ id: one, status }) => status === 'online' ? [one] : [])), known?.from ? known.hub.machine : undefined), plan: plan?.hub.machine, picks: query.show === 'move' && !plan?.from, chosen }
  const first = goesTo(ask)
  useEffect(() => hideEnd, [])
  const setup = plan?.id
  useLayoutEffect(() => { if (setup) hideEnd() }, [setup])
  useLayoutEffect(() => { if (first) navigate(hubPath(first), { replace: true }) }, [first])
  const joined = useIsJoined()
  const shut = !hubs.length && !plan && mayHave === false
  const waits = !!first || (!hubs.length && !plan && mayHave === null && !failed)
  return (
    <div ref={setRow} className="hubt-row"><div ref={ref} className="hubt" aria-busy={waits || undefined}>
      {joined ? <EmptyState title="A hub belongs to your own workspace" text="Switch to your own workspace to open or set up a hub." action={<Button to={ROUTER}>Back to Router</Button>} />
        : shut ? <EmptyState title="Hubs aren’t open for this workspace" text="Legan opens them to some workspaces first." action={<Button to={ROUTER}>Back to Router</Button>} />
        : !hubs.length && !plan && mayHave === null && failed ? <EmptyState title="Couldn’t open this page" text={failed} action={<Button onClick={again}>Try again</Button>} />
        : room && row && !waits && <Phase ask={ask} room={room} row={row} query={query} choose={choose} />}
    </div></div>
  )
}

function itemsFor({ machine: id, guests, on }: Hub, moves: boolean): MenuItem[] {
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
    ...(moves ? [] : [to('Use another computer', { show: 'move' })]),
    { separator: true },
    ...(on ? [show('Restart the hub', 'restart'), show('Turn off the hub', 'off')] : [show('Turn on the hub', 'on')]),
  ]
}

export function HubHead({ id }: { id: string }) {
  const hubs = useMyHubs()
  const computers = useMyComputers()
  const hub = hubs.find(({ machine }) => machine === id)
  const plan = useMyHubPlan()
  if (!hub) return null
  const moves = isMove(plan) && plan.from.endedAt === null
  const nameOf = (machine: string) => computers.find(one => one.id === machine)?.name ?? 'A computer'
  return (
    <div className="hubt-head">
      {hubs.length > 1 && (
        <ActionMenu icon="chevronDown" label="Switch to another hub" width={260} items={hubs.map(({ machine }) => ({ id: machine, label: `Hub on ${shortName(nameOf(machine))}`, radio: true, checked: machine === id, onSelect: () => navigate(hubPath(machine)) }))} />
      )}
      <Button size="sm" icon="computerAdd" onClick={() => actions.addComputer?.()}>Add computer</Button>
      <Button size="sm" icon="plus" onClick={() => addHubAccount(id)}>Add AI account</Button>
      <ActionMenu label="More for the hub" items={() => itemsFor(hub, moves)} />
    </div>
  )
}
