import { Tag, Tooltip } from '../../../design-system/index.ts'
import { StageMark } from '../kit/marks.tsx'
import type { OrderRow } from './row.ts'

export function OrderStage({ row: { stage, state, tone, short, words }, mark = false }: { row: OrderRow; mark?: boolean }) {
  return (
    <Tooltip label={short === words ? '' : words}>
      <Tag tone={tone} {...(mark && { iconNode: <StageMark stage={stage} latestAttempt={state} /> })}>
        {short === words ? words : <><span aria-hidden="true">{short}</span><span className="sr-only">{words}</span></>}
      </Tag>
    </Tooltip>
  )
}
