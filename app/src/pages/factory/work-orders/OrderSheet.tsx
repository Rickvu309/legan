import type { ReactNode } from 'react'
import type { WorkOrder } from '../../../../../shared/index.ts'
import { Sheet } from '../../../design-system/index.ts'

export type OrderSheetProps = { order: WorkOrder | null; keys: readonly string[]; onOpen: (key: string) => void; onClose: () => void; children: ReactNode }

export function OrderSheet({ order, onClose, children }: OrderSheetProps) {
  return <Sheet id="work-order" label={order ? `${order.key} ${order.title}` : ''} record={order && <p key={order.id}>{order.title}</p>} onClose={onClose}>{children}</Sheet>
}
