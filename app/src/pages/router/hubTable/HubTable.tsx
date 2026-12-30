import { Button, ModelLogo, Tooltip } from '../../../design-system/index.ts'
import { Caption, Dot, MoreComputers, Slab, Sprite, around, at, px } from './HubThings.tsx'
import { useKeepsFocus } from './keepsFocus.ts'
import { cutToFit, shortName, type AccountTile, type HubTable as Table, type OnTable } from './tableFacts.ts'
import { accountLine, computerLine, tableLayout, type Room, type Spot, type TableLayout } from './tableLayout.ts'

export type TableDoes = { act: (computer: OnTable) => void; blocked: string | undefined; more: (list: 'computers' | 'accounts') => void; addTo: string }

type Shown = { computers: OnTable[]; moreComputers: number; accounts: AccountTile[]; moreAccounts: number; joined: number }

export function shownOn(table: Table): Shown {
  const computers = cutToFit(table.computers)
  const accounts = cutToFit(table.accounts)
  const joined = computers.shown.filter(({ state }) => state === 'joined').length
  const allJoined = computers.rest.length > 0 && computers.rest.every(({ state }) => state === 'joined')
  return { computers: computers.shown, moreComputers: computers.rest.length, accounts: accounts.shown, moreAccounts: accounts.rest.length, joined: joined + Number(allJoined) }
}

export function placesFor(table: Table, room: Room, news: boolean): { shown: Shown; layout: TableLayout } {
  const shown = shownOn(table)
  const { computers, moreComputers, accounts, joined } = shown
  const slots = computers.length + Number(moreComputers > 0)
  const reasons = computers.some(({ state, says, act }) => state !== 'joined' && says && act)
  return { shown, layout: tableLayout({ room, hub: table.shape, joined, waiting: slots - joined, tiles: accounts.length + 1, news, reasons }) }
}

function ComputerUnder({ computer, does, drop, label }: { computer: OnTable; does: TableDoes; drop: number; label: number }) {
  const { state, says, act, why, name } = computer
  const keeps = useKeepsFocus<HTMLDivElement>()
  return (
    <div className="hubt-under" {...keeps} style={{ top: px(drop), maxWidth: px(label) }}>
      <b>{name}</b>
      {says && (says.tone ? <Tooltip label={state === 'refused' ? why : null}><span role="status"><Dot tone={says.tone}>{says.text}</Dot></span></Tooltip> : <span className="hubt-says">{says.text}</span>)}
      {act && <Button size="sm" kind={act === 'Approve' ? 'primary' : 'secondary'} disabledReason={does.blocked} aria-label={`${act}: ${name}`} onClick={() => does.act(computer)}>{act}</Button>}
    </div>
  )
}

function Meter({ left }: { left: number }) {
  return <span className="hubt-meter" data-low={left < 15 || undefined} aria-hidden="true"><i style={{ transform: `scaleX(${Math.max(0, Math.min(100, left)) / 100})` }} /></span>
}

function Account({ account, spot, layout, on }: { account: AccountTile; spot: Spot; layout: TableLayout; on: boolean }) {
  const { name, kind, marks: [model, agent], left, rests, usable, says } = account
  const { small, tight, tileLabel } = layout
  return (
    <li className="hubt-account" style={at(spot)} data-dim={!usable || rests || undefined} data-off={!on || undefined}>
      <Sprite shape="tile" k={spot.k} />
      <span className="hubt-mark" style={{ transform: `translate(-50%, -50%) translateY(${px(-7.2 * spot.k)}) scaleY(.62)` }}><ModelLogo model={model} {...(agent !== null && { agent })} size={30 * spot.k} /></span>
      <div className="hubt-acc" data-small={small || undefined} data-tight={tight || undefined} style={small ? { maxWidth: px(tileLabel) } : { width: px(tileLabel) }}>
        <b>{name}{!small && !tight && kind !== says.text && <span>{kind}</span>}</b>
        {!small && left !== null && <Meter left={left} />}
        {says.tone ? <Dot tone={says.tone}>{says.text}</Dot> : <span className="hubt-says">{says.text}</span>}
      </div>
    </li>
  )
}

