import type { ComponentProps } from 'react'
import type { ChatBuild, WorkAttempt } from '../../../../../shared/index.ts'
import { toast, usePerson } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import type { actions } from '../../../shell/actions.ts'
import { answerPath } from '../attempts/answers.ts'
import { isOnTheMove } from '../attempts/move.ts'
import { stopBuild } from '../attempts/runApi.ts'
import { useReviewOf, useRuns } from '../attempts/useAttempt.ts'
import { gist, stateOf } from '../attempts/words.ts'
import { recordPath } from '../kit/kinds.ts'
import { refusalOf } from '../kit/refusal.ts'
import { stageIs } from '../kit/stages.ts'
import { leaveLine } from '../press/leaveLine.ts'
import { sentence } from '../press/words.ts'
import type { OrderRow } from '../work-orders/row.ts'
import { useOrderRows } from '../work-orders/rows.ts'

type Props = ComponentProps<NonNullable<typeof actions.factoryAgent>['BuildRows']>
type Row = Props['Row']
type BuildLine = ComponentProps<Row>

const MARKS: Record<WorkAttempt['state'], BuildLine['status']> = { queued: 'waiting', running: 'running', stopping: 'stopping', waiting_input: 'needs-review', done: 'done', failed: 'failed', stopped: 'stopped', lost: 'lost' }

const nameOf = ({ key, name }: OrderRow): string => `${key} ${name}`.trim()
const both = (words: string, why: string | null): string => (why ? `${words}. ${sentence(why)}` : words)

function LineRow({ line, press, leftBy, row, Row }: Pick<ChatBuild, 'line' | 'leftBy'> & { press: string | undefined; row: OrderRow; Row: Row }) {
  const person = usePerson(leftBy)
  const { order, key, why } = row
  const waits = line === 'waits'
  const says = waits ? both('In line', why) : line === 'refused' ? (order.line?.press === press && why) || 'Not started' : `Taken out of the line${person ? ` by ${person.name}` : ''}`
  return (
    <Row status={waits ? 'waiting' : line === 'refused' ? 'failed' : 'stopped'} done={false} name={nameOf(row)} to={recordPath('workOrder', key)} facts={[says]}
      stop={waits ? { label: 'Take out of the line', name: `Take out of the line, ${key}`, of: order.line?.press, isStopping: false, act: () => leaveLine(order) } : null} />
  )
}

function AttemptRow({ attempt, stops, row, Row }: { attempt: WorkAttempt; stops: boolean; row: OrderRow; Row: Row }) {
  const review = useReviewOf(attempt)
  const run = useRuns(attempt).at(-1)?.id ?? attempt.run
  const { state, target, moving } = attempt
  const moves = isOnTheMove(attempt)
  const isNow = row.order.latestAttempt === attempt.id && !row.order.line
  const why = state === 'failed' ? gist(attempt) : isNow ? row.why : null
  const act = async () => {
    try {
      await stopBuild(run)
      return true
    } catch (error) {
      toast(refusalOf(error), { tone: 'error', replaceKey: 'stop-failed' })
      return false
    }
  }
  const isStopping = state === 'stopping' && !moves
  const mayStop = stops && (moves || state === 'queued' || state === 'running' || state === 'waiting_input' || state === 'lost')
  return (
    <Row status={moves ? 'running' : MARKS[state]} done={state === 'done'} name={nameOf(row)} to={state === 'waiting_input' ? answerPath(row.key, attempt.n) : recordPath('workOrder', row.key)}
      agent={target.agent} model={target.model} run={run} facts={[target.machineName, both(isNow && !isStopping ? row.words : stateOf(attempt, review).words, why)]}
      stop={mayStop || isStopping ? { label: 'Stop', name: `Stop “${row.key}”`, of: `${run}:${moving?.state ?? ''}`, isStopping, act } : null} />
  )
}

export function BuildRows({ project, builds, Row }: Props) {
  const rows = useOrderRows(project)
  const attempts = useStore(s => s.workAttempts)
  return (
    <>
      {builds.map(({ order, attempt: id, line, press, stops, leftBy }) => {
        const row = rows.find(one => one.id === order)
        const hasStarted = line === 'waits' && row && !row.order.line && stageIs(row.stage, 'beingBuilt')
        const attempt = id || hasStarted ? attempts?.find(one => one.id === (id ?? row?.order.latestAttempt)) : undefined
        if (!row || (id && !attempt)) return null
        return attempt ? <AttemptRow key={order} attempt={attempt} stops={stops} row={row} Row={Row} /> : <LineRow key={order} line={line} press={press} leftBy={leftBy} row={row} Row={Row} />
      })}
    </>
  )
}
