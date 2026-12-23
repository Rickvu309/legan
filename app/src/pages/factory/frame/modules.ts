import type { ComponentType } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { openNewBlueprint } from '../blueprints/NewBlueprint.tsx'
import { BlueprintsAside } from '../blueprints/BlueprintsAside.tsx'
import { Blueprints } from '../blueprints/Blueprints.tsx'
import { openAddFeedback } from '../feedback/AddFeedback.tsx'
import { FeedbackAside } from '../feedback/FeedbackAside.tsx'
import { FeedbackPage } from '../feedback/FeedbackPage.tsx'
import { useNewCount } from '../feedback/useFeedback.ts'
import { Home } from '../home/Home.tsx'
import type { RecordKind } from '../kit/kinds.ts'
import { openNewRequirement } from '../requirements/NewRequirement.tsx'
import { Requirements } from '../requirements/Requirements.tsx'
import { RequirementsAside } from '../requirements/RequirementsAside.tsx'
import { openNewWorkOrder } from '../work-orders/NewWorkOrder.tsx'
import { useNeedsYou } from '../work-orders/useNeedsYou.ts'
import { WorkOrders } from '../work-orders/WorkOrders.tsx'
import type { ModuleId } from './paths.ts'
import './icons.ts'

export type ModulePageProps = { project: Project; section: string | null; kind: RecordKind | null; record: string | null }

export type FactoryModule = {
  id: ModuleId
  label: string
  icon: string
  key: string
  group: 'start' | 'work' | 'setup'
  Page: ComponentType<ModulePageProps>
  Aside?: ComponentType<{ project: Project; current: string | null }>
  useCount?: (project: string) => number
  countLabel?: string
  create?: { label: string; shortcut: string; run: (project: string) => void }
}

export const MODULES: readonly FactoryModule[] = [
  { id: 'home', label: 'Home', icon: 'home', key: 'g h', group: 'start', Page: Home },
  {
    id: 'requirements', label: 'Requirements', icon: 'facRequirements', key: 'g r', group: 'work', Page: Requirements, Aside: RequirementsAside,
    create: { label: 'New requirement', shortcut: 'n r', run: project => openNewRequirement({ project }) },
  },
  {
    id: 'blueprints', label: 'Blueprints', icon: 'facBlueprints', key: 'g b', group: 'work', Page: Blueprints, Aside: BlueprintsAside,
    create: { label: 'New blueprint', shortcut: 'n b', run: project => openNewBlueprint({ project }) },
  },
  {
    id: 'work-orders', label: 'Work orders', icon: 'facWorkOrders', key: 'g w', group: 'work', Page: WorkOrders, useCount: useNeedsYou, countLabel: 'need you',
    create: { label: 'New work order', shortcut: 'n w', run: project => openNewWorkOrder({ project }) },
  },
  {
    id: 'feedback', label: 'Feedback', icon: 'facFeedback', key: 'g f', group: 'work', Page: FeedbackPage, Aside: FeedbackAside, useCount: useNewCount, countLabel: 'new',
    create: { label: 'Add feedback', shortcut: 'n f', run: project => openAddFeedback(project) },
  },
]
