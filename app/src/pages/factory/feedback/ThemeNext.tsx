import type { ReactNode } from 'react'
import type { FeedbackTheme, WorkOrder } from '../../../../../shared/index.ts'
import { Button, Icon } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { recordPath } from '../kit/kinds.ts'
import { SpecMark, StageMark, stageOf, useOrderWords } from '../kit/marks.tsx'
import { RefRow } from '../kit/RecordPage.tsx'
import { useShortList } from '../kit/ShortList.tsx'
import { setThemeStatus } from './actions.ts'
import type { Chain, Step } from './progress.ts'

export function OrderRow({ order }: { order: WorkOrder }) {
  const orderWords = useOrderWords()
  const latest = useStore(s => s.workAttempts)?.find(attempt => attempt.id === order.latestAttempt)?.state
  return <RefRow kind="workOrder" record={order} mark={<StageMark stage={order.stage} latestAttempt={latest} />} end={orderWords(order, stageOf(order.stage, latest).words)} />
}

const MOST_ORDERS = 5

export function ChainRows({ chain: { requirements, blueprints, orders } }: { chain: Chain }) {
  const { shown, more } = useShortList(orders, { first: MOST_ORDERS })
  return (
    <>
      {requirements.map(one => <RefRow key={one.id} kind="requirement" record={one} end="Requirement" />)}
      {blueprints.map(one => <RefRow key={one.id} kind="blueprint" record={one} mark={<SpecMark state={one.approved ? 'approved' : 'draft'} />} end={one.approved ? 'Blueprint, approved' : 'Blueprint, not approved'} />)}
      {shown.map(one => <OrderRow key={one.id} order={one} />)}
      {more}
    </>
  )
}

type NextProps = { theme: FeedbackTheme; step: Step; onWrite: () => void }

export function ThemeNext({ theme, step, onWrite }: NextProps) {
  if (step.at === 'nothing') return <div className="fb-next"><Button kind="primary" size="sm" onClick={onWrite}>Write a requirement</Button></div>
  const { record, words } = step
  const kind = step.at === 'delivered' ? 'workOrder' : step.at
  const open = () => navigate(recordPath(kind, record.key))
  return (
    <div className="fb-next">
      {step.at === 'delivered' && theme.status !== 'done' && <Button kind="primary" size="sm" onClick={() => setThemeStatus([theme], 'done')}>Mark as done</Button>}
      <Button {...(step.at !== 'delivered' && { kind: 'primary' })} size="sm" onClick={open}>Open {record.key}</Button>
      <span className="fb-next-words">{words}</span>
    </div>
  )
}

export function StepCell({ step }: { step: Step }): ReactNode {
  if (step.at === 'nothing') return <span className="fb-nowork">Nothing yet</span>
  if (step.at === 'requirement') return <Cell mark={<Icon name="docRow" />}>{step.record.key} written</Cell>
  if (step.at === 'blueprint') return <Cell mark={<SpecMark state={step.record.approved ? 'approved' : 'draft'} />}>{step.record.key} {step.record.approved ? 'approved' : 'to approve'}</Cell>
  return <OrdersCell order={step.record} short={step.short} />
}

function OrdersCell({ order, short }: { order: WorkOrder; short: string | null }) {
  const orderWords = useOrderWords()
  const latest = useStore(s => s.workAttempts)?.find(attempt => attempt.id === order.latestAttempt)?.state
  return <Cell mark={<StageMark stage={order.stage} latestAttempt={latest} />}>{short ?? `${order.key} ${orderWords(order, stageOf(order.stage, latest).words)}`}</Cell>
}

const Cell = ({ mark, children }: { mark: ReactNode; children: ReactNode }) => <span className="fb-inline">{mark}<span className="fb-cut">{children}</span></span>
