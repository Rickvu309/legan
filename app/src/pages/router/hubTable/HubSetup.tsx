import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import type { Computer, HubPlan } from '../../../../../shared/index.ts'
import { Button, EmptyState, Icon } from '../../../design-system/index.ts'
import { actions } from '../../../shell/actions.ts'
import { useMyComputers, useMyHubs } from '../mine.ts'
import { hubPath } from '../moved.ts'
import { HubChoose, LEAD, makesHub } from './HubChoose.tsx'
import { ENDED, failureText } from './needs.ts'
import { useTailscale, useTailscaleBook } from '../tailscaleAsking.ts'
import { blocksJoining } from '../tailscaleSignIn.ts'
import { HubSignIn, signInLead, type SignInWay } from './HubSignIn.tsx'
import type { TableDoes } from './HubTable.tsx'
import { px } from './HubThings.tsx'
import { useKeepsFocus } from './keepsFocus.ts'
import type { Next } from './nextStep.ts'
import { askAgain, endPlan, useAsking, type Asking } from './planAsking.ts'
import { firstStepOf, othersLine, reasonOf } from './planFacts.ts'
import { shapeOf, shortName, stepsOf, type Choice, type HubTable, type Step } from './tableFacts.ts'
import { smallToChoose, smallToSignIn, type Room } from './tableLayout.ts'

export function Intro({ title, follows, still, wide, width, children }: { title: string; follows?: string | null; still?: boolean; wide?: boolean; width?: number; children?: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (!still && document.activeElement === document.body) ref.current?.focus({ preventScroll: true }) }, [title, follows, still])
  return (
    <div className="hubt-intro" data-wide={wide || undefined} style={width === undefined ? undefined : { maxWidth: px(width) }}>
      <h1 ref={ref} tabIndex={-1}>{title}</h1>
      {children}
    </div>
  )
}

function StepRow({ step: { ok, name, says, act }, main, does, bringIn }: { step: Step; main: boolean; does: TableDoes; bringIn: (machine: string) => void }) {
  const keeps = useKeepsFocus<HTMLLIElement>()
  return (
    <li data-ok={ok || undefined} {...keeps}>
      <Icon name={ok ? 'checkCircle' : 'statusTodo'} size={16} />
      <span><b>{name}<span className="sr-only">{ok ? ', done' : ', not done'}</span></b><span>{says}</span></span>
      {act?.does === 'add_account' && <Button size="sm" kind={main ? 'primary' : 'secondary'} onClick={does.add}>{act.label}</Button>}
      {act?.does === 'add_computer' && <Button size="sm" onClick={() => actions.addComputer?.()}>{act.label}</Button>}
      {act?.does === 'see' && <Button size="sm" kind={main ? 'primary' : 'secondary'} aria-label={`${act.label}: ${name}`} onClick={() => does.see(act.machine!)}>{act.label}</Button>}
      {act?.does === 'use' && <Button size="sm" disabledReason={does.blocked} onClick={() => bringIn(act.machine!)}>{act.label}</Button>}
    </li>
  )
}

export function SetupParts({ table, main, does, bringIn }: { table: HubTable; main: Next | null; does: TableDoes; bringIn: (machine: string) => void }) {
  const steps = stepsOf(table)
  const name = shortName(table.name)
  return (
    <div className="hubt-parts" data-setup>
      <section aria-labelledby="hubt-steps">
        <header><h2 id="hubt-steps">Finish setting up</h2><span>{steps.filter(({ ok }) => ok).length} of {steps.length} done</span></header>
        <ul className="hubt-checks">{steps.map(step => <StepRow key={step.name} step={step} main={!!main && step.act?.does === main.does && (step.act.machine ?? null) === main.machine} does={does} bringIn={bringIn} />)}</ul>
      </section>
      <section aria-labelledby="hubt-know">
        <header><h2 id="hubt-know">Good to know</h2><Button size="sm" kind="ghost" onClick={() => does.open({ is: 'hub', id: null })}>Details</Button></header>
        <ul className="hubt-checks">
          <li><Icon name="shield" size={16} /><span><b>Who can read your prompts</b><span>Anyone who controls {name} can use these accounts and read every prompt sent through it.</span></span></li>
          <li><Icon name="computer" size={16} /><span><b>When {name} is off or asleep</b><span>Your other computers can’t use its AI accounts.</span></span></li>
          <li><Icon name="people" size={16} /><span><b>Using it for work?</b><span>Tailscale’s free plan is for non-commercial use. Work needs a paid plan.</span></span></li>
        </ul>
      </section>
    </div>
  )
}

