import { useRef, useState } from 'react'
import type { Hub } from '../../../../shared/index.ts'
import { Button, SettingsCard, SettingsRow, SettingsSection, confirmDialog } from '../../design-system/index.ts'
import { useTime } from '../../lib/presentation.ts'
import { failedText, hubCalls } from './hubCalls.ts'
import { REMOVING, guestRows, type GuestRow, type HubView } from './hubFacts.ts'
import { LimitForm } from './hubLimit.tsx'
import { Command, State } from './hubParts.tsx'
import { useTimePassed } from '../../lib/timePassed/useTimePassed.ts'

const TRUST = 'They can use every API key and local model here that is on. You can read their prompts, and you pay for what they use.'

function GuestLine({ hub, row: { id, name, lines, mark, removable, limit } }: { hub: Hub; row: GuestRow }) {
  const time = useTime()
  const [editing, setEditing] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const close = () => {
    setEditing(false)
    opener.current?.focus()
  }
  const remove = () => confirmDialog({
    title: `Remove ${name} from this hub?`, body: REMOVING, danger: true, confirm: 'Remove',
    onConfirm: async () => {
      try {
        await hubCalls.remove(hub.machine, id)
      } catch (error) {
        throw new Error(failedText(error, `Legan couldn’t remove ${name}, so they can still use the hub. Try again.`), { cause: error })
      }
    },
  })
  const words = limit ? 'Change limit' : 'Set limit'
  return (
    <>
      <SettingsRow className="pc-row hub-guest" data-part={`guest:${id}`} label={name} description={lines.map(line => <span key={line} className="pc-line">{time(line)}</span>)}>
        {mark && <State {...mark} live />}
        {limit !== undefined && <Button ref={opener} size="sm" aria-expanded={editing} aria-label={`${words}: ${name}`} onClick={() => setEditing(!editing)}>{words}</Button>}
        {removable && <Button size="sm" aria-label={`Remove: ${name}`} onClick={() => { void remove() }}>Remove</Button>}
      </SettingsRow>
      {editing && limit !== undefined && <LimitForm hub={hub.machine} guest={id} name={name} limit={limit} close={close} />}
    </>
  )
}

function Invite({ name, first }: { name: string; first: boolean }) {
  return (
    <SettingsCard flush>
      <SettingsRow className="pc-row" label={first ? 'Invite the first teammate' : `Open Terminal on ${name}`} description={`${first ? `Open Terminal on ${name}. ` : ''}Put the teammate’s name in place of “Their name”. Legan prints a code that works once, for 24 hours. Give it only to them.`} />
      <Command name="On this hub" args={'invite "Their name"'} />
      <SettingsRow className="pc-row" label="On their computer" description="They need Legan and Tailscale there, and it must reach this hub in Tailscale. This command asks for the code." />
      <Command name="On their computer" args="join" />
    </SettingsCard>
  )
}

export function Guests({ hub, view }: { hub: Hub; view: HubView }) {
  const [asked, setAsked] = useState(false)
  const now = useTimePassed(hub.guests?.map(({ used }) => used?.until) ?? [])
  const rows = guestRows(hub, view, now)
  if (!rows) {
    return (
      <SettingsSection className="s-section" title="Teammates">
        <SettingsCard flush><SettingsRow label="Not known yet" description={`Legan on ${view.name} hasn’t said who joined with a code. It may need its next version, which it installs by itself.`} /></SettingsCard>
      </SettingsSection>
    )
  }
  const none = !rows.length
  return (
    <SettingsSection className="s-section" title="Teammates" description={TRUST}
      actions={!none && <Button size="sm" aria-expanded={asked} onClick={() => setAsked(!asked)}>{asked ? 'Hide commands' : 'Invite teammate'}</Button>}>
      {!none && <SettingsCard flush>
        {rows.map(row => <GuestLine key={row.id} hub={hub} row={row} />)}
        {hub.guests?.some(({ limit, removed }) => limit === undefined && !removed) && <SettingsRow className="pc-row" label="Limits aren’t available now" description={`Legan on ${view.name} hasn’t said which limits it has. It may need its next version, which it installs by itself. If this stays, check the hub on that computer.`} />}
      </SettingsCard>}
      {(asked || none) && <Invite name={view.name} first={none} />}
    </SettingsSection>
  )
}
