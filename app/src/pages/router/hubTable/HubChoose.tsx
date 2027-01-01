import { useState, type ReactNode } from 'react'
import { Button, Icon, Input } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { useMyComputers, useMyHubUses } from '../mine.ts'
import { hubPath } from '../moved.ts'
import { PLAN } from '../tailscaleSignIn.ts'
import { Dot, MoreComputers, Slab, Sprite, WeekStrip, around, at, px } from './HubThings.tsx'
import { ChoicesDialog, JoinersDialog } from './HubMore.tsx'
import { useKeepsFocus } from './keepsFocus.ts'
import { startWith, useAsking, useBefore } from './planAsking.ts'
import { joinersLine, joinersOf, listFrom } from './planFacts.ts'
import { cutToFit, shortName, type Choice } from './tableFacts.ts'
import { choiceLayout, type Room, type Spot } from './tableLayout.ts'

export const LEAD = { title: 'Which computer is always on?', text: 'It becomes your hub: your AI accounts live there, and your other computers use them over your own private network.' }

function One({ choice, spot, drop, label, chosen, onChoose }: { choice: Choice; spot: Spot; drop: number; label: number; chosen: boolean; onChoose: () => void }) {
  const { name, shape, lit, able, lasting, says } = choice
  const tall = shape === 'tower' ? 214 : 110
  return (
    <label className="hubt-thing hubt-choice" style={at(spot)} data-chosen={chosen || undefined} data-dim={!able || undefined}>
      <Sprite shape={shape} k={spot.k} on={lit && able} />
      <span className="hubt-hit" style={around(Math.min(label, 220 * spot.k), tall * spot.k + drop + 62, tall * spot.k)} />
      <span className="hubt-under" style={{ top: px(drop), maxWidth: px(label) }}>
        <b><Input bare type="radio" name="hub-computer" checked={chosen} disabled={!able} onChange={onChoose} /><span>{name}</span></b>
        {lasting && <WeekStrip week={lasting.week} />}
        {lasting || !able ? <span className="hubt-says">{says}</span> : <Dot tone={lit ? 'review' : 'neutral'}>{says}</Dot>}
      </span>
    </label>
  )
}

export const Tells = ({ hub: { good, tells } }: { hub: Choice }) => <p role="status" data-good={good || undefined} data-plain={good === null || undefined}><Icon name={good ? 'checkCircle' : good === null ? 'info' : 'alert'} size={16} /><span>{tells}</span></p>

const NOBODY: ReadonlySet<string> = new Set()

function Joiners({ hub, small, onMade }: { hub: Choice; small: boolean; onMade: () => void }) {
  const computers = useMyComputers()
  const uses = useMyHubUses()
  const [changed, setChanged] = useState(NOBODY)
  const [open, setOpen] = useState(false)
  const { before, failed, again } = useBefore(hub.id, computers.map(({ id, status, runnerVersion, pausedAt }) => `${id} ${status} ${runnerVersion} ${pausedAt}`).join('\n'))
  const { busy, failed: refused, ask } = useAsking()
  const keeps = useKeepsFocus<HTMLDivElement>()
  const name = shortName(hub.name)
  const joiners = before && joinersOf(before, computers, uses, changed)
  const make = async () => {
    if (joiners && await ask(() => startWith(hub.id, listFrom(joiners)), `Legan couldn’t make ${name} the hub. Try again.`)) {
      onMade()
      navigate(hubPath(hub.id), { replace: true })
    }
  }
  const toggle = (id: string) => setChanged(all => new Set(all.has(id) ? [...all].filter(one => one !== id) : [...all, id]))
  const says = joiners && joinersLine(joiners)
  return (
    <>
      <div className="hubt-decide-text">
        <Tells hub={hub} />
        <div className="hubt-joiners" {...keeps} aria-busy={(!before && !failed) || undefined}>
          <p role={failed ? 'alert' : 'status'} data-plain><Icon name="connection" size={16} /><span>{failed ?? says ?? 'Checking your other computers…'}</span></p>
          {failed ? <Button size="sm" onClick={again}>Try again</Button> : joiners?.length ? <Button size="sm" onClick={() => setOpen(true)}>Choose computers</Button> : null}
        </div>
        <p className="hubt-trust">Anyone who controls {name} can read every prompt sent through it. {PLAN}</p>
        {refused && <p role="alert" className="hubt-failed">{refused}</p>}
      </div>
      <Button kind="primary" size="lg" data-small={small || undefined} disabledReason={busy ? 'Setting up…' : before ? undefined : failed ? 'Try the check again first.' : 'Checking your other computers…'} onClick={() => { void make() }}>{busy ? 'Setting up…' : `Make ${name} the hub`}</Button>
      {open && joiners && <JoinersDialog hub={name} joiners={joiners} onToggle={toggle} onClose={() => setOpen(false)} />}
    </>
  )
}

export type Decides = (hub: Choice, small: boolean) => ReactNode

export const makesHub = (onMade: () => void): Decides => (hub, small) => <Joiners hub={hub} small={small} onMade={onMade} />

export function HubChoose({ choices, room, first, decides }: { choices: readonly Choice[]; room: Room; first?: string | undefined; decides: Decides }) {
  const [picked, setPicked] = useState<string | null>(first ?? null)
  const [open, setOpen] = useState(false)
  const chosen = choices.find(({ id, able }) => able && id === picked) ?? choices.find(({ able }) => able)
  const { shown, rest } = cutToFit(choices, chosen?.id)
  const layout = choiceLayout(room, [...shown.map(({ shape }) => shape), ...(rest.length ? ['mini' as const] : [])], shown.findIndex(({ id }) => id === chosen?.id))
  const { small, height, spots, drop, label, slab } = layout
  return (
    <>
      <fieldset className="hubt-stage" style={{ height: px(height) }}>
        <legend className="sr-only">Which computer becomes the hub</legend>
        {slab && <Slab place={slab} width={room.width} height={height} />}
        {shown.map((choice, i) => <One key={choice.id} choice={choice} spot={spots[i]!} drop={drop} label={label} chosen={choice === chosen} onChoose={() => setPicked(choice.id)} />)}
        {rest.length > 0 && <MoreComputers count={rest.length} spot={spots.at(-1)!} drop={drop} label={label} onOpen={() => setOpen(true)} />}
      </fieldset>
      <div className="hubt-decide" data-small={small || undefined}>
        {chosen ? decides(chosen, small) : (
          <>
            <p role="status"><Icon name="alert" size={16} /><span>None of your computers can be the hub yet. Add a Mac or a Linux computer that stays on.</span></p>
            <Button kind="primary" size="lg" disabledReason="Add a Mac or a Linux computer first.">Make it the hub</Button>
          </>
        )}
      </div>
      {open && <ChoicesDialog choices={choices} chosen={chosen?.id ?? null} onChoose={id => { setPicked(id); setOpen(false) }} onClose={() => setOpen(false)} />}
    </>
  )
}
