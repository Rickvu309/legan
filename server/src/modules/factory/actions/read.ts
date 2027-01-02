import type { WorkOrder } from '../../../../../shared/index.ts'
import type { Tx } from '../../../platform/index.ts'
import type { Reader } from '../../workspace/index.ts'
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

  return {
    access: (tx, { workspace }) => accessIn(factory, tx, workspace),

    async idOf(tx, { workspace }, _kind, name) {
      await requireOn(off, tx, workspace)
      const key = name.trim().toUpperCase()
      const rows = await records.list(workspace, 'workOrders', { tx, fields: ['key'] })
      return rows.find(({ id, data, deleted }) => data && !deleted && (id === name || data.key === key))?.id ?? null
    },

    async workOrder(tx, { workspace }, id) {
      await requireOn(off, tx, workspace)
      const found = await store.read(workspace, 'workOrders', id, tx)
      return found && { order: { ...found.data, id } }
    },
  }
}
