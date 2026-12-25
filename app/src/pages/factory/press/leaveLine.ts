import type { WorkOrder } from '../../../../../shared/index.ts'
import { toast } from '../../../design-system/index.ts'
import { newRequestId } from '../../../lib/remote/index.ts'
import { factoryApi } from '../api.ts'
import { refusalOf } from '../work-orders/useOrderAction.ts'

export async function leaveLine({ id, key }: Pick<WorkOrder, 'id' | 'key'>): Promise<void> {
  try {
    await factoryApi().leaveLine(id, { requestId: newRequestId('leave-line') })
    toast(`${key} is out of the line`)
  } catch (error) {
    toast(refusalOf(error), { tone: 'error' })
  }
}