export function Choosing({ choices, room, first, ended, onMade }: { choices: readonly Choice[]; room: Room; first?: string | undefined; ended: boolean; onMade: () => void }) {
  const computers = useMyComputers()
  const has = useMyHubs()[0]
  if (!choices.length) return (
    <EmptyState title="Add a computer first" text="A hub is one of your own computers. Add the one that’s always on, then choose it here." action={<Button kind="primary" onClick={() => actions.addComputer?.()}>Add computer</Button>} />
  )
  return (
    <div className="hubt-top" data-small={smallToChoose(room.width, choices.length) || undefined}>
      <Intro title={LEAD.title} wide><p>{LEAD.text}</p>{ended && <div className="hubt-news" role="status"><p>{ENDED}</p></div>}{has && <div className="hubt-news" role="status"><p>You have a hub on {shortName(computers.find(({ id }) => id === has.machine)?.name ?? 'another computer')}.</p><Button to={hubPath(has.machine)}>Open it</Button></div>}</Intro>
      <HubChoose choices={choices} room={room} first={first} decides={makesHub(onMade)} />
    </div>
  )
}

function useWay(computer: Computer, plan: HubPlan, { busy, ask }: Asking): SignInWay | null {
  const { id, name, os, status } = computer
  const book = useTailscaleBook(undefined, useMemo(() => [computer], [computer]))
  const on = useTailscale(book, { computer, machine: id, name })
  const { waits, state, view } = on
  const short = shortName(name)
  const asked = firstStepOf(plan.hub, short, status === 'online', os)
  const byTailscale = asked.by === 'tailscale'
  if (byTailscale && waits) return null
  if (view && ((byTailscale || asked.problem) && blocksJoining(state, name) || byTailscale && state?.tailscale === 'unreadable')) return { by: 'link', on, computer }
  const step = byTailscale && state?.tailscale === 'running' ? firstStepOf({ ...plan.hub, state: 'turning_on', reason: null }, short, status === 'online')
    : { ...asked, says: asked.problem ? failureText(asked.says, reasonOf(plan.hub), state, short)! : asked.says }
  return { by: 'step', step, computer, busy, press: () => { void ask(() => askAgain(plan.id, id), 'Legan couldn’t ask for this. Try again.') } }
}

export function SigningIn({ computer, plan, room, onBack }: { computer: Computer; plan: HubPlan; room: Room; onBack: (back: () => Promise<boolean>) => void }) {
  const { id, name, os } = computer
  const asking = useAsking()
  const computers = useMyComputers()
  const way = useWay(computer, plan, asking)
  if (!way) return <div aria-busy="true" />
  const { title, text } = signInLead(name, way)
  return (
    <div className="hubt-top" data-small={smallToSignIn(room.width) || undefined}>
      <Intro title={title} wide><p>{text}</p></Intro>
      <HubSignIn name={name} shape={shapeOf({ id, os }, true)} room={room} way={way} failed={asking.failed} others={plan.from ? `${shortName(computers.find(one => one.id === plan.from!.machine)?.name ?? 'The old hub')} keeps its hub until you move.` : othersLine(plan, computers)} onBack={() => onBack(() => asking.ask(() => endPlan(plan.id), 'Legan couldn’t go back. Try again.'))} />
    </div>
  )
}
