import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { HeldAccount, Hub, HubAccount, HubPlan } from '../../../../../shared/index.ts'
import { Button, Callout, Icon, ModelLogo, SettingsSection, SidePane } from '../../../design-system/index.ts'
import { AGENTS, anyAgent } from '../../../lib/agent/computer.ts'
import { leganCommand } from '../../../lib/agent/fixes.ts'
import { agentServed, hubSources } from '../../../lib/hubs/hubs.ts'
import { windowRows } from '../../../lib/planWindows/planWindows.ts'
import { useTime } from '../../../lib/presentation.ts'
import { useStore } from '../../../lib/store.ts'
import { whenText } from '../../../lib/when.ts'
import { actions } from '../../../shell/actions.ts'
import { addHubAccount, askAboutAccount, chooseWork } from '../HubAccountDialog.tsx'
import { isToConnect, removeAccount, signInWords } from '../hubAccountActs.ts'
import { cancelJoin, stopUsing } from '../hubCallers.ts'
import { connect } from '../hubConnect.ts'
import { joiningTrusts, TRUST, callerRows, kindsUsing, logText, refusalText, servesLegan, servesText, type HubView } from '../hubFacts.ts'
import { Guests } from '../hubGuests.tsx'
import { HubMessage } from '../hubMessage.tsx'
import { elsewhereText, helpOf, kindsHere, noteAnswer, titleOf, windowsOf, works, type SignIn } from '../hubHeld.ts'
import type { HoldsRead } from '../hubHolds.ts'
import { HUB_WORDS, figure, requestCount } from '../hubTokens.ts'
import type { WeekRead } from '../hubUsage.tsx'
import { useMyComputers, useMyHubs } from '../mine.ts'
import { AtItsLimit } from '../order/AtItsLimit.tsx'
import { useTailscale, type OnTailscale } from '../tailscaleAsking.ts'
import { blocksJoining, waitsForMac } from '../tailscaleSignIn.ts'
import { ROUTER, computerPath } from '../moved.ts'
import { SignInPart } from './HubSignIn.tsx'
import { Dot, Meter } from './HubThings.tsx'
import type { TableDoes } from './HubTable.tsx'
import type { Joining } from './joining.ts'
import { useKeepsFocus } from './keepsFocus.ts'
import type { TailscaleBook } from '../tailscaleBook.ts'
import type { Look } from './looks.ts'
import { canLeave } from './planFacts.ts'
import { approvedOn, usedIn, type Pane } from './panes.ts'
import type { Standing } from './stays.ts'
import type { AccountTile, Failed, HubTable, Says } from './tableFacts.ts'

export type HubNow = {
  hub: Hub
  view: HubView
  table: HubTable
  held: readonly HeldAccount[]
  read: HoldsRead
  question: (account: SignIn) => string | null
  week: WeekRead
  standing: Standing
  going: ReadonlySet<string>
  failed: Failed
  leave: Joining['leave']
  startedAt: string | null
  now: Date
  does: TableDoes
  own: OnTailscale
  look: Look
  book: TailscaleBook
  plan: HubPlan | undefined
  main: string | null
  part: string | undefined
  allCounts: () => void
  invite: () => void
  unnamed: () => void
}

type Fact = [name: string, value: ReactNode]

