import { Button, ModelLogo, Tooltip } from '../../../design-system/index.ts'
import { useTime } from '../../../lib/presentation.ts'
import { Caption, Dot, Meter, MoreComputers, Slab, Sprite, around, at, px } from './HubThings.tsx'
import { brief, fitting } from './brief.ts'
import { useKeepsFocus } from './keepsFocus.ts'
import { useShown } from './live.ts'
import { isSame, type Pane } from './panes.ts'
import { cutToFit, nextOf, type AccountTile, type HubTable as Table, type OnTable } from './tableFacts.ts'
import { accountLine, computerLine, reachOf, tableLayout, type Room, type Spot, type TableLayout } from './tableLayout.ts'
import type { Flow } from './workNow.ts'

export type TableDoes = { act: (computer: Pick<OnTable, 'id'>) => void; blocked: string | undefined; more: (list: 'computers' | 'accounts') => void; add: () => void; open: (pane: Pane) => void; see: (machine: string) => void }

const FITS_A_CAPTION = 14

const holderOf = (name: string): string => name.length > FITS_A_CAPTION ? 'the hub' : name

export type Lights = { picked: Pane | null; open: (pane: Pane) => void; shine: (pane: Pane | null) => void; dims: (pane: Pane) => boolean }

type Shown = { computers: OnTable[]; moreComputers: number; accounts: AccountTile[]; moreAccounts: number; joined: number }

export function shownOn(table: Table): Shown {
  const computers = cutToFit(table.computers, nextOf(table.computers)?.id)
  const accounts = cutToFit(table.accounts)
  const joined = computers.shown.filter(({ state }) => state === 'joined' || state === 'cut').length
  const allJoined = computers.rest.length > 0 && computers.rest.every(({ state }) => state === 'joined' || state === 'cut')
  return { computers: computers.shown, moreComputers: computers.rest.length, accounts: accounts.shown, moreAccounts: accounts.rest.length, joined: joined + Number(allJoined) }
}

export function placesFor(table: Table, room: Room, news: boolean): { shown: Shown; layout: TableLayout } {
  const shown = shownOn(table)
  const { computers, moreComputers, accounts, joined } = shown
  const slots = computers.length + Number(moreComputers > 0)
  const reasons = computers.some(({ state, says, act }) => state !== 'joined' && says && act)
  return { shown, layout: tableLayout({ room, hub: table.shape, joined, waiting: slots - joined, tiles: accounts.length + 1, news, reasons }) }
}

function Opens({ name, pane, lights, size }: { name: string; pane: Pane; lights: Lights; size: ReturnType<typeof around> }) {
  const [on, off] = [() => lights.shine(pane), () => lights.shine(null)]
  return <Button kind="ghost" className="hubt-open" aria-expanded={isSame(lights.picked, pane)} onClick={() => lights.open(pane)} aria-label={name} style={size} onMouseEnter={on} onMouseLeave={off} onFocus={on} onBlur={off} />
}

const underHeight = ({ says, act }: Pick<OnTable, 'says' | 'act'>): number => 21 + (says ? 19 : 0) + (act ? 30 : 0)

function ComputerUnder({ computer, next, does, layout: { drop, label, line, small } }: { computer: OnTable; next: boolean; does: TableDoes; layout: TableLayout }) {
  const { state, says, act, why, name, stuck } = computer
  const told = state === 'refused' || stuck ? why : null
  const text = says && (small ? brief(says.text) : fitting(says.text, line, !!says.tone))
  const keeps = useKeepsFocus<HTMLDivElement>()
  return (
    <div className="hubt-under" {...keeps} style={{ top: px(drop), maxWidth: px(line) }}>
      <b style={{ maxWidth: px(label) }}>{name}</b>
      {says && (says.tone ? <Tooltip label={told}><span role="status" data-tells={!!told || undefined}><Dot tone={says.tone}>{text}</Dot></span></Tooltip> : <span className="hubt-says">{text}</span>)}
      {act && <Button size="sm" kind={next ? 'primary' : 'secondary'} disabledReason={does.blocked} aria-label={`${act}: ${name}`} onClick={() => does.act(computer)}>{act}</Button>}
    </div>
  )
}

