import type { WorkOrder } from '../../../../../shared/index.ts'
import { toast } from '../../../design-system/index.ts'
import { newRequestId } from '../../../lib/remote/index.ts'
import { factoryApi } from '../api.ts'
import { refusalOf } from '../kit/refusal.ts'

export async function leaveLine({ id, key }: Pick<WorkOrder, 'id' | 'key'>): Promise<boolean> {
  try {
    const { left } = await factoryApi().leaveLine(id, { requestId: newRequestId('leave-line') })
    toast(left ? `${key} is out of the line` : `${key} was no longer in line, so nothing changed`)
    return true
  } catch (error) {
    toast(refusalOf(error), { tone: 'error' })
    return false
  }
}
