import type { ComponentType } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Agents } from '../agents/Agents.tsx'
import { AgentsAside } from '../agents/AgentsAside.tsx'
import { newChat } from '../agents/newChat.ts'
import { openNewBlueprint } from '../blueprints/NewBlueprint.tsx'
import { BlueprintsAside } from '../blueprints/BlueprintsAside.tsx'
import { Blueprints } from '../blueprints/Blueprints.tsx'
import { Documents } from '../documents/Documents.tsx'
import { DocumentsAside } from '../documents/DocumentsAside.tsx'
import { documentsPath } from '../documents/model.ts'
import { openAddFeedback } from '../feedback/AddFeedback.tsx'
import { FeedbackAside } from '../feedback/FeedbackAside.tsx'
import { FeedbackPage } from '../feedback/FeedbackPage.tsx'
import { Home } from '../home/Home.tsx'
import type { RecordKind } from '../kit/kinds.ts'
import type { DocKind } from '../kit/spec.ts'
import { openNewRequirement } from '../requirements/NewRequirement.tsx'
import { Requirements } from '../requirements/Requirements.tsx'
import { RequirementsAside } from '../requirements/RequirementsAside.tsx'
import { Settings } from '../settings/Settings.tsx'
import { SettingsAside } from '../settings/SettingsAside.tsx'
import { openNewTheme } from '../feedback/MakeWork.tsx'
import { openNewTestRun } from '../tests/NewTestRun.tsx'
import { openNewTestCase } from '../tests/NewTestCase.tsx'
import { Tests } from '../tests/Tests.tsx'
import { TestsAside } from '../tests/TestsAside.tsx'
import { openNewWorkOrder } from '../work-orders/NewWorkOrder.tsx'
import { WorkOrders } from '../work-orders/WorkOrders.tsx'
import { navigate } from '../../../lib/router.ts'
import type { ModuleId } from './paths.ts'
import './icons.ts'

export type ModulePageProps = { project: Project; section: string | null; item: string | null; kind: RecordKind | null; record: string | null }

export type FactoryModule = {
  id: ModuleId
  label: string
  icon: string
  key: string
  group: 'top' | 'start' | 'work' | 'setup'
  Page: ComponentType<ModulePageProps>
  Aside?: ComponentType<{ project: Project; current: string | null }>
  create?: { label: string; shortcut: string; run: (project: string) => void }
  sections?: Record<string, { label: string; run: (project: string) => void }>
  listsInPage?: boolean
  deeper?: string
  specs?: DocKind
}

export const MODULES: readonly FactoryModule[] = [
  { id: 'home', label: 'Home', icon: 'home', key: 'g h', group: 'top', Page: Home },
  {
    id: 'agents', label: 'Agents', icon: 'chat', key: 'g a', group: 'top', Page: Agents, Aside: AgentsAside,
    create: { label: 'New chat', shortcut: 'n a', run: newChat },
  },
  {
    id: 'documents', label: 'Documents', icon: 'documents', key: 'g d', group: 'start', Page: Documents, Aside: DocumentsAside, listsInPage: true,
    create: { label: 'New document', shortcut: 'n d', run: project => navigate(documentsPath(project, 'new')) },
  },
  {
    id: 'requirements', label: 'Requirements', icon: 'facRequirements', key: 'g r', group: 'work', Page: Requirements, Aside: RequirementsAside, specs: 'requirement',
    create: { label: 'New requirement', shortcut: 'n r', run: project => openNewRequirement({ project }) },
  },
  {
    id: 'blueprints', label: 'Blueprints', icon: 'facBlueprints', key: 'g b', group: 'work', Page: Blueprints, Aside: BlueprintsAside, specs: 'blueprint',
    create: { label: 'New blueprint', shortcut: 'n b', run: project => openNewBlueprint({ project }) },
  },
  {
    id: 'work-orders', label: 'Work orders', icon: 'facWorkOrders', key: 'g w', group: 'work', Page: WorkOrders,
    create: { label: 'New work order', shortcut: 'n w', run: project => openNewWorkOrder({ project }) },
  },
  {
    id: 'tests', label: 'Tests', icon: 'facTests', key: 'g t', group: 'work', Page: Tests, Aside: TestsAside,
    create: { label: 'New test case', shortcut: 'n t', run: project => openNewTestCase({ project }) },
    sections: { runs: { label: 'New test run', run: project => openNewTestRun({ project }) } },
  },
  {
    id: 'feedback', label: 'Feedback', icon: 'facFeedback', key: 'g f', group: 'work', Page: FeedbackPage, Aside: FeedbackAside,
    create: { label: 'New feedback', shortcut: 'n f', run: project => openAddFeedback(project) },
    sections: { themes: { label: 'New theme', run: project => openNewTheme({ project }) } },
  },
  { id: 'settings', label: 'Settings', icon: 'gear', key: 'g s', group: 'setup', Page: Settings, Aside: SettingsAside, deeper: 'computers' },
]