function Facts({ rows }: { rows: (Fact | false | null | undefined | '')[] }) {
  const shown = rows.filter(row => !!row)
  return shown.length > 0 && <dl className="hubt-facts">{shown.map(([name, value], i) => <div key={i}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
}

const SaysText = ({ says: { tone, text, more } }: { says: Says }) => tone ? <Dot tone={tone}>{text}</Dot> : <span>{more ? `${text}, ${more}` : text}</span>

function Top({ mark, title, children }: { mark: ReactNode; title: ReactNode; children: ReactNode }) {
  return <div className="hubt-pane-top"><span className="hubt-pane-mark">{mark}</span><div><b role="status">{title}</b>{children}</div></div>
}

const Section = ({ title, description, actions: right, children }: { title: string; description?: ReactNode; actions?: ReactNode; children?: ReactNode }) =>
  <SettingsSection size="sm" title={title} description={description} actions={right}>{children}</SettingsSection>

const BY: Record<Pane['is'], string> = { hub: 'Computers', computer: 'Accounts', account: 'Computers' }

function ThisWeek({ pane, week: { answer, busy, again }, gone, all }: { pane: Pane; week: WeekRead; gone: string | null; all?: () => void }) {
  const time = useTime()
  if (answer && !answer.week && !answer.error) return null
  const used = answer?.week && usedIn(answer.week, pane)
  return (
    <Section title="This week" actions={all && !!answer?.week?.first && <Button size="sm" onClick={all}>All counts</Button>}>
      {!answer && <p role="status">Loading token counts…</p>}
      {answer?.error && <p role="alert">{answer.error} <Button size="sm" disabledReason={busy ? 'Trying again…' : undefined} onClick={again}>Try again</Button></p>}
      {used && (used.requests ? <>
        <Facts rows={[['Requests', figure(used.requests)], ['Tokens', used.tokens === null ? 'Not counted' : figure(used.tokens)]]} />
        {used.shares.length > 0 && <><h3>{BY[pane.is]}, by tokens</h3><Facts rows={used.shares.map(({ name, percent }) => [name, percent])} /></>}
        {used.notCounted > 0 && <p>{requestCount(used.notCounted)} not counted.</p>}
      </> : <p>{answer.week!.first ? 'No requests this week.' : HUB_WORDS.never.description}</p>)}
      {used && gone && <p>{time(`These are the counts up to ${gone}, when Legan last heard from the hub.`)}</p>}
    </Section>
  )
}

function Limits({ account, now }: { account: SignIn; now: Date }) {
  const time = useTime()
  const rows = windowRows(windowsOf(account), now)
  return (
    <Section title="Limits">
      {rows.map(({ id, name, left, says, asOf }) => (
        <div key={id} className="hubt-limit">
          <p><span>{name}</span>{left !== null && <b>{left}% left</b>}</p>
          {left !== null && <Meter left={left} />}
          <p>{time(`${says}${says.endsWith('.') ? '' : '.'} Reported ${asOf}.`)}</p>
        </div>
      ))}
      {!rows.length && <p>What is left: not reported.</p>}
    </Section>
  )
}

function SignInActs({ hub, name, account }: { hub: string; name: string; account: SignIn }) {
  const [busy, setBusy] = useState(false)
  const title = titleOf(account)
  const again = signInWords(account)
  if (!again && !isToConnect(account)) return null
  const press = async () => {
    setBusy(true)
    await connect(hub, name, account)
    setBusy(false)
  }
  return (
    <div className="hubt-pane-acts">
      {again ? <Button size="sm" aria-label={`${again}: ${title}`} onClick={() => addHubAccount(hub, account.agent)}>{again}</Button>
        : <Button size="sm" kind="primary" loading={busy} aria-label={`Connect ${title}`} onClick={press}>Connect</Button>}
    </div>
  )
}

function Ask({ hub, account, asks }: { hub: string; account: SignIn; asks: string }) {
  return (
    <div className="hubt-pane-ask">
      <p><b>{asks}</b>Until you choose, nothing changes.</p>
      <div className="hubt-pane-acts">
        <Button size="sm" kind="primary" aria-label={`Choose work for ${account.name}`} onClick={() => askAboutAccount(hub, account.source!)}>Choose</Button>
        <Button size="sm" aria-label={`Not now: ${account.name}`} onClick={() => noteAnswer(hub, account)}>Not now</Button>
      </div>
    </div>
  )
}

function SignInPane({ account, tile, at }: { account: SignIn; tile: AccountTile; at: HubNow }) {
  const { hub: { machine }, table: { name }, now, question } = at
  const time = useTime()
  const kinds = useStore(s => kindsHere(machine, account, s.computer?.routes))
  const help = helpOf(account, name)
  const asks = question(account)
  return (
    <>
      <Top mark={<ModelLogo agent={account.agent} size={22} />} title={tile.kind}><SaysText says={{ ...tile.says, text: time(tile.says.text) }} /></Top>
      {help && <p>{help}</p>}
      <SignInActs hub={machine} name={name} account={account} />
      {asks && <Ask hub={machine} account={account} asks={asks} />}
      {!asks && (works(account) || kinds) && (
        <Section title="What goes where" actions={<Button size="sm" aria-label={`Choose work: ${titleOf(account)}`} onClick={() => chooseWork(machine, account.source!)}>Choose work</Button>}>
          <p>{kinds ? `Set to use this account on ${name}: ${kinds}.` : `No kind of work is set to use this account on ${name}.`}</p>
        </Section>
      )}
      {account.kind === 'subscription' && account.state !== 'missing' && account.state !== 'disconnected' && <Limits account={account} now={now} />}
      {account.source && <AtItsLimit agent={account.agent} one={{ source: account.source }} name={account.name} />}
      <Section title="Access">
        <Facts rows={[account.who && ['Signed in as', account.who], ['Who can use it', 'Only you'], account.alsoOn.length > 0 && ['Also signed in on', new Intl.ListFormat('en').format(account.alsoOn)]]} />
        {account.alsoOn.length > 0 && <p>It’s one account, and Legan can use it on each computer.</p>}
        <p>{account.kind === 'subscription' ? elsewhereText(account.agent, name) : `${AGENTS[account.agent].label} on ${name} uses this key or token itself. It stays there, and Legan never gets it.`}</p>
      </Section>
      {!isToConnect(account) && <div className="hubt-pane-end"><Button size="sm" aria-label={`Remove from the hub: ${titleOf(account)}`} onClick={() => removeAccount(machine, name, account)}>Remove from the hub</Button></div>}
    </>
  )
}

function OwnPane({ account, tile, order, at }: { account: HubAccount; tile: AccountTile; order: string | null; at: HubNow }) {
  const { table: { name }, week, standing, hub } = at
  const time = useTime()
  const { id, kind, label } = account
  const agent = agentServed(account.form)
  return (
    <>
      <Top mark={<ModelLogo model={tile.marks[0]} {...(tile.marks[1] !== null && { agent: tile.marks[1] })} size={22} />} title={tile.kind}><SaysText says={{ ...tile.says, text: time(tile.says.text) }} /></Top>
      <Section title="Access">
        <Facts rows={[['Works with', servesText(account)], ['Who can use it', hub.guests?.some(({ removed }) => !removed) ? 'Your computers and teammates' : 'Your computers'], order && ['Order on this hub', order]]} />
        <p>{kind === 'key' ? `The key stays on ${name}, and Legan never gets it.` : `Its address stays on ${name}, and Legan never gets it.`}</p>
      </Section>
      {agent && <AtItsLimit agent={agent} one={{ source: `${agent}/hub/${hub.machine}`, account: id }} name={label} />}
      <ThisWeek pane={{ is: 'account', id }} week={week} gone={standing.gone} />
      <Section title={`Change it on ${name}`}>
        <p>In Terminal there, <code>{leganCommand('hub switch')}</code> with the name {label} and <code>{account.on ? 'off' : 'on'}</code> turns it {account.on ? 'off' : 'on'}. <code>{leganCommand('hub remove')}</code> with its name deletes it{kind === 'key' ? ' and its key' : ''} from the hub.</p>
      </Section>
    </>
  )
}

const PLACES = ['First', 'Second', 'Third']

function orderOf({ accounts }: Hub, account: HubAccount): string | null {
  const same = accounts.filter(({ on, form }) => on && form === account.form)
  const place = same.indexOf(account)
  return same.length < 2 || place < 0 ? null : PLACES[place] ?? `Number ${place + 1}`
}

function AccountPane({ id, at }: { id: string; at: HubNow }) {
  const tile = at.table.accounts.find(one => one.id === id)
  const own = at.hub.accounts.find(one => one.id === id)
  const held = at.held.find(one => one.id === id)
  if (!tile || !held) return null
  if (own) return <OwnPane account={own} tile={tile} order={orderOf(at.hub, own)} at={at} />
  return held.agent !== null && <SignInPane account={held as SignIn} tile={tile} at={at} />
}

function CallerActs({ id, name, at, act, blocked = false, children }: { id: string; name: string; at: HubNow; act: string | null; blocked?: boolean; children?: ReactNode }) {
  const [failed, setFailed] = useState<string | null>(null)
  const [left, setLeft] = useState(false)
  const keeps = useKeepsFocus<HTMLDivElement>(left ? null : 'button')
  const { hub, table, does } = at
  const computers = useMyComputers()
  const hubs = useMyHubs()
  const row = callerRows(hub, hubs, computers, at.now).find(({ machine }) => machine === id)
  const state = table.computers.find(one => one.id === id)?.state
  const going = at.going.has(id) || state === 'joining' || state === 'waits'
  const leaves = !at.going.has(id) && canLeave(at.plan, id)
  const cancels = !leaves && (going || row?.actions.includes('cancel'))
  const stops = !going && !leaves && row?.actions.includes('stop')
  const uses = !going && !blocked && row?.actions.some(action => action === 'use' || action === 'again') ? act ?? (at.plan || state === 'later' ? null : 'Try again') : null
  const cancel = async () => {
    setFailed(null)
    setFailed(await cancelJoin(id))
  }
  const leave = async () => {
    setFailed(null)
    setLeft(true)
    setFailed(await at.leave(id))
  }
  return (
    <div className="hubt-pane-way" role="group" aria-label={name} {...keeps}>
      {children}
      {failed && <p role="alert" className="pc-problem">{failed}</p>}
      {(uses || cancels || leaves || stops) && <div className="hubt-pane-acts">
        {uses && <Button size="sm" kind={at.main === id ? 'primary' : 'secondary'} disabledReason={does.blocked} aria-label={`${uses}: ${name}`} onClick={() => { setLeft(false); does.act({ id }) }}>{uses}</Button>}
        {cancels && <Button size="sm" disabledReason={row?.actions.includes('cancel') ? undefined : 'Joining…'} aria-label={`Cancel: ${name}`} onClick={cancel}>Cancel</Button>}
        {leaves && <Button size="sm" aria-label={`Leave out: ${name}`} onClick={leave}>Leave out</Button>}
        {stops && <Button size="sm" aria-label={`Stop using the hub: ${name}`} onClick={() => stopUsing(at.hub, at.view, id, name)}>Stop using the hub</Button>}
      </div>}
    </div>
  )
}

const NOT_USED = 'Doesn’t use this hub'

const REACH = { part: 'hub', list: ROUTER, one: computerPath } as const

function SignInBox({ id, look: { turn, take }, children }: { id: string; look: Look; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!take(id, box.current!)) return
    const target = box.current!.querySelector<HTMLElement>('.hubt-acts button') ?? box.current!.querySelector<HTMLElement>('b[tabindex]')
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'nearest' })
  }, [turn, take, id])
  return <div ref={box} className="hubt-pane-sign" data-part={`tailscale:${id}`}>{children}</div>
}