export function Account({ account, spot, layout, on, lights }: { account: AccountTile; spot: Spot; layout: TableLayout; on: boolean; lights: Lights }) {
  const time = useTime()
  const { id, name, kind, marks: [model, agent], left, rests, usable, says } = account
  const { small, tight, tileLabel } = layout
  const text = small ? time(brief(says.text)) : fitting(time(says.text), tileLabel, !!says.tone)
  const reach = 40 * spot.k
  return (
    <li className="hubt-account" style={at(spot)} data-dim={!usable || rests || lights.dims({ is: 'account', id }) || undefined} data-off={!on || undefined}>
      <Sprite shape="tile" k={spot.k} />
      <span className="hubt-mark" style={{ transform: `translate(-50%, -50%) translateY(${px(-7.2 * spot.k)}) scaleY(.62)` }}><ModelLogo model={model} {...(agent !== null && { agent })} size={30 * spot.k} /></span>
      <div className="hubt-acc" data-small={small || undefined} data-tight={tight || undefined} style={small ? { maxWidth: px(tileLabel) } : { width: px(tileLabel) }}>
        <b><span>{name}</span>{!small && !tight && kind !== says.text && <span>{kind}</span>}</b>
        {!small && left !== null && <Meter left={left} />}
        {says.tone ? <Dot tone={says.tone}>{text}</Dot> : <span className="hubt-says">{text}</span>}
      </div>
      <Opens name={`Open ${name}`} pane={{ is: 'account', id }} lights={lights} size={small ? around(tileLabel + 8, 100, 72) : { ...around(reach + (tight ? 40 : 62) + tileLabel + 6, layout.tileHeight, layout.tileHeight / 2), left: px(-reach) }} />
    </li>
  )
}

export function LastTile({ more, spot, layout, does }: { more: number; spot: Spot; layout: TableLayout; does: Pick<TableDoes, 'more' | 'add'> }) {
  const { small, tight, tileLabel } = layout
  const size = around(66 * spot.k, 44 * spot.k, 26 * spot.k)
  return (
    <li className="hubt-account" style={at(spot)}>
      {more > 0
        ? <Button kind="ghost" className="hubt-more" style={size} aria-label={`Show ${more} more account${more === 1 ? '' : 's'}`} onClick={() => does.more('accounts')}>+{more}</Button>
        : <Button kind="ghost" icon="plus" className="hubt-more hubt-add" onClick={does.add} style={size} aria-label="Add an AI account" />}
      <div className="hubt-acc" data-small={small || undefined} data-tight={tight || undefined} aria-hidden="true" style={small ? { maxWidth: px(tileLabel) } : { width: px(tileLabel) }}>
        <b>{more > 0 ? `${more} more` : small ? 'Add' : 'Add an AI account'}</b>
        {!more && !small && !tight && <span className="hubt-says hubt-whole">Your subscription, an API key or a local model.</span>}
      </div>
    </li>
  )
}

export function Pulse({ d, out, late }: { d: string; out: boolean; late: number }) {
  return <g className="hubt-pulse" data-out={out || undefined} style={{ animationDelay: `${-late * 0.9}s` }}><path pathLength={100} d={d} /><path pathLength={100} d={d} /></g>
}

type TableProps = { table: Table; room: Room; news: boolean; on: boolean; main: string | null; does: TableDoes; flows: readonly Flow[]; lit: Flow | null; onLit: (flow: Flow | null) => void; picked: Pane | null }

