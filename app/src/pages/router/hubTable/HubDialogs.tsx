import { useState, type ReactNode } from 'react'
import type { Computer, Hub, HubPowerAction } from '../../../../../shared/index.ts'
import { Button, Callout, CodeBlock, Dialog } from '../../../design-system/index.ts'
import { leganCommand } from '../../../lib/agent/fixes.ts'
import { getState } from '../../../lib/store.ts'
import { howItUpdates } from '../../../lib/updates/updates.ts'
import { waitOf, type Asking } from '../hubAsking.ts'
import { GUEST_TRUST } from '../hubGuests.tsx'
import { HUB_ACTIONS, aboutTurningOn, turnOffLines } from '../hubRequests.ts'
import { GROUPINGS, HUB_WORDS } from '../hubTokens.ts'
import { Tokens, type WeekRead } from '../hubUsage.tsx'
import { StillWaiting } from '../hubWaiting.tsx'
import { Dot } from './HubThings.tsx'

type CountsProps = { id: string; name: string; week: WeekRead; current: string; newest: string; onClose: () => void }

export function CountsDialog({ id, name, week, current, newest, onClose }: CountsProps) {
  return (
    <Dialog title={`Usage on ${name}`} width={860} onClose={onClose}>
      <div className="hubt-all hubt-counts">
        <Tokens key={current} id={id} groupings={GROUPINGS} words={HUB_WORDS} current={current} now={week} newest={newest} description="Every request through this hub counts here, also from your own tools. Router’s tokens per job count only Legan’s jobs, so the two differ." />
      </div>
    </Dialog>
  )
}

const Terminal = ({ name, args }: { name: string; args: string }) => <CodeBlock filename={name} code={leganCommand(`hub ${args}`)} showCopy />

export function InviteDialog({ name, on, onClose }: { name: string; on: boolean; onClose: () => void }) {
  return (
    <Dialog title="Invite a teammate" onClose={onClose}>
      <div className="dialog-body hubt-do">
        <p>{GUEST_TRUST} Let them know.</p>
        {!on && <Callout tone="pending" size="sm">The hub is off. The first command works once it’s on again.</Callout>}
        <h3>Make a code on {name}</h3>
        <p>Run this in Terminal there, with your teammate’s name in place of “Their name”. You get a code that works once and expires after 24 hours. Give it only to them. Legan never sees it, so it can’t show it here.</p>
        <Terminal name={`On ${name}`} args={'invite "Their name"'} />
        <h3>They join on their computer</h3>
        <p>They need Legan and Tailscale there, and access to this hub in Tailscale. The command asks for the code. Then you see them under Teammates.</p>
        <Terminal name="On their computer" args="join" />
      </div>
    </Dialog>
  )
}

const TITLES: Record<HubPowerAction, (name: string) => string> = {
  hub_on: name => `Turn on the hub on ${name}`,
  hub_restart: name => `Restart the hub on ${name}?`,
  hub_off: name => `Turn off the hub on ${name}?`,
}

const COMMANDS: Record<HubPowerAction, readonly string[]> = { hub_on: ['on'], hub_restart: ['off', 'on'], hub_off: ['off'] }

type PowerProps = { action: HubPowerAction; asking: Asking; hub: Hub; computer: Computer | undefined; name: string; keepsAwake: boolean; onClose: () => void }

function linesFor(action: HubPowerAction, hub: Hub): string[] {
  if (action === 'hub_restart') return ['Answers in progress get up to 30 seconds to finish. No computer can use its accounts until it’s back on.']
  const { computers = [], agentRuns = [], agentSessions = [] } = getState()
  return turnOffLines(hub, computers, agentRuns, agentSessions)
}

function ByCommand({ action, computer, name, old }: Pick<PowerProps, 'action' | 'computer' | 'name'> & { old: boolean }) {
  return (
    <>
      {old && <p>Legan there needs an update to do this from here. {howItUpdates('hub_buttons', computer)}</p>}
      <p>{old ? `Until then, run this in Terminal on ${name}.` : `Run this in Terminal on ${name}.`} This page continues on its own.</p>
      <CodeBlock filename="Terminal" code={COMMANDS[action].map(args => leganCommand(`hub ${args}`)).join('\n')} showCopy />
      {action !== 'hub_on' && <p>Unused teammate codes stop working.</p>}
      <StillWaiting name={name} computer={computer} />
    </>
  )
}

export function PowerDialog({ action, asking: { answer, unread, pressed, read, ask }, hub, computer, name, keepsAwake, onClose }: PowerProps) {
  const [before] = useState(() => linesFor(action, hub))
  const lines = action === 'hub_on' ? aboutTurningOn(computer?.os ?? '', keepsAwake) : before
  const frame = (children: ReactNode, footer?: ReactNode) => <Dialog title={TITLES[action](name)} onClose={onClose} footer={footer}><div className="dialog-body hubt-do">{children}</div></Dialog>
  if (answer === undefined) return frame(unread
    ? <><p role="alert" className="pc-problem">{unread}</p><Button size="sm" onClick={() => { void read() }}>Try again</Button></>
    : <p role="status"><Dot tone="pending">Asking {name}…</Dot></p>)
  if (answer?.not !== null && answer?.not !== 'offline') return frame(<ByCommand action={action} computer={computer} name={name} old={answer?.not === 'too_old'} />)
  const offline = answer.not === 'offline' || computer?.status !== 'online'
  const press = () => {
    void ask(action)
    onClose()
  }
  return frame(
    <>
      {offline && <Callout tone="pending" size="sm">{name} is offline, so Legan can’t change its hub now. Wake it up, or start Legan there.</Callout>}
      {lines.map(line => <p key={line}>{line}</p>)}
    </>,
    <><Button onClick={onClose}>Cancel</Button><Button kind={action === 'hub_off' ? 'danger' : 'primary'} disabledReason={offline ? `${name} is offline.` : waitOf({ answer, pressed })} onClick={press}>{HUB_ACTIONS[action].button}</Button></>,
  )
}