function ComputerPane({ id, at }: { id: string; at: HubNow }) {
  const { hub, table, week, standing, now, view, look, book } = at
  const computer = table.computers.find(one => one.id === id)
  const known = useMyComputers().find(one => one.id === id)
  const on = useTailscale(book, { computer: known, machine: id, name: known?.name ?? '', hub: table.name })
  const { Computers: Reach } = actions
  if (!computer) return null
  const { name, state, says, why, act, atMac } = computer
  const blocked = !!blocksJoining(on.state, name)
  const told = blocked || !!atMac && !!on.view && waitsForMac(on.state?.tailscale, known?.os)
  const title = says ? <SaysText says={says} /> : NOT_USED
  const caller = hub.callers.find(({ machine }) => machine === id)
  const joined = caller?.state === 'joined'
  const approved = joined ? approvedOn(caller.join, now) : null
  return (
    <>
      <Top mark={<Icon name="computer" size={20} />} title={title}>{known?.os && <span>{known.os}</span>}</Top>
      {joined && view.state !== 'online' && <Callout tone="pending" size="sm">{name} can’t use your AI accounts until the hub on {table.name} is back.</Callout>}
      {known && on.view && <SignInBox id={id} look={look}><SignInPart on={on} computer={known} quiet={at.main !== id} /></SignInBox>}
      <CallerActs key={id} id={id} name={name} at={at} act={act} blocked={blocked}>{!told && why !== `${NOT_USED}.` && <p className={state === 'refused' ? 'pc-problem' : undefined}>{why}</p>}</CallerActs>
      {!joined && state !== 'unable' && <p>{joiningTrusts()}</p>}
      {approved && <Section title="Access"><Facts rows={[['Approved', approved]]} /></Section>}
      {joined && Reach && <Reach at={REACH} id={id} />}
      {joined && <ThisWeek pane={{ is: 'computer', id }} week={week} gone={standing.gone} />}
    </>
  )
}

