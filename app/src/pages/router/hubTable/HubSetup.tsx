import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Hub } from '../../../../../shared/index.ts'
import { Button, EmptyState, Icon } from '../../../design-system/index.ts'
import { navigate, useRoute } from '../../../lib/router.ts'
import { actions } from '../../../shell/actions.ts'
import { hubView } from '../hubFacts.ts'
import { useMayHaveHub } from '../mayHave.ts'
import { useMyComputers, useMyHubs } from '../mine.ts'
import { HUB_SETUP, ROUTER, hubPath, hubSetupPath } from '../moved.ts'
import { HubChoose, LEAD } from './HubChoose.tsx'
import { AccountsDialog, ComputersDialog } from './HubMore.tsx'
import { HubSignIn, signInLead, type SignInWay } from './HubSignIn.tsx'
import { HubTable, placesFor, type TableDoes } from './HubTable.tsx'
import { Dot, px } from './HubThings.tsx'
import { useJoining } from './joining.ts'
import { useKeepsFocus } from './keepsFocus.ts'
import { useRoom } from './room.ts'
import { choicesOf, heldOn, readyLine, shapeOf, shortName, stepsOf, tableOf, type Choice, type HubTable as Table, type Step } from './tableFacts.ts'
import { smallToChoose, smallToSignIn, type Room } from './tableLayout.ts'
import './hubTable.css'

function Intro({ title, wide, width, children }: { title: string; wide?: boolean; width?: number; children?: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (document.activeElement === document.body) ref.current?.focus({ preventScroll: true }) }, [title])
  return (
    <div className="hubt-intro" data-wide={wide || undefined} style={width === undefined ? undefined : { maxWidth: px(width) }}>
      <h1 ref={ref} tabIndex={-1}>{title}</h1>
      {children}
    </div>
  )
}

function StepRow({ step: { ok, name, says, act }, does, bringIn }: { step: Step; does: TableDoes; bringIn: (machine: string) => void }) {
  const keeps = useKeepsFocus<HTMLLIElement>()
  return (
    <li data-ok={ok || undefined} {...keeps}>
      <Icon name={ok ? 'checkCircle' : 'statusTodo'} size={16} />
      <span><b>{name}<span className="sr-only">{ok ? ', done' : ', not done'}</span></b><span>{says}</span></span>
      {act?.does === 'add_account' && <Button size="sm" to={does.addTo}>{act.label}</Button>}
      {act?.does === 'add_computer' && <Button size="sm" onClick={() => actions.addComputer?.()}>{act.label}</Button>}
      {act?.does === 'use' && <Button size="sm" kind="primary" disabledReason={does.blocked} onClick={() => bringIn(act.machine!)}>{act.label}</Button>}
    </li>
  )
}

function Below({ table, does, bringIn }: { table: Table; does: TableDoes; bringIn: (machine: string) => void }) {
  const steps = stepsOf(table)
  const name = shortName(table.name)
  return (
    <div className="hubt-parts">
      <section aria-labelledby="hubt-steps">
        <header><h2 id="hubt-steps">Finish setting up</h2><span>{steps.filter(({ ok }) => ok).length} of {steps.length} done</span></header>
        <ul className="hubt-checks">{steps.map(step => <StepRow key={step.name} step={step} does={does} bringIn={bringIn} />)}</ul>
      </section>
      <section aria-labelledby="hubt-know">
        <header><h2 id="hubt-know">Good to know</h2><Button size="sm" kind="ghost" to={does.addTo}>Open the hub’s page</Button></header>
        <ul className="hubt-checks">
          <li><Icon name="shield" size={16} /><span><b>Who can read your prompts</b><span>Whoever controls {name} holds these accounts and can read every prompt sent through it.</span></span></li>
          <li><Icon name="computer" size={16} /><span><b>When {name} is off or asleep</b><span>No computer that uses the hub has a model.</span></span></li>
          <li><Icon name="people" size={16} /><span><b>Tailscale for work</b><span>Its free plan is for non-commercial use. For work you need a paid one.</span></span></li>
        </ul>
      </section>
    </div>
  )
}

