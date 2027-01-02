import { Button, ModelLogo } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { SUBSCRIPTIONS, subscriptionName } from '../hubHeld.ts'
import { HUB_SETUP, computerPath, hubPath } from '../moved.ts'
import { Account, LastTile, Pulse, type Lights } from './HubTable.tsx'
import { Caption, Dot, MoreComputers, Slab, Sprite, around, at, px } from './HubThings.tsx'
import type { HomeComputer } from './homeFacts.ts'
import { cutToFit, shortName, type AccountTile } from './tableFacts.ts'
import { accountLine, computerLine, reachOf, tableLayout, type Room, type Shape, type Spot, type TableLayout } from './tableLayout.ts'

export type Place = 'invites' | 'goes_on' | 'waits' | 'none'

export type GoesOn = { machine: string; name: string } | null

export type HomeTable = { computers: readonly HomeComputer[]; accounts: readonly AccountTile[]; place: Place }

const PICTURED: readonly Shape[] = ['laptop', 'display']
const PICTURED_ACCOUNTS = SUBSCRIPTIONS.slice(0, 3)
const ACTION = 34

const isPlaced = (place: Place): boolean => place === 'invites' || place === 'goes_on'

export function homePlaces({ computers, accounts, place }: HomeTable, room: Room, news: boolean) {
  const cut = cutToFit(computers)
  const tiles = cutToFit(accounts)
  const main = isPlaced(place) ? null : cut.shown[0]!
  const others = main ? cut.shown.slice(1) : cut.shown
  const more = cut.rest.length
  const layout = tableLayout({ room, hub: main?.shape ?? 'tower', joined: others.length + Number(more > 0), waiting: 0, tiles: tiles.shown.length + 1, news, reasons: false, action: main ? 0 : ACTION })
  return { main, others, more, accounts: tiles.shown, moreAccounts: tiles.rest.length, layout }
}

export const emptyPlaces = (room: Room): TableLayout =>
  tableLayout({ room, hub: 'tower', joined: PICTURED.length, waiting: 0, tiles: PICTURED_ACCOUNTS.length, news: true, reasons: false })

function Standing({ computer: { id, does } }: { computer: HomeComputer }) {
  const record = useStore(s => s.computers?.find(one => one.id === id))
  const { ComputerState } = actions
  if (does) return <Dot tone={does.tone ?? 'neutral'}>{does.text}</Dot>
  return record && ComputerState ? <ComputerState computer={record} /> : null
}

function Mine({ computer, spot, layout: { drop, hubDrop, label, hubLabel }, main = false }: { computer: HomeComputer; spot: Spot; layout: TableLayout; main?: boolean }) {
  const { id, name, shape, lit } = computer
  const [width, down] = main ? [hubLabel, hubDrop] : [label, drop]
  const up = reachOf(shape, spot.k) + 4
  return (
    <li className="hubt-thing" style={at(spot)}>
      <Sprite shape={shape} k={spot.k} on={lit} />
      <Button kind="ghost" className="hubt-open" to={computerPath(id)} aria-label={`Open ${name}`} style={around(width + 8, up + down + 50, up)} />
      <div className="hubt-under" style={{ top: px(down), maxWidth: px(width) }}><b>{name}</b><Standing computer={computer} /></div>
    </li>
  )
}

function HubPlace({ goesOn, main, layout: { hub, hubDrop, hubLabel } }: { goesOn: GoesOn; main: boolean; layout: TableLayout }) {
  return (
    <div className="hubt-thing" data-hub data-place style={at(hub)}>
      <Sprite shape="tower" k={hub.k} on={false} />
      <div className="hubt-under" style={{ top: px(hubDrop), maxWidth: px(hubLabel) }}>
        <b><span className="hubt-tag" data-later>Hub</span><span>{goesOn ? shortName(goesOn.name) : 'Not set up yet'}</span></b>
        <span className="hubt-says">{goesOn ? 'Almost ready' : 'One home for your AI accounts'}</span>
        <Button size="sm" kind={main ? 'primary' : 'secondary'} to={goesOn ? hubPath(goesOn.machine) : HUB_SETUP}>{goesOn ? 'Continue setup' : 'Set up a hub'}</Button>
      </div>
    </div>
  )
}

export type StageDoes = { computers: () => void; accounts: () => void }

