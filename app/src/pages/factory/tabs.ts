import type { ComponentType } from 'react'
import type { Project } from '../../../../shared/index.ts'
import { lazyTab } from './kit/lazyTab.tsx'

export type FactoryTab = {
  id: 'requirements' | 'blueprints' | 'work-orders'
  label: string
  action: { label: string; run: (project: Project) => void }
  Body: ComponentType<{ project: Project }>
}

export const FACTORY_TABS: readonly FactoryTab[] = [
  {
    id: 'requirements',
    label: 'Requirements',
    action: { label: 'New requirement', run: project => void import('./requirements/NewRequirement.tsx').then(m => m.openNewRequirement({ project: project.id })) },
    Body: lazyTab('Requirements', () => import('./requirements/Requirements.tsx').then(m => m.Requirements)),
  },
  {
    id: 'blueprints',
    label: 'Blueprints',
    action: { label: 'New blueprint', run: project => void import('./blueprints/NewBlueprint.tsx').then(m => m.openNewBlueprint({ project: project.id })) },
    Body: lazyTab('Blueprints', () => import('./blueprints/Blueprints.tsx').then(m => m.Blueprints)),
  },
  {
    id: 'work-orders',
    label: 'Work orders',
    action: { label: 'New work order', run: project => void import('./work-orders/NewWorkOrder.tsx').then(m => m.openNewWorkOrder({ project: project.id })) },
    Body: lazyTab('Work orders', () => import('./work-orders/WorkOrders.tsx').then(m => m.WorkOrders)),
  },
]
