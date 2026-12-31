import { Tag, Tooltip } from '../../../design-system/index.ts'
import { StageMark } from '../kit/marks.tsx'
import { isInLine } from '../press/line.ts'
import type { OrderRow } from './row.ts'

export const RowMark = ({ row: { order, stage, state } }: { row: OrderRow }) => <StageMark stage={isInLine(order) ? 'queued' : stage} latestAttempt={state} />

export function OrderStage({ row, mark = false }: { row: OrderRow; mark?: boolean }) {
  const { tone, short, words } = row
  return (
    <Tooltip label={short === words ? '' : words}>
      <Tag tone={tone} {...(mark && { iconNode: <RowMark row={row} /> })}>
        {short === words ? words : <><span aria-hidden="true">{short}</span><span className="sr-only">{words}</span></>}
      </Tag>
    </Tooltip>
  )
}
