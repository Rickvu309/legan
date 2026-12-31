import type { WorkOrder } from '../../../../../shared/index.ts'
import type { Module, Tx } from '../../../platform/index.ts'
import type { TestSignIn } from '../../identity/index.ts'
import { workspace } from '../../workspace/index.ts'
import { factory } from '../index.ts'
import { createRevisions } from '../revisions.ts'
import { createStore } from '../store.ts'
import { createOrders, type Orders } from '../workOrders.ts'
import { BODY, CRITERIA, setup } from './bench.ts'

export async function setupOrders(module: Module<object> = factory) {
  let orders: Orders | undefined
  const watched: Module<object> = {
    ...module,
    start(platform, use) {
      const records = use(workspace)
      const store = createStore(platform, records)
      orders = createOrders({ platform, records, store, revisions: createRevisions(platform, store) })
      return module.start(platform, use)
    },
  }
  const bench = await setup(watched)
  if (!orders) throw new Error('The factory module did not start.')
  let acts = 0
  const inTx = <T>(run: (tx: Tx) => Promise<T>) => bench.platform.db.tx(run)
  const workOrder = async (who: TestSignIn, extra: Record<string, unknown> = {}) => {
    const requirement = await bench.requirement(who)
    const blueprint = await bench.blueprint(who, [requirement.id])
    await bench.approve(who, blueprint.id)
    const made = await bench.call<{ workOrder: WorkOrder }>(who, 'POST', '/factory/work-orders', {
      requestId: 'w1', project: 'portal', blueprint: blueprint.id, title: 'Add the reminder job', body: BODY, criteria: CRITERIA, repository: 'github.com/kestrel/client-portal', ...extra,
    })
    return { requirement, blueprint, order: made.body.workOrder }
  }
  const act = (who: TestSignIn, id: string, action: string, extra: Record<string, unknown> = {}) =>
    bench.call<{ workOrder: WorkOrder }>(who, 'POST', `/factory/work-orders/${id}/${action}`, { requestId: `${action}-${++acts}`, ...extra })
  return { ...bench, inTx, orders, workOrder, act }
}
