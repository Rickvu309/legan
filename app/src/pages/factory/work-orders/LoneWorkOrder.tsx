import { Crumbs, Panel } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { OrderSheet } from './OrderSheet.tsx'

const NO_KEYS: readonly string[] = []

export function LoneWorkOrder({ params }: { params: Record<string, string> }) {
  const order = useStore(s => s.workOrders?.find(one => one.key === params['id'])) ?? null
  return (
    <Panel className="wo-panel" bodyClassName="wo-body" title={<Crumbs items={[{ label: 'Projects', to: '/projects' }, { label: order?.key ?? '' }]} />}>
      <OrderSheet full order={order} keys={NO_KEYS} onClose={() => navigate('/projects')}>{null}</OrderSheet>
    </Panel>
  )
}