export function HubTable({ table, room, news, on, main, does, flows, lit: hovered, onLit, picked }: TableProps) {
  const time = useTime()
  const shown = useShown()
  const { shown: { computers, moreComputers, accounts, moreAccounts, joined }, layout } = placesFor(table, room, news)
  const { small, tight, hub, slab, tiles, drop, label, line, hubDrop, hubLabel, height, caption } = layout
  const { width } = room
  const wayOf = (pane: Pane | null): Flow | null => {
    const way = pane && { computer: pane.is === 'computer' ? pane.id : null, account: pane.is === 'account' ? pane.id : null }
    return way && flows.some(flow => (pane!.is === 'computer' ? flow.computer : flow.account) === pane!.id) ? way : null
  }
  const lit = hovered ?? wayOf(picked)
  const isLit = (flow: Flow) => !lit || ((lit.computer === null || lit.computer === flow.computer) && (lit.account === null || lit.account === flow.account))
  const moving = flows.filter(isLit)
  const lights: Lights = {
    picked, open: does.open,
    shine: pane => onLit(wayOf(pane)),
    dims: ({ is, id }) => lit !== null && moving.length > 0 && !moving.some(flow => (is === 'computer' ? flow.computer : flow.account) === id),
  }
  const lines = [
    ...computers.slice(0, joined).map((computer, i) => ({ id: `computer ${computer.id}`, d: computerLine(layout, i, joined), live: on && computer.lit && computer.state !== 'cut', out: false, flow: moving.findIndex(flow => flow.computer === computer.id) })),
    ...accounts.map((account, i) => ({ id: `account ${account.id}`, d: accountLine(layout, i), live: on && account.usable && !account.rests, out: true, flow: moving.findIndex(flow => flow.account === account.id) })),
  ]
  const holder = tight ? 'the hub' : holderOf(table.name)
  return (
    <div className="hubt-stage" role="group" aria-label={`The hub on ${table.name} and what uses it`} tabIndex={-1} data-off={!on || undefined} style={{ height: px(height) }}>
      <Slab place={slab} width={width} height={height} />
      <Caption x={slab.left + (small ? 14 : 24)} y={caption} icon="shield">Private network on Tailscale</Caption>
      <svg className="hubt-lines" width={width} height={height} aria-hidden="true">
        {lines.map(({ id, d, out }) => <path key={id} className="hubt-groove" data-out={out || undefined} d={d} />)}
        {lines.map(({ id, d, live, flow }) => (live || (on && flow >= 0)) && <path key={id} className="hubt-wire" data-used={flow >= 0 || undefined} d={d} />)}
        {on && shown && lines.map(({ id, d, out, flow }) => flow >= 0 && <Pulse key={`${id} ${d}`} d={d} out={out} late={flow} />)}
      </svg>
      <ul className="hubt-list" aria-label="Your other computers">
        {computers.map((computer, i) => {
          const spot = layout.computers[i]!
          return (
            <li key={computer.id} className="hubt-thing" style={at(spot)} data-dim={computer.state === 'unable' || lights.dims({ is: 'computer', id: computer.id }) || undefined}>
              <Sprite shape={computer.shape} k={spot.k} on={computer.lit && computer.state !== 'unable'} />
              <Opens name={`Open ${computer.name}`} pane={{ is: 'computer', id: computer.id }} lights={lights} size={around(Math.max(label + 8, line + 2), reachOf(computer.shape, spot.k) + drop + underHeight(computer) + 10, reachOf(computer.shape, spot.k) + 4)} />
              <ComputerUnder computer={computer} next={computer.id === main} does={does} layout={layout} />
            </li>
          )
        })}
        {moreComputers > 0 && <li><MoreComputers count={moreComputers} spot={layout.computers[computers.length]!} drop={drop} label={label} onOpen={() => does.more('computers')} /></li>}
      </ul>
      <div className="hubt-thing" data-hub style={at(hub)}>
        {on && <span className="hubt-spill" />}
        <Sprite shape={table.shape} k={hub.k} on={on} />
        <Opens name={`Open ${table.name}, the hub`} pane={{ is: 'hub', id: null }} lights={lights} size={around(hubLabel + 8, reachOf(table.shape, hub.k) + hubDrop + 50, reachOf(table.shape, hub.k) + 4)} />
        <div className="hubt-under" style={{ top: px(hubDrop), maxWidth: px(hubLabel) }}>
          <b><span className="hubt-tag">Hub</span><span>{table.name}</span></b>
          {(!small || table.says.tone) && (table.says.tone ? <Dot tone={table.says.tone}>{time(table.says.text)}</Dot> : <span className="hubt-says">{table.says.text}</span>)}
        </div>
      </div>
      {!small && <Caption x={Math.min(tiles[0]!.x - 33 * tiles[0]!.k, width - 220)} y={caption} icon="server">{accounts.length ? `Kept on ${holder}, never in Legan` : `Keys stay on ${holder}, never in Legan`}</Caption>}
      <ul className="hubt-list" aria-label="AI accounts on the hub" data-accounts tabIndex={-1}>
        {accounts.map((account, i) => <Account key={account.id} account={account} lights={lights} spot={tiles[i]!} layout={layout} on={on} />)}
        <LastTile more={moreAccounts} spot={tiles.at(-1)!} layout={layout} does={does} />
      </ul>
    </div>
  )
}
