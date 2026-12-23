import { Crumbs, Panel } from '../../../design-system/index.ts'
import { FACTORY_START } from '../frame/paths.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { RecordCrumb } from '../kit/RecordCrumb.tsx'
import { OrderSheet } from './OrderSheet.tsx'

const NO_KEYS: readonly string[] = []

export function LoneWorkOrder({ params }: { params: Record<string, string> }) {
  const order = useStore(s => s.workOrders?.find(one => one.key === params['id'])) ?? null
  return (
    <Panel className="fac-module" bodyClassName="wo-body" title={<Crumbs items={[{ label: 'Factory', to: FACTORY_START }, { label: order && <RecordCrumb record={order} /> }]} />}>
      <OrderSheet full order={order} keys={NO_KEYS} onClose={() => navigate(FACTORY_START)}>{null}</OrderSheet>
    </Panel>
  )
}
