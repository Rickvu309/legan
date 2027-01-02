import type { Need } from '../../../../../shared/index.ts'
import type { AccountId, Tx } from '../../../platform/index.ts'
import type { Reader } from '../../workspace/index.ts'
import type { Factory } from '../context.ts'
import { createNeeds, type Known } from '../needs.ts'
import type { Connections } from '../presses.ts'
import { createBuildActions, type BuildActions } from './builds.ts'
import { guarded } from './guarded.ts'
import { createPlanActions, type PlanActions } from './plan.ts'
import { createReadActions, type ReadActions } from './read.ts'
import { createReviewActions, type ReviewActions } from './reviews.ts'
import { createSuggestActions, type SuggestActions } from './suggest.ts'

export type FactoryHandle = {
  needs(accountId: AccountId, known: Known, reader?: Reader): Promise<Need[]>
  lock(tx: Tx, accountId: AccountId): Promise<void>
  read: ReadActions
  plan: PlanActions
  builds: BuildActions
  reviews: ReviewActions
  suggest: SuggestActions
}

export const createActions = (factory: Factory, connections: Connections): FactoryHandle => ({
  needs: createNeeds(factory.platform, factory.records),
  lock: factory.store.lock,
  read: guarded(factory.store, createReadActions(factory)),
  plan: createPlanActions(factory),
  builds: createBuildActions(factory, connections),
  reviews: createReviewActions(factory),
  suggest: createSuggestActions(factory),
})
