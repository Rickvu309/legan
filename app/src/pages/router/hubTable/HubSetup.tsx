import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import type { Computer } from '../../../../../shared/index.ts'
import { Button, EmptyState, Icon } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { actions } from '../../../shell/actions.ts'
import { HUB_SETUP, hubPath } from '../moved.ts'
import { HubChoose, LEAD } from './HubChoose.tsx'
import { useHubRequests, useKeepsAwake } from '../hubAsking.ts'
import { HUB_ACTIONS, STAYS_AWAKE, newestPower, powerOf } from '../hubRequests.ts'
import { failureText } from './needs.ts'
import { useTailscale, useTailscaleBook } from '../tailscaleAsking.ts'
import { blocksJoining } from '../tailscaleSignIn.ts'
import { HubSignIn, signInLead, type SignInWay } from './HubSignIn.tsx'
import type { TableDoes } from './HubTable.tsx'
import { px } from './HubThings.tsx'
import { useKeepsFocus } from './keepsFocus.ts'
import { shapeOf, shortName, stepsOf, type Choice, type HubTable, type Step } from './tableFacts.ts'
import { smallToChoose, smallToSignIn, type Room } from './tableLayout.ts'

export function Intro({ title, follows, wide, width, children }: { title: string; follows?: string | null; wide?: boolean; width?: number; children?: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (document.activeElement === document.body) ref.current?.focus({ preventScroll: true }) }, [title, follows])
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
      {act?.does === 'add_account' && <Button size="sm" onClick={does.add}>{act.label}</Button>}
      {act?.does === 'add_computer' && <Button size="sm" onClick={() => actions.addComputer?.()}>{act.label}</Button>}
      {act?.does === 'see' && <Button size="sm" aria-label={`${act.label}: ${name}`} onClick={() => does.see(act.machine!)}>{act.label}</Button>}
      {act?.does === 'use' && <Button size="sm" kind="primary" disabledReason={does.blocked} onClick={() => bringIn(act.machine!)}>{act.label}</Button>}
    </li>
  )
}

export function SetupParts({ table, does, bringIn }: { table: HubTable; does: TableDoes; bringIn: (machine: string) => void }) {
  const steps = stepsOf(table)
  const name = shortName(table.name)
  return (
    <div className="hubt-parts" data-setup>
      <section aria-labelledby="hubt-steps">
        <header><h2 id="hubt-steps">Finish setting up</h2><span>{steps.filter(({ ok }) => ok).length} of {steps.length} done</span></header>
        <ul className="hubt-checks">{steps.map(step => <StepRow key={step.name} step={step} does={does} bringIn={bringIn} />)}</ul>
      </section>
      <section aria-labelledby="hubt-know">
        <header><h2 id="hubt-know">Good to know</h2><Button size="sm" kind="ghost" onClick={() => does.open({ is: 'hub', id: null })}>Details</Button></header>
        <ul className="hubt-checks">
          <li><Icon name="shield" size={16} /><span><b>Who can read your prompts</b><span>Whoever controls {name} holds these accounts and can read every prompt sent through it.</span></span></li>
          <li><Icon name="computer" size={16} /><span><b>When {name} is off or asleep</b><span>No computer that uses the hub has a model.</span></span></li>
          <li><Icon name="people" size={16} /><span><b>Tailscale for work</b><span>Its free plan is for non-commercial use. For work you need a paid one.</span></span></li>
        </ul>
      </section>
    </div>
  )
}

export function Choosing({ choices, room }: { choices: readonly Choice[]; room: Room }) {
  if (!choices.length) return (
    <EmptyState title="Add a computer first" text="A hub is one of your own computers. Connect the one that stays on, then choose it here." action={<Button kind="primary" onClick={() => actions.addComputer?.()}>Add computer</Button>} />
  )
  return (
    <div className="hubt-top" data-small={smallToChoose(room.width, choices.length) || undefined}>
      <Intro title={LEAD.title} wide><p>{LEAD.text}</p></Intro>
      <HubChoose choices={choices} room={room} onMake={id => navigate(hubPath(id))} />
    </div>
  )
}

function useWay(computer: Computer): SignInWay | null {
  const { id, name, status, runnerVersion } = computer
  const { answer, unread, pressed, refused, ask } = useHubRequests(id, `${status} ${runnerVersion}`)
  const book = useTailscaleBook(undefined, useMemo(() => [computer], [computer]))
  const on = useTailscale(book, { computer, machine: id, name })
  const { waits, state, view } = on
  if (waits || (answer === undefined && !unread)) return null
  if (view && blocksJoining(state, name)) return { by: 'link', on, computer }
  const note = view ? [`${view.label}.`, ...view.lines].join(' ') : state?.tailscale === 'running' ? `${shortName(name)} is connected to Tailscale.` : null
  if (!answer || (answer.not !== null && answer.not !== 'offline')) return { by: 'command', name, computer, old: answer?.not === 'too_old', note }
  const power = powerOf(answer, false, name, pressed)
  const { going, failed } = power
  const problem = failureText(power.problem, newestPower(answer.requests)?.reason, state, shortName(name))
  return {
    by: 'press', note, press: () => { void ask('hub_on') }, going: going && HUB_ACTIONS[going].mark, again: !!(refused ?? failed), problem: going ? null : refused ?? problem,
    wait: answer.not === 'offline' || status !== 'online' ? `${name} is offline.` : undefined,
  }
}

export function SigningIn({ computer, room }: { computer: Computer; room: Room }) {
  const { id, name, os } = computer
  const way = useWay(computer)
  const awake = useKeepsAwake(computer, false)
  if (!way) return <div aria-busy="true" />
  const { title, text } = signInLead(name, way)
  return (
    <div className="hubt-top" data-small={smallToSignIn(room.width) || undefined}>
      <Intro title={title} wide><p>{text}</p>{awake && way.by !== 'link' && <p>{STAYS_AWAKE}</p>}</Intro>
      <HubSignIn name={name} shape={shapeOf({ id, os }, true)} room={room} way={way} onBack={() => navigate(HUB_SETUP)} />
    </div>
  )
}
