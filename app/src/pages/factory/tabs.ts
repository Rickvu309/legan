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
]