function SettingUp({ hub, room }: { hub: Hub; room: Room }) {
  const computers = useMyComputers()
  const hubs = useMyHubs()
  const { going, failed, bringIn } = useJoining(hub)
  const [open, setOpen] = useState<'computers' | 'accounts' | null>(null)
  const { state, tone, label, line } = hubView(hub, computers)
  const table = tableOf({ hub, hubs, computers, held: heldOn(hub), going, failed, now: new Date() })
  const ready = state === 'online' ? readyLine(table) : null
  const { layout } = placesFor(table, room, !!ready)
  const start = (machine: string) => { void bringIn(machine) }
  const does: TableDoes = { act: ({ id }) => start(id), blocked: hub.on ? undefined : 'Turn the hub on first.', more: setOpen, addTo: hubPath(hub.machine) }
  return (
    <>
      <div className="hubt-top" data-small={layout.small || undefined} data-off={state !== 'online' || undefined}>
        <Intro title={table.name} width={layout.intro}>
          <p className="hubt-status" role="status"><Dot tone={tone}>{state === 'online' ? 'On' : label}</Dot>{state !== 'online' && <span>{line}</span>}</p>
          {ready && <div className="hubt-news" role="status"><p>{ready}</p><Button kind="primary" to={does.addTo}>Open the hub’s page</Button></div>}
        </Intro>
        <HubTable table={table} room={room} news={!!ready} on={state === 'online'} does={does} />
      </div>
      <Below table={table} does={does} bringIn={start} />
      {open === 'computers' && <ComputersDialog table={table} does={does} onClose={() => setOpen(null)} />}
      {open === 'accounts' && <AccountsDialog table={table} addTo={does.addTo} onClose={() => setOpen(null)} />}
    </>
  )
}

function Choosing({ choices, room }: { choices: readonly Choice[]; room: Room }) {
  if (!choices.length) return (
    <EmptyState title="Add a computer first" text="A hub is one of your own computers. Connect the one that stays on, then choose it here." action={<Button kind="primary" onClick={() => actions.addComputer?.()}>Add computer</Button>} />
  )
  return (
    <div className="hubt-top" data-small={smallToChoose(room.width, choices.length) || undefined}>
      <Intro title={LEAD.title} wide><p>{LEAD.text}</p></Intro>
      <HubChoose choices={choices} room={room} onMake={id => navigate(hubSetupPath(id))} />
    </div>
  )
}

function SigningIn({ id, name, os, off, room }: { id: string; name: string; os: string; off: boolean; room: Room }) {
  const way: SignInWay = { by: 'command', off }
  const { title, text } = signInLead(name, way)
  return (
    <div className="hubt-top" data-small={smallToSignIn(room.width) || undefined}>
      <Intro title={title} wide><p>{text}</p></Intro>
      <HubSignIn name={name} shape={shapeOf({ id, os }, true)} room={room} way={way} onBack={() => navigate(HUB_SETUP)} />
    </div>
  )
}

function Phase({ id, room }: { id: string | undefined; room: Room }) {
  const computers = useMyComputers()
  const hubs = useMyHubs()
  const hub = hubs.find(({ machine }) => machine === id)
  const computer = computers.find(one => one.id === id)
  if (hub?.on) return <SettingUp key={hub.machine} hub={hub} room={room} />
  const choices = choicesOf(computers, {}, {}, new Date())
  if (computer && choices.some(({ id: one, able }) => able && one === id)) return <SigningIn id={computer.id} name={computer.name} os={computer.os} off={!!hub} room={room} />
  return <Choosing choices={choices} room={room} />
}

export function HubSetup() {
  const { query: { computer } } = useRoute()
  const [ref, room] = useRoom()
  const hubs = useMyHubs()
  const { open: mayHave, failed, again } = useMayHaveHub(!hubs.length)
  const first = !computer && hubs[0]?.machine
  useLayoutEffect(() => { if (first) navigate(hubPath(first), { replace: true }) }, [first])
  const shut = !hubs.length && mayHave === false
  const waits = !!first || (!hubs.length && mayHave === null && !failed)
  return (
    <div ref={ref} className="hubt" aria-busy={waits || undefined}>
      {shut ? <EmptyState title="Hubs aren’t open for this workspace" text="Legan opens them to some workspaces first." action={<Button to={ROUTER}>Back to Router</Button>} />
        : !hubs.length && mayHave === null && failed ? <EmptyState title="Couldn’t open this page" text={failed} action={<Button onClick={again}>Try again</Button>} />
        : room && !waits && <Phase id={computer} room={room} />}
    </div>
  )
}
