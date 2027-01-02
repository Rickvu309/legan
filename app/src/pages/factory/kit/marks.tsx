import { useCallback, type ReactNode } from 'react'
import { useStore } from '../../../lib/store.ts'
import type { WorkOrder, RunState, WorkOrderStage } from '../../../../../shared/index.ts'
import { Icon, StatusIcon, WorkSessionMark, WorkSpinner } from '../../../design-system/index.ts'
import type { SpecState } from './spec.ts'
import { STARTING, startingIn, startsNow } from '../attempts/starting.ts'
import { liveLabel, factsOf, STAGE_GROUPS, type StageFacts } from './stages.ts'
import '../work-orders/orders-icons.ts'
import './kit.css'

export { STAGE_GROUPS }

type Stage = StageFacts & { mark: ReactNode }

const failed = <WorkSessionMark status="failed" />
const working = <WorkSpinner label={null} />

const MARKS: Record<WorkOrderStage, ReactNode> = {
  draft: <StatusIcon status="backlog" />,
  ready: <StatusIcon status="todo" />,
  queued: <WorkSessionMark status="waiting" />,
  running: working,
  needs_input: <WorkSessionMark status="needs-review" />,
  failed,
  review: <StatusIcon status="in-review" />,
  changes_requested: <StatusIcon status="in-progress" />,
  accepted: <Icon name="check" className="fac-good" />,
  delivering: working,
  delivery_failed: failed,
  delivered: <StatusIcon status="done" />,
  closed: <Icon name="woPullClosed" className="fac-edited" />,
  canceled: <StatusIcon status="canceled" />,
}

const Mark = ({ children }: { children: ReactNode }) => <span className="fac-mark" aria-hidden="true">{children}</span>

const ENDED: Partial<Record<RunState, Pick<Stage, 'words' | 'mark'>>> = {
  lost: { words: 'Lost contact', mark: failed },
  stopped: { words: 'Stopped', mark: MARKS.canceled },
}

type AttemptState = RunState | null | undefined

export const stageOf = (stage: WorkOrderStage, latestAttempt?: AttemptState): Stage => ({ ...factsOf(stage), mark: MARKS[stage] ?? MARKS.draft, ...(stage === 'failed' && latestAttempt && ENDED[latestAttempt]) })

export const StageMark = ({ stage, latestAttempt }: { stage: WorkOrderStage; latestAttempt?: AttemptState }) => <Mark>{stageOf(stage, latestAttempt).mark}</Mark>

type SpecMarkState = SpecState['state'] | 'approved'

const SPEC: Record<SpecMarkState, ReactNode> = {
  draft: <StatusIcon status="backlog" />,
  approved: <Icon name="checkCircle" className="fac-good" />,
  frozen: null,
  edited: <Icon name="pencil" className="fac-edited" />,
}

export const SpecMark = ({ state, frozen }: { state: SpecMarkState; frozen?: ReactNode }) => {
  const mark = SPEC[state] ?? frozen
  return mark ? <Mark>{mark}</Mark> : null
}

export function useOrderWords() {
  const workAttempts = useStore(s => s.workAttempts)
  const agentRuns = useStore(s => s.agentRuns)
  const starting = useStore(startingIn)
  return useCallback((order: WorkOrder, fallback: string) => liveLabel(order, { workAttempts, agentRuns }) ?? ((order.stage === 'queued' || order.stage === 'running') && startsNow(starting, order.latestAttempt) ? STARTING : fallback), [workAttempts, agentRuns, starting])
}
