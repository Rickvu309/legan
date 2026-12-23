import type { ComponentType } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { openNewBlueprint } from '../blueprints/NewBlueprint.tsx'
import { BlueprintsAside } from '../blueprints/BlueprintsAside.tsx'
import { Blueprints } from '../blueprints/Blueprints.tsx'
import { Documents } from '../documents/Documents.tsx'
import { DocumentsAside } from '../documents/DocumentsAside.tsx'
import { documentsPath } from '../documents/model.ts'
import { openAddFeedback } from '../feedback/AddFeedback.tsx'
import { FeedbackAside } from '../feedback/FeedbackAside.tsx'
import { FeedbackPage } from '../feedback/FeedbackPage.tsx'
import { useNewCount } from '../feedback/useFeedback.ts'
import { Home } from '../home/Home.tsx'
import type { RecordKind } from '../kit/kinds.ts'
import { openNewRequirement } from '../requirements/NewRequirement.tsx'
import { Requirements } from '../requirements/Requirements.tsx'
import { RequirementsAside } from '../requirements/RequirementsAside.tsx'
import { Settings } from '../settings/Settings.tsx'
import { openNewTheme } from '../feedback/MakeWork.tsx'
import { openNewTestRun } from '../tests/NewTestRun.tsx'
import { openNewTestCase } from '../tests/NewTestCase.tsx'
import { Tests } from '../tests/Tests.tsx'
import { TestsAside } from '../tests/TestsAside.tsx'
import { useReadyAgain } from '../tests/store.ts'
import { openNewWorkOrder } from '../work-orders/NewWorkOrder.tsx'
import { useNeedsYou } from '../work-orders/useNeedsYou.ts'
import { WorkOrders } from '../work-orders/WorkOrders.tsx'
import { navigate } from '../../../lib/router.ts'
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
  sections?: Record<string, { label: string; run: (project: string) => void }>
  listsInPage?: boolean
}

export const MODULES: readonly FactoryModule[] = [
  { id: 'home', label: 'Home', icon: 'home', key: 'g h', group: 'start', Page: Home },
  {
    id: 'documents', label: 'Documents', icon: 'documents', key: 'g d', group: 'start', Page: Documents, Aside: DocumentsAside, listsInPage: true,
    create: { label: 'New document', shortcut: 'n d', run: project => navigate(documentsPath(project, 'new')) },
  },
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
    id: 'tests', label: 'Tests', icon: 'facTests', key: 'g t', group: 'work', Page: Tests, Aside: TestsAside, useCount: useReadyAgain, countLabel: 'ready to test again',
    create: { label: 'New test case', shortcut: 'n t', run: project => openNewTestCase({ project }) },
    sections: { runs: { label: 'New test run', run: project => openNewTestRun({ project }) } },
  },
  {
    id: 'feedback', label: 'Feedback', icon: 'facFeedback', key: 'g f', group: 'work', Page: FeedbackPage, Aside: FeedbackAside, useCount: useNewCount, countLabel: 'new',
    create: { label: 'New feedback', shortcut: 'n f', run: project => openAddFeedback(project) },
    sections: { themes: { label: 'New theme', run: project => openNewTheme({ project }) } },
  },
  { id: 'settings', label: 'Settings', icon: 'railSettings', key: 'g s', group: 'setup', Page: Settings },
]
