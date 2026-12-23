import { Icon, WorkSessionMark } from '../../../design-system/index.ts'
import { StageMark } from '../kit/marks.tsx'
import type { HomeMark } from './home.ts'

export function Mark({ mark }: { mark: HomeMark }) {
  if (mark.of === 'order') return <StageMark stage={mark.stage} latestAttempt={mark.latest} />
  return <span className="fac-mark" aria-hidden="true">{mark.of === 'icon' || mark.status === 'done' ? <Icon name={mark.of === 'icon' ? mark.icon : 'chat'} /> : <WorkSessionMark status={mark.status as Parameters<typeof WorkSessionMark>[0]['status']} />}</span>
}
