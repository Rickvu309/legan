import type { AgentStep } from '../../../../../shared/index.ts'
import { ActivityItem } from '../../../design-system/index.ts'
import { AGENT_ICON, AgentMark, byline } from '../../../lib/byline/byline.tsx'
import { useDisplayPeople, useTime } from '../../../lib/presentation.ts'
import { useStore } from '../../../lib/store.ts'
import { whenText } from './clock.ts'
import type { StepEvent } from './steps.ts'
import './step.css'

export function useNamed() {
  const people = useDisplayPeople()
  const { me, account } = useStore(s => s.session)
  return (id: string) => people.find(one => one.id === (id === account ? me : id))
}

export function useNameOf(): (id: string) => string {
  const named = useNamed()
  return id => named(id)?.name ?? 'someone who left'
}

export function StepName({ step: { by, agent } }: { step: AgentStep }) {
  return <span className="fac-step-name">{byline(useNameOf()(by), agent)}</span>
}

export const StepLine = ({ does, step }: { does: string; step: AgentStep }) => <p className="fac-step"><AgentMark size={14} /><span>{does} <StepName step={step} /></span></p>

export function StepItem({ event: { text, at, step } }: { event: StepEvent }) {
  const time = useTime()
  const me = useStore(s => s.session.me)
  const name = useDisplayPeople().find(one => one.id === me)?.name ?? 'You'
  const nameOf = useNameOf()
  const when = time(whenText(at))
  return step
    ? <ActivityItem icon={AGENT_ICON} actorName={step.agent.name} action={`for ${nameOf(step.by)} ${text}`} time={when} />
    : <ActivityItem actor={me} actorName={name} action={text} time={when} />
}
