import type { ReactNode } from 'react'
import type { PullRequest, TestStatus } from '../../../../../shared/index.ts'
import { Button, Callout, Tag, Tooltip } from '../../../design-system/index.ts'
import { STATUSES, awaitsConfirm, doneOf, totalOf, type Counts, type Last, type RunState } from './model.ts'
import '../work-orders/orders-icons.ts'
import './icons.ts'
import './tests.css'

type Look = { label: string; tone: 'neutral' | 'success' | 'danger' | 'warning' | 'progress' | 'review'; icon: string }

export const RESULT: Record<TestStatus, Look & { key: string }> = {
  passed: { label: 'Passed', tone: 'success', icon: 'tstPassed', key: '1' },
  failed: { label: 'Failed', tone: 'danger', icon: 'tstFailed', key: '2' },
  blocked: { label: 'Blocked', tone: 'warning', icon: 'tstBlocked', key: '3' },
  skipped: { label: 'Skipped', tone: 'neutral', icon: 'tstSkipped', key: '4' },
  untested: { label: 'Untested', tone: 'neutral', icon: 'tstUntested', key: '5' },
}

const RUN: Record<RunState, Look> = {
  running: { label: 'In progress', tone: 'progress', icon: 'statusInProgress' },
  passed: { label: 'All passed', tone: 'success', icon: 'tstPassed' },
  failed: { label: 'Ended with failures', tone: 'danger', icon: 'tstFailed' },
  ended: { label: 'Ended', tone: 'neutral', icon: 'clock' },
}

export const ResultTag = ({ status }: { status: TestStatus }) => <Tag tone={RESULT[status].tone} icon={RESULT[status].icon}>{RESULT[status].label}</Tag>

export const AgainTag = () => <Tag tone="review" icon="tstAgain"><span className="tst-long">Ready to test again</span><span className="tst-short">Test again</span></Tag>

export const WaitTag = ({ pull }: { pull: PullRequest }) => <Tag tone="info" icon="woPullOpen">{`Fix in #${pull.number}`}</Tag>

export const TEXT_CHANGED = 'Passed before the text changed'

const ChangedTag = ({ brief }: { brief: boolean }) => brief
  ? <Tooltip label={TEXT_CHANGED}><Tag icon={RESULT.untested.icon} aria-label={TEXT_CHANGED}>Text changed</Tag></Tooltip>
  : <span className="tst-changed">{TEXT_CHANGED}</span>

export const TO_CONFIRM = 'Passed by the agent, not confirmed'

const ConfirmTag = ({ brief }: { brief: boolean }) => brief ? <Tooltip label={TO_CONFIRM}><Tag tone="review" icon={RESULT.untested.icon} aria-label={TO_CONFIRM}>To confirm</Tag></Tooltip> : <span className="tst-changed">{TO_CONFIRM}</span>

export type Shown = TestStatus | 'again' | 'waiting' | 'confirm'

export const shownLabel = (state: Shown): string => state === 'again' ? 'Ready to test again' : state === 'waiting' ? 'Fix not merged yet' : state === 'confirm' ? 'To confirm' : RESULT[state].label

export const confirmText = (count: number): string => `${count} ${count === 1 ? 'pass' : 'passes'} to confirm`

type StandingProps = { last: Last; again: boolean; waiting: PullRequest | null; never?: ReactNode; brief?: boolean }

export function Standing({ last, again, waiting, never, brief = false }: StandingProps) {
  const { result, changed } = last
  if (again) return <AgainTag />
  if (waiting) return <WaitTag pull={waiting} />
  if (awaitsConfirm(last)) return <ConfirmTag brief={brief} />
  if (changed) return <ChangedTag brief={brief} />
  return result ? <ResultTag status={result.status} /> : never ?? <ResultTag status="untested" />
}

export function Awaiting({ pull }: { pull: PullRequest }) {
  return (
    <Callout size="sm" icon="woPullOpen" title={`Fix in pull request #${pull.number}`}>
      <p>It’s ready to test again when the pull request is merged. Until then, test it only where the fix already runs.</p>
      <Button size="sm" icon="openOut" href={pull.url} target="_blank" rel="noreferrer">Open pull request</Button>
    </Callout>
  )
}

export const RunTag = ({ state, again }: { state: RunState; again: boolean }) => again ? <AgainTag /> : <Tag tone={RUN[state].tone} icon={RUN[state].icon}>{RUN[state].label}</Tag>

export const countsText = (counts: Counts): string => STATUSES.filter(status => counts[status]).map(status => `${counts[status]} ${RESULT[status].label.toLowerCase()}`).join(', ') || 'No test cases'

export const doneText = (counts: Counts): string => `${doneOf(counts)} of ${totalOf(counts)} done`

export function CountsBar({ counts }: { counts: Counts }) {
  const total = totalOf(counts)
  return (
    <Tooltip label={countsText(counts)}>
      <span className="tst-bar" role="img" aria-label={countsText(counts)}>
        {total > 0 && STATUSES.map(status => counts[status] > 0 && <span key={status} data-status={status} style={{ flexGrow: counts[status] }} />)}
      </span>
    </Tooltip>
  )
}
