import { useState } from 'react'
import { Button, Icon, Input } from '../../../design-system/index.ts'
import { Dot, MoreComputers, Slab, Sprite, WeekStrip, around, at, px } from './HubThings.tsx'
import { ChoicesDialog } from './HubMore.tsx'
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

export function HubChoose({ choices, room, onMake }: { choices: readonly Choice[]; room: Room; onMake: (id: string) => void }) {
  const [picked, setPicked] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const chosen = choices.find(({ id, able }) => able && id === picked) ?? choices.find(({ able }) => able)
  const { shown, rest } = cutToFit(choices, chosen?.id)
  const layout = choiceLayout(room, [...shown.map(({ shape }) => shape), ...(rest.length ? ['mini' as const] : [])], shown.findIndex(({ id }) => id === chosen?.id))
  const { small, height, spots, drop, label, slab } = layout
  const good = chosen?.lasting?.good
  return (
    <>
      <fieldset className="hubt-stage" style={{ height: px(height) }}>
        <legend className="sr-only">Which computer becomes the hub</legend>
        {slab && <Slab place={slab} width={room.width} height={height} />}
        {shown.map((choice, i) => <One key={choice.id} choice={choice} spot={spots[i]!} drop={drop} label={label} chosen={choice === chosen} onChoose={() => setPicked(choice.id)} />)}
        {rest.length > 0 && <MoreComputers count={rest.length} spot={spots.at(-1)!} drop={drop} label={label} onOpen={() => setOpen(true)} />}
      </fieldset>
      <div className="hubt-decide" data-small={small || undefined}>
        <p role="status" data-good={good || undefined} data-plain={(chosen && !chosen.lasting) || undefined}><Icon name={good ? 'checkCircle' : chosen && !chosen.lasting ? 'computer' : 'alert'} size={16} /><span>{chosen?.tells ?? 'None of your computers can be the hub. It has to be a Mac or a Linux computer.'}</span></p>
        <Button kind="primary" size="lg" disabledReason={chosen ? undefined : 'Add a Mac or a Linux computer first.'} onClick={() => { if (chosen) onMake(chosen.id) }}>{chosen ? `Make ${shortName(chosen.name)} the hub` : 'Make it the hub'}</Button>
      </div>
      {open && <ChoicesDialog choices={choices} chosen={chosen?.id ?? null} onChoose={id => { setPicked(id); setOpen(false) }} onClose={() => setOpen(false)} />}
    </>
  )
}
