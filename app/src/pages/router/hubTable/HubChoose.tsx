import { useState } from 'react'
import { Button, Icon, Input } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { useKeepsAwake } from '../hubAsking.ts'
import { STAYS_AWAKE } from '../hubRequests.ts'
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

export const LEAD = { title: 'Choose the computer that stays on', text: 'It becomes your hub: your computers reach it over Tailscale, and it holds your AI accounts for the others.' }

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
  const awake = useKeepsAwake(computers.find(({ id }) => id === hub.id), false)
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
        <p role="status" data-good={hub.lasting?.good || undefined} data-plain={!hub.lasting || undefined}><Icon name={hub.lasting?.good ? 'checkCircle' : hub.lasting ? 'alert' : 'computer'} size={16} /><span>{hub.tells}</span></p>
        <div className="hubt-joiners" {...keeps} aria-busy={(!before && !failed) || undefined}>
          <p role={failed ? 'alert' : 'status'} data-plain><Icon name="connection" size={16} /><span>{failed ?? says ?? 'Checking your other computers…'}</span></p>
          {failed ? <Button size="sm" onClick={again}>Try again</Button> : joiners?.length ? <Button size="sm" onClick={() => setOpen(true)}>Choose computers</Button> : null}
        </div>
        <p className="hubt-trust">Whoever controls {name} can read every prompt sent through it. {awake && `${STAYS_AWAKE} `}{PLAN}</p>
        {refused && <p role="alert" className="hubt-failed">{refused}</p>}
      </div>
      <Button kind="primary" size="lg" data-small={small || undefined} disabledReason={busy ? 'Setting up…' : before ? undefined : failed ? 'Try the check again first.' : 'Checking your other computers…'} onClick={() => { void make() }}>{busy ? 'Setting up…' : `Make ${name} the hub`}</Button>
      {open && joiners && <JoinersDialog hub={name} joiners={joiners} onToggle={toggle} onClose={() => setOpen(false)} />}
    </>
  )
}

export function HubChoose({ choices, room, first, onMade }: { choices: readonly Choice[]; room: Room; first?: string | undefined; onMade: () => void }) {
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
        {chosen ? <Joiners hub={chosen} small={small} onMade={onMade} /> : (
          <>
            <p role="status"><Icon name="alert" size={16} /><span>None of your computers can be the hub. It has to be a Mac or a Linux computer.</span></p>
            <Button kind="primary" size="lg" disabledReason="Add a Mac or a Linux computer first.">Make it the hub</Button>
          </>
        )}
      </div>
      {open && <ChoicesDialog choices={choices} chosen={chosen?.id ?? null} onChoose={id => { setPicked(id); setOpen(false) }} onClose={() => setOpen(false)} />}
    </>
  )
}
