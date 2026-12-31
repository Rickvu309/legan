import { useEffectEvent, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import type { Computer, HeldAccount, Hub, HubPlanMissing } from '../../../../../shared/index.ts'
import { Button, Icon } from '../../../design-system/index.ts'
import { useAccounts } from '../../../lib/accounts/accounts.ts'
import { useTime } from '../../../lib/presentation.ts'
import { getRoute, navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { addHubAccount } from '../HubAccountDialog.tsx'
import { useHubHolds } from '../hubHolds.ts'
import { useMyComputers, useMyHubs } from '../mine.ts'
import { ROUTER, computerPath, hubPath } from '../moved.ts'
import type { CostYes } from './costYes.ts'
import { HubChoose, type Decides } from './HubChoose.tsx'
import { JoinersDialog } from './HubMore.tsx'
import { AddedDialog, Codes, EndNote, HadPart, KeepsPart, Note, OffersDialog, PressPart, QuestionDialog } from './HubMove.tsx'
import { Intro } from './HubSetup.tsx'
import { useKeepsFocus } from './keepsFocus.ts'
import { COSTS, KEYS_STAY, asksOn, codesText, costsOf, devicesText, endKeeps, endOf, hadOf, keepsOf, keepsTitle, modelsOf, moveStepOf, nothingToDo, notOnHub, nowQuestion, offersOf, oldHub, otherAccounts, pressOf, setKeeps, setToHub, spareFor, stayQuestion, unknownText, usesOf, withoutQuestion, type Had, type KeepsAct, type MovePlan, type Question } from './moveFacts.ts'
import { askAgain, endPlan, goBack, hurryMove, leaveMove, pairWith, payOnHub, startMove, startWith, useAsking, useBefore } from './planAsking.ts'
import { inMove, listFrom, moversLine, moversOf, standingIn } from './planFacts.ts'
import { heldOn, idsOf, readAt, shortName, type Choice } from './tableFacts.ts'
import { smallToChoose, type Room } from './tableLayout.ts'

const NONE: never[] = []
const NOBODY: ReadonlySet<string> = new Set()

const usersOf = (hub: Hub | undefined): ReadonlySet<string> => new Set(hub?.callers.flatMap(({ machine }) => machine ?? []))

function Movers({ hub, from, small }: { hub: Choice; from: Hub; small: boolean }) {
  const computers = useMyComputers()
  const [changed, setChanged] = useState(NOBODY)
  const [open, setOpen] = useState(false)
  const { before, failed, again } = useBefore(hub.id, computers.map(({ id, status, runnerVersion, pausedAt }) => `${id} ${status} ${runnerVersion} ${pausedAt}`).join('\n'), from.machine)
  const { busy, failed: refused, ask } = useAsking()
  const keeps = useKeepsFocus<HTMLDivElement>()
  const name = shortName(hub.name)
  const old = shortName(computers.find(({ id }) => id === from.machine)?.name ?? 'the old hub')
  const movers = before && moversOf(before, computers, usersOf(from), changed)
  const press = async () => {
    if (movers && await ask(() => startWith(hub.id, listFrom(movers), from.machine), `Legan couldn’t set up ${name}. Try again.`)) navigate(hubPath(hub.id), { replace: true })
  }
  const toggle = (id: string) => setChanged(all => new Set(all.has(id) ? [...all].filter(one => one !== id) : [...all, id]))
  return (
    <>
      <div className="hubt-decide-text">
        <p role="status" data-good={hub.lasting?.good || undefined} data-plain={!hub.lasting || undefined}><Icon name={hub.lasting?.good ? 'checkCircle' : hub.lasting ? 'alert' : 'computer'} size={16} /><span>{hub.tells}</span></p>
        <div className="hubt-joiners" {...keeps} aria-busy={(!before && !failed) || undefined}>
          <p role={failed ? 'alert' : 'status'} data-plain><Icon name="connection" size={16} /><span>{failed ?? (movers ? moversLine(movers, old) : 'Checking your other computers…')}</span></p>
          {failed ? <Button size="sm" onClick={again}>Try again</Button> : movers?.length ? <Button size="sm" onClick={() => setOpen(true)}>Choose computers</Button> : null}
        </div>
        <p className="hubt-trust">{KEYS_STAY(hub.name)}</p>
        {refused && <p role="alert" className="hubt-failed">{refused}</p>}
      </div>
      <div className="hubt-pick-acts" data-small={small || undefined}>
        <Button size="lg" onClick={() => navigate(hubPath(from.machine), { replace: true })}>Cancel</Button>
        <Button kind="primary" size="lg" disabledReason={busy ? 'Setting up…' : before ? undefined : failed ? 'Try the check again first.' : 'Checking your other computers…'} onClick={() => { void press() }}>{busy ? 'Setting up…' : `Set up ${name}`}</Button>
      </div>
      {open && movers && <JoinersDialog hub={name} joiners={movers} onToggle={toggle} onClose={() => setOpen(false)} />}
    </>
  )
}

export function MovePick({ from, choices, room, first }: { from: Hub; choices: readonly Choice[]; room: Room; first: string | undefined }) {
  const computer = useMyComputers().find(({ id }) => id === from.machine)
  const name = shortName(computer?.name ?? 'the old hub')
  const runs = from.on && computer?.status === 'online'
  const decides: Decides = (hub, small) => <Movers key={hub.id} hub={hub} from={from} small={small} />
  return (
    <div className="hubt-top" data-small={smallToChoose(room.width, choices.length) || undefined}>
      <Intro title="Choose the new hub" wide><p>{runs ? `${name} stays the hub until you move.` : `Your computers can change to a new hub without ${name}.`}</p></Intro>
      {choices.length ? <HubChoose choices={choices} room={room} first={first} decides={decides} />
        : <div className="hubt-none"><p>You have no other computer yet. Connect the one that stays on, then choose it here.</p><Button onClick={() => navigate(hubPath(from.machine), { replace: true })}>Back to the hub</Button></div>}
    </div>
  )
}

export type MovePartsProps = { plan: MovePlan; held: readonly HeldAccount[]; own: Hub; usable: boolean; main: boolean; now: Date; bringIn: (machine: string) => void; leave: (machine: string) => Promise<string | null>; onInvite: () => void }

type Way = 'key' | 'local'

type Asked = { pair: string; name: string; added: Had['offers'][number] | null; agent: string | null }

const agentsOf = (held: readonly HeldAccount[]): ReadonlySet<string> => new Set(held.flatMap(({ agent }) => agent ?? []))

function useAccountActs(plan: MovePlan, held: readonly HeldAccount[], own: Hub | undefined, to: string) {
  const asking = useAsking()
  const [asked, setAsked] = useState<Asked | null>(null)
  const pair = (old: string, account: string, yes: CostYes | null) => asking.ask(() => pairWith(plan, old, account, yes), 'Legan couldn’t save this. Try again.')
  const others = otherAccounts(useAccounts(), plan.hub.machine, ...(plan.from.endedAt === null && !plan.from.stays ? [plan.from.machine] : []))
  const offers = (agent: string | null) => own ? spareFor(held, idsOf(own), plan.from.accounts, agent) : []
  const add = (old: { id: string; name: string }, way: Way) => addHubAccount(plan.hub.machine, way, ({ id, kind, label }) => {
    if (kind === 'local') void pair(old.id, id, null)
    else setAsked({ pair: old.id, name: old.name, added: { id, name: label, costs: true }, agent: null })
  })
  const act = (one: KeepsAct) => {
    if (one.does === 'add') add({ id: one.pair, name: one.name }, one.way)
    else if (one.does === 'offer') setAsked({ pair: one.pair, name: one.name, added: null, agent: one.agent })
    else if (one.does === 'choose') navigate(ROUTER)
    else if (one.does === 'sign_in') addHubAccount(plan.hub.machine, one.agent)
    else return false
    return true
  }
  const save = async (account: string, yes: CostYes | null) => { if (await pair(asked!.pair, account, yes)) setAsked(null) }
  const about = { to, trying: asking, onUse: ({ id }: { id: string }, yes: CostYes | null) => { void save(id, yes) }, onClose: () => setAsked(null) }
  const dialog: ReactNode = asked && (asked.added ? <AddedDialog pair={asked.pair} name={asked.name} offer={asked.added} {...about} />
    : <OffersDialog had={{ pair: asked.pair, name: asked.name, offers: offers(asked.agent) }} {...about} />)
  const spare = new Set([...agentsOf(held)].filter(agent => offers(agent).length > 0))
  return { asking: { ...asking, failed: asked ? null : asking.failed }, pair, add, act, spare, others, dialog }
}

type Asks = 'now' | 'without' | 'stay'

function useOld(plan: MovePlan) {
  const { machine } = plan.from
  const computers = useMyComputers()
  const hub = useMyHubs().find(one => one.machine === machine)
  const computer = computers.find(({ id }) => id === machine)
  const to = computers.find(({ id }) => id === plan.hub.machine)?.name ?? 'the new hub'
  return { computers, hub, computer, old: oldHub(plan.from, computer), to }
}

const toAccounts = () => document.getElementById('hubt-had')?.focus()

function useHad(plan: MovePlan, held: readonly HeldAccount[], own: Hub, computer: Computer | undefined, record: Hub | undefined, to: string) {
  const signIns = useStore(s => s.agentAccounts) ?? NONE
  const { holds, failed, again } = useHubHolds(plan.from.machine)
  const had = record && computer ? hadOf({ old: heldOn(record, holds, signIns), own: held, oldKeys: idsOf(record), ownKeys: idsOf(own), from: plan.from, oldName: computer.name, to }) : []
  return { had, unread: failed ? { text: failed, again } : null }
}

function Accounts({ plan, had, unread, held, own, now, computer: { name, status, lastSeenAt }, to }: ReturnType<typeof useHad> & { plan: MovePlan; held: readonly HeldAccount[]; own: Hub; now: Date; computer: Computer; to: string }) {
  const time = useTime()
  const { asking, pair, add, dialog } = useAccountActs(plan, held, own, to)
  return <>
    <HadPart
      had={had} from={name} to={to} unread={unread} trying={asking}
      asOf={status !== 'online' && lastSeenAt ? time(`As ${shortName(name)} last said, ${readAt(lastSeenAt, now)}.`) : null}
      onAct={(line, act) => act.does === 'sign_in' ? addHubAccount(own.machine, act.agent) : add(line, act.way)}
      onUse={(line, { id }, yes) => pair(line.id, id, yes)}
    />
    {dialog}
  </>
}

export function MoveParts({ plan, held, own, usable, main, now, bringIn, leave, onInvite }: MovePartsProps) {
  const { computers, hub: record, computer, old, to } = useOld(plan)
  const runs = useStore(s => s.agentRuns) ?? NONE
  const sessions = useStore(s => s.agentSessions) ?? NONE
  const asking = useAsking()
  const [asks, setAsks] = useState<Asks | null>(null)
  const paying = useAccountActs(plan, held, own, to)
  const [notLeft, setNotLeft] = useState<string | null>(null)
  const { had, unread } = useHad(plan, held, own, computer, record, to)
  const { from } = plan
  const step = moveStepOf(plan)
  const uses = usesOf(from.stays ? undefined : record)
  const teammates = uses.teammates ?? []
  const onOld = usersOf(record)
  const offers = offersOf(plan, old)
  const facts = { plan, computers, runs, sessions, old, to, uses, onOld }
  const codes = codesText(teammates, to, old)
  const unknown = unknownText(uses.teammates, old.name, to)
  const devices = devicesText(uses.devices, old.name, to)
  const keeping = useKeepsFocus<HTMLDivElement>('#hubt-press, #hubt-keeps')
  const accounts = record && computer && <Accounts plan={plan} had={had} unread={unread} held={held} own={own} now={now} computer={computer} to={to} />
  const questions: Record<Asks, Question> = { now: nowQuestion(facts), without: withoutQuestion(plan, to), stay: stayQuestion(facts) }
  const yes = async () => {
    const isStay = asks === 'stay'
    if (!await asking.ask(() => isStay ? goBack(plan.id) : hurryMove(plan.id), isStay ? 'Legan couldn’t go back. Try again.' : 'Legan couldn’t ask for this. Try again.')) return
    setAsks(null)
    if (isStay) navigate(hubPath(from.machine))
  }
  const chooseAgain = async () => {
    const { path } = getRoute()
    let left = 'over'
    if (await asking.ask(async () => { left = await leaveMove(plan.id) }, 'Legan couldn’t go back. Try again.') && getRoute().path === path) navigate(hubPath(from.machine, left === 'over' ? { show: 'move', choose: plan.hub.machine } : {}))
  }
  const act = async (one: KeepsAct) => {
    setNotLeft(null)
    if (paying.act(one)) return
    if (one.does === 'accounts') toAccounts()
    else if (one.does === 'without') setAsks('without')
    else if (one.does === 'open') navigate(computerPath(one.machine))
    else if (one.does === 'help') bringIn(one.machine)
    else if (one.does === 'leave_out') setNotLeft(await leave(one.machine))
    else if (one.does === 'again') void asking.ask(() => askAgain(plan.id, from.machine), `Legan couldn’t ask ${old.name}. Try again.`)
  }
  const busy = asking.busy || paying.asking.busy
  const pay: ComponentProps<typeof KeepsPart>['onPay'] = (one, yes) => {
    setNotLeft(null)
    void paying.pair(one.pair, one.to, yes)
  }
  const asksNow = asks === 'stay' ? offers.stay : asks === 'now' ? offers.now || old.away : from.missing.length > 0
  const trying = { busy, failed: asks ? null : asking.failed ?? paying.asking.failed ?? notLeft }
  const dialog = <>{paying.dialog}{asks && asksNow && <QuestionDialog question={questions[asks]} danger={asks === 'now'} trying={asking} onYes={() => { void yes() }} onClose={() => setAsks(null)} />}</>
  const costs = costsOf(from.missing, to, paying.spare, { waits: false, others: paying.others })
  if (step === 'accounts') return (
    <div className="hubt-parts" data-setup data-move {...keeping}>
      {accounts}
      {costs.length > 0 && <KeepsPart title={COSTS} keeps={costs} nothing={false} main={false} trying={{ busy, failed: paying.asking.failed }} onAct={one => { void act(one) }} onPay={pay} />}
      <section aria-labelledby="hubt-then">
        <header><h2 id="hubt-then">When you move</h2></header>
        <PressPart press={pressOf({ ...facts, had, usable })} to={to} main={main} stay={offers.stay ? old.name : null} trying={costs.length ? { busy, failed: asks ? null : asking.failed ?? notLeft } : trying} onMove={() => { void asking.ask(() => startMove(plan), 'Legan couldn’t start the move. Try again.') }} onStay={() => setAsks('stay')} onAgain={() => { void chooseAgain() }}>
          {codes && <Codes text={codes} onInvite={onInvite} />}
          {unknown && <Note icon="people" text={unknown} />}
          {devices && <Note icon="computer" text={devices} />}
        </PressPart>
      </section>
      {dialog}
    </div>
  )
  const inIt = inMove(plan, old.name)
  const keeps = keepsOf({
    ...facts, spare: paying.spare, others: paying.others, models: modelsOf(record),
    help: (entry, one) => standingIn(entry, computers.find(({ id }) => id === one.id)!, { name: to, on: plan.hub.state === 'on' }, NONE, inIt),
  })
  const nothing = nothingToDo(plan, keeps, !!codes || !!unknown || !!uses.devices?.length, plan.hub.state !== 'on' && plan.hub.state !== 'turning_on')
  return (
    <div className="hubt-parts" data-setup data-move {...keeping}>
      <KeepsPart title={keepsTitle(step, old, to)} keeps={keeps} nothing={nothing} main={main} trying={trying} onAct={one => { void act(one) }} onPay={pay}>
        {(offers.now || offers.stay) && <>
          {offers.now && <Button onClick={() => setAsks('now')}>Turn off now</Button>}
          {offers.stay && <Button kind="ghost" onClick={() => setAsks('stay')}>Stay on {old.name}</Button>}
        </>}
      </KeepsPart>
      {!from.stays && from.missing.length > 0 && accounts}
      {(codes || unknown || devices) && <section aria-labelledby="hubt-codes">
        <header><h2 id="hubt-codes">{!codes && !unknown ? 'Your own devices' : devices ? 'Teammates and your own devices' : 'Teammates'}</h2></header>
        {codes && <Codes text={codes} onInvite={onInvite} />}
        {unknown && <Note icon="people" text={unknown} />}
        {devices && <Note icon="computer" text={devices} />}
      </section>}
      {dialog}
    </div>
  )
}

export function MoveEnd({ plan, main, onInvite }: { plan: MovePlan; main: boolean; onInvite: () => void }) {
  const { computers, hub, old, to } = useOld(plan)
  const asking = useAsking()
  const own = useMyHubs().find(({ machine }) => machine === plan.hub.machine)
  const paying = useAccountActs(plan, own ? heldOn(own) : NONE, own, to)
  const set = useStore(s => setToHub(s, plan.from.machine).join('\n'))
  const keeps = [...setKeeps(set ? set.split('\n') : [], old, old.name), ...endKeeps({ from: { ...plan.from, missing: notOnHub(plan.from.missing, own?.asks) } }, to, modelsOf(hub), paying.spare, paying.others)]
  const open = keeps.length > 0 && <KeepsPart title="What is still open" keeps={keeps} nothing={false} main={false} trying={paying.asking} onAct={paying.act} onPay={(one, yes) => { void paying.pair(one.pair, one.to, yes) }} />
  return <><EndNote open={open} old={old.name} onOld={() => navigate(hubPath(plan.from.machine))} end={endOf({ plan, onOld: usersOf(hub), computers, old, to, uses: usesOf(hub), oldAccounts: hub?.accounts ?? NONE })} main={main} trying={asking} onInvite={onInvite} onDone={() => { void asking.ask(() => endPlan(plan.id), 'Legan couldn’t save this. Try again.') }} />{paying.dialog}</>
}

export function HubAsks({ hub: { machine, asks }, name, drawn, ended, onGone }: { hub: Hub; name: string; drawn: readonly HubPlanMissing[]; ended: readonly HubPlanMissing[]; onGone: () => void }) {
  const { busy, failed, ask } = useAsking()
  const had = useRef(false)
  const keeps = asksOn(asks, drawn, name, otherAccounts(useAccounts(), machine), ended)
  const isOpen = keeps.length > 0
  const gone = useEffectEvent(onGone)
  useLayoutEffect(() => {
    if (isOpen || !had.current) return
    had.current = false
    gone()
  }, [isOpen])
  return isOpen && (
    <div className="hubt-move-end" onFocus={() => { had.current = true }} onBlur={() => { had.current = false }}>
      <KeepsPart id="hubt-asks" title={COSTS} keeps={keeps} nothing={false} main={false} trying={{ busy, failed }} onAct={() => navigate(ROUTER)}
        onPay={({ pair, to }, yes) => { void ask(() => payOnHub(machine, pair, to, yes), 'Legan couldn’t save this. Try again.') }} />
    </div>
  )
}

export const moveTitle = (plan: MovePlan, name: string): string | null => {
  const step = moveStepOf(plan)
  return step === 'accounts' ? `Add your accounts on ${shortName(name)}` : step === 'moving' ? `Moving to ${shortName(name)}` : step === 'back' ? `Going back to ${shortName(name)}` : null
}