function LastTile({ more, spot, layout, name, does }: { more: number; spot: Spot; layout: TableLayout; name: string; does: TableDoes }) {
  const { small, tight, tileLabel } = layout
  const size = around(66 * spot.k, 44 * spot.k, 26 * spot.k)
  return (
    <li className="hubt-account" style={at(spot)}>
      {more > 0
        ? <Button kind="ghost" className="hubt-more" style={size} aria-label={`Show ${more} more account${more === 1 ? '' : 's'}`} onClick={() => does.more('accounts')}>+{more}</Button>
        : <Button kind="ghost" icon="plus" className="hubt-more hubt-add" to={does.addTo} style={size} aria-label="Add an AI account" />}
      <div className="hubt-acc" data-small={small || undefined} data-tight={tight || undefined} aria-hidden="true" style={small ? { maxWidth: px(tileLabel) } : { width: px(tileLabel) }}>
        <b>{more > 0 ? `${more} more` : small ? 'Add' : 'Add an AI account'}</b>
        {!more && !small && !tight && <span className="hubt-says">An API key or a model on {shortName(name)}.</span>}
      </div>
    </li>
  )
}

export function HubTable({ table, room, news, on, does }: { table: Table; room: Room; news: boolean; on: boolean; does: TableDoes }) {
  const { shown: { computers, moreComputers, accounts, moreAccounts, joined }, layout } = placesFor(table, room, news)
  const { small, hub, slab, tiles, drop, label, height, caption } = layout
  const { width } = room
  const lines = [
    ...computers.slice(0, joined).map((computer, i) => ({ id: `computer ${computer.id}`, d: computerLine(layout, i, joined), live: on && computer.lit, out: false })),
    ...accounts.map((account, i) => ({ id: `account ${account.id}`, d: accountLine(layout, i), live: on && account.usable && !account.rests, out: true })),
  ]
  const name = shortName(table.name)
  return (
    <div className="hubt-stage" data-off={!on || undefined} style={{ height: px(height) }}>
      <Slab place={slab} width={width} height={height} />
      <Caption x={slab.left + (small ? 14 : 24)} y={caption} icon="shield">Private network on Tailscale</Caption>
      <svg className="hubt-lines" width={width} height={height} aria-hidden="true">
        {lines.map(({ id, d, out }) => <path key={id} className="hubt-groove" data-out={out || undefined} d={d} />)}
        {lines.map(({ id, d, live }) => live && <path key={id} className="hubt-wire" d={d} />)}
      </svg>
      <ul className="hubt-list" aria-label="Your other computers">
        {computers.map((computer, i) => {
          const spot = layout.computers[i]!
          return (
            <li key={computer.id} className="hubt-thing" style={at(spot)} data-dim={computer.state === 'unable' || undefined}>
              <Sprite shape={computer.shape} k={spot.k} on={computer.lit && computer.state !== 'unable'} />
              <ComputerUnder computer={computer} does={does} drop={drop} label={label} />
            </li>
          )
        })}
        {moreComputers > 0 && <li><MoreComputers count={moreComputers} spot={layout.computers[computers.length]!} drop={drop} label={label} onOpen={() => does.more('computers')} /></li>}
      </ul>
      <div className="hubt-thing" data-hub style={at(hub)}>
        {on && <span className="hubt-spill" />}
        <Sprite shape={table.shape} k={hub.k} on={on} />
        <div className="hubt-under" style={{ top: px(small ? 50 : drop), maxWidth: px(slab.right - hub.x > 0 ? Math.min(2 * (slab.right - hub.x), 260) - 16 : 200) }}>
          <b><span className="hubt-tag">Hub</span><span>{table.name}</span></b>
          {!small && <span className="hubt-says">{accounts.length ? 'Holds your AI accounts' : 'Hosts the network'}</span>}
        </div>
      </div>
      {!small && <Caption x={tiles[0]!.x - 33 * tiles[0]!.k} y={caption} icon="server">{accounts.length ? `Kept on ${name}, never in Legan` : `Keys stay on ${name}, never in Legan`}</Caption>}
      <ul className="hubt-list" aria-label="AI accounts on the hub">
        {accounts.map((account, i) => <Account key={account.id} account={account} spot={tiles[i]!} layout={layout} on={on} />)}
        <LastTile more={moreAccounts} spot={tiles.at(-1)!} layout={layout} name={table.name} does={does} />
      </ul>
    </div>
  )
}