function HubPane({ at }: { at: HubNow }) {
  const { hub, view, table, held, read, week, standing, going, failed, startedAt, now, allCounts, invite, unnamed, own, look } = at
  const { name } = table
  const time = useTime()
  const holder = useMyComputers().find(({ id }) => id === hub.machine)
  const keeps = useKeepsFocus<HTMLDivElement>()
  const kinds = useStore(s => kindsUsing(hubSources(hub.machine), s.computer?.routes))
  const serves = hub.accounts.some(servesLegan) || held.some(works)
  const local = hub.accounts.filter(({ kind, on }) => on && kind === 'local').map(({ label }) => label)
  const self = hub.callers.find(({ machine }) => machine === hub.machine)
  const problem = self && !table.need && !going.has(hub.machine) ? failed[hub.machine]?.text ?? (self.refusal && refusalText(self.refusal, name, name)) : null
  return (
    <>
      <Top mark={<Icon name="server" size={20} />} title={<Dot tone={standing.on ? 'review' : 'pending'}>{time(standing.on ? 'On' : standing.since ?? 'Off')}</Dot>}>{holder?.os && <span>{holder.os}</span>}</Top>
      {holder && own.view && <SignInBox id={hub.machine} look={look}><SignInPart on={own} computer={holder} quiet={at.main !== hub.machine} /></SignInBox>}
      <div className="hubt-pane-way" {...keeps}>
        <p>{time(view.line)}</p>
        {read.failed && <Callout tone="error" size="sm" title="Couldn’t load the signed-in accounts"><span role="alert">{read.failed}</span> <Button size="sm" onClick={read.again}>Try again</Button></Callout>}
      </div>
      {held.length > 0 && !serves && read.known && view.state !== 'offline' && <Callout tone="pending" size="sm" title={`No account for ${anyAgent('hub')}`}>Legan can’t send work through this hub until you turn one on or add one.</Callout>}
      <Section title="What goes through this computer">
        <p>{TRUST}</p>
        <p>{logText(name)}</p>
      </Section>
      <Section title="Hub">
        <Facts rows={[startedAt && ['Started', time(whenText(startedAt, { now }))], ['Address', <code key="address">{hub.address}</code>], hub.version && ['Version', hub.version], local.length > 0 && ['Local models', new Intl.ListFormat('en').format(local)]]} />
        {self && <CallerActs id={hub.machine} name={name} at={at} act={null}>{problem && <p className="pc-problem">{problem}</p>}</CallerActs>}
      </Section>
      <Section title="What goes where" actions={<Button size="sm" to={ROUTER}>Change</Button>}>
        <p>{kinds ? `Set to use this hub: ${kinds}.` : 'No kind of work is set to use only this hub.'}</p>
      </Section>
      <ThisWeek pane={{ is: 'hub', id: null }} week={week} gone={standing.gone} all={allCounts} />
      <Guests hub={hub} view={view} unnamed={unnamed} invite={invite} />
      <HubMessage />
    </>
  )
}