export function HomeStage({ table, room, news, goesOn, does, hubPrimary = !news }: { table: HomeTable; room: Room; news: boolean; goesOn: GoesOn; does: StageDoes; hubPrimary?: boolean }) {
  const { main, others, more, accounts, moreAccounts, layout } = homePlaces(table, room, news)
  const { small, hub, slab, tiles, drop, label, height, caption } = layout
  const { width } = room
  const joined = others.length + Number(more > 0)
  const lights: Lights = { picked: null, open: does.accounts, shine: () => {}, dims: () => false }
  return (
    <div className="hubt-stage" role="group" aria-label="Your computers and AI accounts" style={{ height: px(height) }}>
      <Slab place={slab} width={width} height={height} />
      <svg className="hubt-lines" width={width} height={height} aria-hidden="true">
        {!main && others.map((computer, i) => <path key={computer.id} className="hubt-groove" d={computerLine(layout, i, joined)} />)}
        {accounts.map((account, i) => <path key={account.id} className="hubt-groove" data-out d={accountLine(layout, i)} />)}
        {main && accounts.map((account, i) => account.usable && !account.rests && <path key={account.id} className="hubt-wire" d={accountLine(layout, i)} />)}
      </svg>
      <ul className="hubt-list" aria-label="Your computers">
        {others.map((computer, i) => <Mine key={computer.id} computer={computer} spot={layout.computers[i]!} layout={layout} />)}
        {main && <Mine key={main.id} computer={main} spot={hub} layout={layout} main />}
        {more > 0 && <li><MoreComputers count={more} spot={layout.computers[others.length]!} drop={drop} label={label} onOpen={does.computers} /></li>}
      </ul>
      {(table.place === 'invites' || table.place === 'goes_on') && <HubPlace goesOn={goesOn} main={hubPrimary} layout={layout} />}
      {!small && <Caption x={Math.min(tiles[0]!.x - 33 * tiles[0]!.k, width - 220)} y={caption} icon="shield">Sign-ins stay on your computers</Caption>}
      <ul className="hubt-list" aria-label="Your AI accounts">
        {accounts.map((account, i) => <Account key={account.id} account={account} lights={lights} spot={tiles[i]!} layout={layout} on />)}
        <LastTile more={moreAccounts} spot={tiles.at(-1)!} layout={layout} does={{ more: does.accounts, add: does.accounts }} />
      </ul>
    </div>
  )
}

export function EmptyStage({ room, layout }: { room: Room; layout: TableLayout }) {
  const { small, tight, hub, slab, tiles, tileLabel, height, caption, computers } = layout
  const lines = [...PICTURED.map((_, i) => ({ d: computerLine(layout, i, PICTURED.length), out: false })), ...PICTURED_ACCOUNTS.map((_, i) => ({ d: accountLine(layout, i), out: true }))]
  return (
    <div className="hubt-stage" aria-hidden="true" style={{ height: px(height) }}>
      <Slab place={slab} width={room.width} height={height} />
      <Caption x={slab.left + (small ? 14 : 24)} y={caption} icon="computer">Your computers</Caption>
      <svg className="hubt-lines" width={room.width} height={height}>
        {lines.map(({ d, out }) => <path key={d} className="hubt-groove" data-out={out || undefined} d={d} />)}
        {lines.map(({ d }) => <path key={d} className="hubt-wire" data-used d={d} />)}
        {lines.map(({ d, out }, i) => <Pulse key={d} d={d} out={out} late={i % 2} />)}
      </svg>
      {PICTURED.map((shape, i) => <div key={shape} className="hubt-thing" style={at(computers[i]!)}><Sprite shape={shape} k={computers[i]!.k} /></div>)}
      <div className="hubt-thing" style={at(hub)}><span className="hubt-spill" /><Sprite shape="tower" k={hub.k} /></div>
      {!small && <Caption x={tiles[0]!.x - 33 * tiles[0]!.k} y={caption} icon="bot">Your AI</Caption>}
      {PICTURED_ACCOUNTS.map((agent, i) => (
        <div key={agent} className="hubt-account" style={at(tiles[i]!)}>
          <Sprite shape="tile" k={tiles[i]!.k} />
          <span className="hubt-mark" style={{ transform: `translate(-50%, -50%) translateY(${px(-7.2 * tiles[i]!.k)}) scaleY(.62)` }}><ModelLogo agent={agent} size={30 * tiles[i]!.k} /></span>
          <div className="hubt-acc" data-small={small || undefined} data-tight={tight || undefined} style={small ? { maxWidth: px(tileLabel) } : { width: px(tileLabel) }}>
            <b><span>{subscriptionName(agent)}</span></b><span className="hubt-says">Your own plan</span>
          </div>
        </div>
      ))}
    </div>
  )
}
