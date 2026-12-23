import type { TestStatus } from '../../../../../shared/index.ts'
import { Tag, Tooltip } from '../../../design-system/index.ts'
import { STATUSES, doneOf, totalOf, type Counts, type RunState } from './model.ts'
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