export const isThere = ({ is, id }: Pane, { table, held }: Pick<HubNow, 'table' | 'held'>): boolean =>
  is === 'hub' || (is === 'computer' ? table.computers : held).some(one => one.id === id)

function toPart(body: HTMLElement | null, part: string | undefined) {
  const target = part ? body?.querySelector<HTMLElement>(`[data-part="${CSS.escape(part)}"]`) : null
  if (!target) return
  target.tabIndex = -1
  target.focus({ preventScroll: true })
  target.scrollIntoView({ block: 'start' })
}

export function HubDetail({ pane, at, onClose }: { pane: Pane; at: HubNow; onClose: () => void }) {
  const body = useRef<HTMLDivElement>(null)
  const { part } = at
  const { is, id } = pane
  const title = is === 'hub' ? at.table.name : (is === 'computer' ? at.table.computers : at.table.accounts).find(one => one.id === id)?.name ?? ''
  useEffect(() => toPart(body.current, part), [part])
  return (
    <SidePane id="hub" title={title} onClose={onClose}>
      <div key={`${is} ${id}`} ref={body} className="hubt-pane">
        {is === 'hub' ? <HubPane at={at} /> : is === 'computer' ? <ComputerPane id={id} at={at} /> : <AccountPane id={id} at={at} />}
      </div>
    </SidePane>
  )
}
