import type { ReactNode } from 'react'
import type { WorkOrder } from '../../../../../shared/index.ts'
import { Sheet } from '../../../design-system/index.ts'
import { navigate, useRoute } from '../../../lib/router.ts'
import { recordPath } from '../kit/kinds.ts'
import { OrderActions, OrderHead } from './OrderHead.tsx'
import { OrderRecord } from './OrderRecord.tsx'

export type OrderSheetProps = { order: WorkOrder | null; keys: readonly string[]; onClose: () => void; children: ReactNode; full?: boolean }

const step = (key: string) => navigate(recordPath('workOrder', key), { replace: true })

export function OrderSheet({ order, keys, onClose, children, full }: OrderSheetProps) {
  const { query } = useRoute()
  return (
    <Sheet id="work-order" label={order ? `${order.key} ${order.title}` : ''} onClose={onClose} {...(full && { expanded: true })}
      head={order && <OrderHead key={order.id} order={order} />}
      actions={order && <OrderActions order={order} keys={keys} onStep={step} />}
      record={order && <OrderRecord key={order.id} order={order} open={Number(query['attempt']) || null} />}>
      {children}
    </Sheet>
  )
}
