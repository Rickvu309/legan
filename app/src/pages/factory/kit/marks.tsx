import type { ReactNode } from 'react'
import type { RunState, WorkOrderStage } from '../../../../../shared/index.ts'
import { Icon, StatusIcon, WorkSessionMark, WorkSpinner } from '../../../design-system/index.ts'
import type { SpecState } from './spec.ts'
import './kit.css'

export const STAGE_GROUPS = ['Needs you', 'Working', 'Ready', 'Draft', 'Delivered', 'Canceled'] as const

type Stage = { words: string; short?: string; group: typeof STAGE_GROUPS[number]; mark: ReactNode }

const failed = <WorkSessionMark status="failed" />
const working = <WorkSpinner label={null} />

const STAGES: Record<WorkOrderStage, Stage> = {
  draft: { words: 'Draft', group: 'Draft', mark: <StatusIcon status="backlog" /> },
  ready: { words: 'Ready', group: 'Ready', mark: <StatusIcon status="todo" /> },
  queued: { words: 'Waiting for a computer', short: 'Waiting', group: 'Working', mark: <WorkSessionMark status="waiting" /> },
  running: { words: 'Building', group: 'Working', mark: working },
  needs_input: { words: 'Needs your input', short: 'Needs you', group: 'Needs you', mark: <WorkSessionMark status="needs-review" /> },
  failed: { words: 'Build failed', short: 'Failed', group: 'Needs you', mark: failed },
  review: { words: 'Ready for review', short: 'Review', group: 'Needs you', mark: <StatusIcon status="in-review" /> },
  changes_requested: { words: 'Changes requested', short: 'Changes', group: 'Needs you', mark: <StatusIcon status="in-progress" /> },
  accepted: { words: 'Accepted, not delivered', short: 'Accepted', group: 'Needs you', mark: <Icon name="check" className="fac-good" /> },
  delivering: { words: 'Delivering', group: 'Working', mark: working },
  delivery_failed: { words: 'Delivery failed', short: 'Not delivered', group: 'Needs you', mark: failed },
  delivered: { words: 'Delivered', group: 'Delivered', mark: <StatusIcon status="done" /> },
  canceled: { words: 'Canceled', group: 'Canceled', mark: <StatusIcon status="canceled" /> },
}

const Mark = ({ children }: { children: ReactNode }) => <span className="fac-mark" aria-hidden="true">{children}</span>

const ENDED: Partial<Record<RunState, Stage>> = {
  lost: { ...STAGES.failed, words: 'Lost contact', short: 'Lost' },
  stopped: { ...STAGES.failed, words: 'Stopped', short: 'Stopped', mark: STAGES.canceled.mark },
}

type AttemptState = RunState | null | undefined

export const stageOf = (stage: WorkOrderStage, latestAttempt?: AttemptState): Stage => (stage === 'failed' && latestAttempt && ENDED[latestAttempt]) || STAGES[stage]

export const StageMark = ({ stage, latestAttempt }: { stage: WorkOrderStage; latestAttempt?: AttemptState }) => <Mark>{stageOf(stage, latestAttempt).mark}</Mark>

const SPEC: Record<SpecState['state'], ReactNode> = {
  draft: <StatusIcon status="backlog" />,
  approved: <Icon name="checkCircle" className="fac-good" />,
  frozen: null,
  edited: <Icon name="pencil" className="fac-edited" />,
}

export const SpecMark = ({ state, frozen }: { state: SpecState['state']; frozen?: ReactNode }) => {
  const mark = SPEC[state] ?? frozen
  return mark ? <Mark>{mark}</Mark> : null
}
