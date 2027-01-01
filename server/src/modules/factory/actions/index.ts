import type { Need } from '../../../../../shared/index.ts'
import type { AccountId, Tx } from '../../../platform/index.ts'
import type { Factory } from '../context.ts'
import { createNeeds, type Known } from '../needs.ts'
import { mayArchiveOrder } from '../orderLocks.ts'
import type { Connections } from '../presses.ts'
import { createBuildActions, type BuildActions } from './builds.ts'
import { guarded } from './guarded.ts'
import { createPlanActions, type PlanActions } from './plan.ts'
import { createReadActions, type ReadActions } from './read.ts'
import { createReviewActions, type ReviewActions } from './reviews.ts'
import { createSuggestActions, type SuggestActions } from './suggest.ts'

export type FactoryHandle = {
  lock(tx: Tx, accountId: AccountId): Promise<void>
  buildsIn(tx: Tx, accountId: AccountId, project: string): Promise<string[]>
  needs(accountId: AccountId, known: Known): Promise<Need[]>
  read: ReadActions
  plan: PlanActions
  builds: BuildActions
  reviews: ReviewActions
  suggest: SuggestActions
}

export const createActions = (factory: Factory, connections: Connections): FactoryHandle => ({
  lock: factory.store.lock,
  buildsIn: async (tx, accountId, project) =>
    (await factory.records.list(accountId, 'workOrders', { fields: ['project', 'stage', 'line', 'archivedAt'], tx })).flatMap(({ id, data }) => (data?.project === project && (!mayArchiveOrder(data.stage) || (!!data.line && !data.archivedAt)) ? [id] : [])),
  needs: createNeeds(factory.platform, factory.records),
  read: guarded(factory.store, createReadActions(factory)),
  plan: createPlanActions(factory),
  builds: createBuildActions(factory, connections),
  reviews: createReviewActions(factory),
  suggest: createSuggestActions(factory),
})
