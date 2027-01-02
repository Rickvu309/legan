import type { WorkOrder } from '../../../../../shared/index.ts'
import { HttpError, type Tx } from '../../../platform/index.ts'
import type { Reader } from '../../workspace/index.ts'
import { recordScope } from '../access.ts'
import type { Factory } from '../context.ts'
import { accessIn, createSwitch, requireOn, type Access } from '../switch.ts'

export type ReadActions = {
  access(tx: Tx, caller: Reader): Promise<Access>
  idOf(tx: Tx, caller: Reader, kind: 'work_order', name: string): Promise<string | null>
  workOrder(tx: Tx, caller: Reader, id: string): Promise<{ order: WorkOrder } | null>
}

export function createReadActions(factory: Factory): ReadActions {
  const { records, store } = factory
  const off = createSwitch(records)

  const isOpen = async (tx: Tx, caller: Reader, id: string): Promise<boolean> => {
    try {
      await store.requireOpen(tx, caller, recordScope('workOrders', id))
      return true
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) return false
      throw error
    }
  }

  return {
    access: (tx, { workspace }) => accessIn(factory, tx, workspace),

    async idOf(tx, caller, _kind, name) {
      const { workspace } = caller
      await requireOn(off, tx, workspace)
      const key = name.trim().toUpperCase()
      const rows = await records.list(workspace, 'workOrders', { tx, fields: ['key'] })
      const id = rows.find(one => one.data && !one.deleted && (one.id === name || one.data.key === key))?.id
      return id && await isOpen(tx, caller, id) ? id : null
    },

    async workOrder(tx, caller, id) {
      const { workspace } = caller
      await requireOn(off, tx, workspace)
      if (!await isOpen(tx, caller, id)) return null
      const found = await store.read(workspace, 'workOrders', id, tx)
      return found && { order: { ...found.data, id } }
    },
  }
}
