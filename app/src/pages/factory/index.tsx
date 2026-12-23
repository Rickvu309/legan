import type { ComponentType } from 'react'
import { useHotkey } from '../../design-system/index.ts'
import { factoryOn } from '../../lib/available.ts'
import { useStore } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { AttemptLine, AttemptsSlot } from './attempts/Attempts.tsx'
import { useBuild } from './attempts/useBuild.tsx'
import { openNewBlueprint } from './blueprints/NewBlueprint.tsx'
import { openRevisions } from './blueprints/Revisions.tsx'
import { Factory, type RouteProps } from './frame/Factory.tsx'
import { finding } from './frame/finding.ts'
import { MODULES } from './frame/modules.ts'
import './frame/look.css'
import { Start } from './frame/Start.tsx'
import { DeliverySlot } from './delivery/DeliverySlot.tsx'
import { useDelivery } from './delivery/useDelivery.tsx'
import { openAddFeedback } from './feedback/AddFeedback.tsx'
import { CustomerVoice } from './feedback/CustomerVoice.tsx'
import { compose, dialogs, projectHere } from './kit/compose.ts'
import { stageOf } from './kit/marks.tsx'
import { useEditSaving } from './kit/useEdits.ts'
import { openNewRequirement } from './requirements/NewRequirement.tsx'
import { ReviewSlot, useReviewStep } from './review/ReviewSlot.tsx'
import { factoryAgent } from './suggest/agent.ts'
import { FoundBy } from './tests/FoundBy.tsx'
import { openNewTestCase } from './tests/NewTestCase.tsx'
import { openNewTestRun } from './tests/NewTestRun.tsx'
import { TargetSlot } from './target/TargetSlot.tsx'
import { openNewWorkOrder } from './work-orders/NewWorkOrder.tsx'
import { slots } from './work-orders/slots.ts'

type Route = { path: string; area: 'home'; layout: 'factory'; Component: ComponentType<RouteProps> }

export const routes: Route[] = [
  { path: '/factory', area: 'home', layout: 'factory', Component: Start },
  { path: '/factory/:project', area: 'home', layout: 'factory', Component: Factory },
  { path: '/factory/:project/:module', area: 'home', layout: 'factory', Component: Factory },
  { path: '/factory/:project/:module/:section', area: 'home', layout: 'factory', Component: Factory },
  { path: '/requirement/:id', area: 'home', layout: 'factory', Component: Factory },
  { path: '/blueprint/:id', area: 'home', layout: 'factory', Component: Factory },
  { path: '/work-order/:id', area: 'home', layout: 'factory', Component: Factory },
  { path: '/test-case/:id', area: 'home', layout: 'factory', Component: Factory },
  { path: '/test-run/:id', area: 'home', layout: 'factory', Component: Factory },
  { path: '/feedback/:id', area: 'home', layout: 'factory', Component: Factory },
  { path: '/theme/:id', area: 'home', layout: 'factory', Component: Factory },
  { path: '/work-order/:id/review', area: 'home', layout: 'factory', Component: Factory },
]

actions.finding = finding(MODULES, (stage, latest) => stageOf(stage, latest).words)
compose.requirement = openNewRequirement
compose.blueprint = openNewBlueprint
compose.workOrder = openNewWorkOrder
compose.testCase = openNewTestCase
compose.testRun = openNewTestRun
compose.feedback = links => {
  const project = links?.project ?? projectHere()
  if (project) openAddFeedback(project)
}
dialogs.revisions = (record, initial) => openRevisions(record, { initial })
slots.TargetSlot = TargetSlot
slots.AttemptsSlot = AttemptsSlot
slots.AttemptLine = AttemptLine
slots.useBuild = useBuild
slots.useReview = useReviewStep
slots.ReviewSlot = ReviewSlot
slots.DeliverySlot = DeliverySlot
slots.useDelivery = useDelivery
slots.FoundBy = FoundBy
slots.CustomerVoice = CustomerVoice
actions.factoryAgent = factoryAgent

export function Host() {
  const enabled = useStore(factoryOn)
  useEditSaving()
  useHotkey('n r', () => compose.requirement?.(), { enabled })
  useHotkey('n b', () => compose.blueprint?.(), { enabled: enabled && !!compose.blueprint })
  useHotkey('n w', () => compose.workOrder?.(), { enabled: enabled && !!compose.workOrder })
  useHotkey('n t', () => compose.testCase?.(), { enabled })
  useHotkey('n f', () => compose.feedback?.(), { enabled })
  return null
}
