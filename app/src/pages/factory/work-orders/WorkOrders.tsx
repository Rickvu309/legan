import { useMemo, useState } from 'react'
import { Button, Crumbs, EmptyState, Panel, Tooltip } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { AgentButton } from '../../../shell/AgentButton.tsx'
import type { ModulePageProps } from '../frame/modules.ts'
import { listPath, recordPath } from '../kit/kinds.ts'
import { useRecords } from '../kit/useEdits.ts'
import { arrange, unfolded, type OrderGroup } from './arrange.ts'
import { openNewWorkOrder } from './NewWorkOrder.tsx'
import { OrdersBoard } from './OrdersBoard.tsx'
import { OrderSheet } from './OrderSheet.tsx'
import { OrdersRoadmap } from './OrdersRoadmap.tsx'
import { OrdersTable } from './OrdersTable.tsx'
import { OrdersToolbar } from './OrdersToolbar.tsx'
import { useOrderRows } from './rows.ts'
import { useOrderFacts } from './useOrderFacts.ts'
import { useOrdersView } from './view.ts'
import '../frame/frame.css'
import './work-orders.css'

const SHOWS = { table: OrdersTable, board: OrdersBoard, roadmap: OrdersRoadmap }

const openOrder = (key: string) => navigate(recordPath('workOrder', key))

export function WorkOrders({ project, record }: ModulePageProps) {
  const rows = useOrderRows(project.id)
  const facts = useOrderFacts(project.id)
  const views = useOrdersView(project.id)
  const { view, set } = views
  const [search, setSearch] = useState('')
  const buildable = useRecords('blueprints', project.id).some(one => one.approved)
  const arranged = useMemo(() => arrange(rows, view, search, facts), [rows, view, search, facts])
  const keys = useMemo(() => arranged.groups.flatMap(group => view.closed.includes(group.id) ? [] : (view.show === 'table' ? unfolded(group.rows, view.closed) : group.rows).map(row => row.key)), [arranged, view.closed, view.show])
  const order = useStore(s => record ? s.workOrders?.find(one => one.key === record) ?? null : null)
  const add = (group: OrderGroup) => openNewWorkOrder({ project: project.id, ...group.links })
  const Show = SHOWS[view.show]
  const list = listPath('workOrder', project.id)
  return (
    <Panel className="fac-module" bodyClassName="wo-body" title={<Crumbs items={order ? [{ label: 'Work orders', to: list }, { label: order.key }] : [{ label: 'Work orders' }]} />} actions={(
      <>
        {!order && <Tooltip label="New work order" keys="N then W"><Button className="fac-create" icon="plus" aria-label="New work order" onClick={() => openNewWorkOrder({ project: project.id })}><span className="fac-create-label">New work order</span></Button></Tooltip>}
        <AgentButton context={{ type: 'project', id: project.id }} />
      </>
    )}>
      <OrderSheet order={order} keys={keys} onClose={() => navigate(list)}>
        {rows.length ? (
          <div className="wo-list">
            <OrdersToolbar project={project.id} rows={rows} arranged={arranged} facts={facts} views={views} search={search} onSearch={setSearch} />
            <Show project={project.id} rows={rows} arranged={arranged} facts={facts} view={view} set={set} openId={order?.id ?? null} onOpen={openOrder} onAdd={add} onClear={() => { setSearch(''); set({ filters: [] }) }} />
          </div>
        ) : (
          <EmptyState variant="compact" illustration="issues" title="No work orders yet" text="A work order is one piece of work that an agent can build and you can check.">
            <Button kind="primary" onClick={() => openNewWorkOrder({ project: project.id })}>New work order</Button>
            {!buildable && <Button onClick={() => navigate(listPath('blueprint', project.id))}>See blueprints</Button>}
          </EmptyState>
        )}
      </OrderSheet>
    </Panel>
  )
}
