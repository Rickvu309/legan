import type { Need } from '../../../../shared/index.ts'
import type { AccountId, Module } from '../../platform/index.ts'
import { documents } from '../documents/index.ts'
import { files } from '../files/index.ts'
import { identity } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { runs } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { createAgentLane } from './agent.ts'
import { createAgentTests } from './agentTests.ts'
import { createAttemptReader, createAttempts, createStarts } from './attempts.ts'
import { createBlueprints } from './blueprints.ts'
import type { Factory, Lane } from './context.ts'
import { createCompares } from './compares.ts'
import { createCustomerFeedback } from './customerFeedback.ts'
import { createDeliveries } from './deliveries.ts'
import { createHolds } from './holds.ts'
import { lineOfText } from './line.ts'
import { createMoves } from './moves.ts'
import { createNeeds, type Known } from './needs.ts'
import { createPresses } from './press.ts'
import { createOrderPresses, endPresses } from './presses.ts'
import { createRequirements } from './requirements.ts'
import { createReviews } from './reviews.ts'
import { createRevisions } from './revisions.ts'
import { createStore } from './store.ts'
import { createVersions, savedVersions } from './versions.ts'
import { createSuggestionLane } from './suggestions.ts'
import { createBuildGate, createSwitch, createSwitchState, factoryOn } from './switch.ts'
import { createWorkGrants } from './workGrants.ts'
import { createResults } from './results.ts'
import { createTests } from './tests.ts'
import { createTries } from './tries.ts'
import { createOrders, createWorkOrders, stageOfText } from './workOrders.ts'

export type FactoryHandle = { needs(accountId: AccountId, known: Known): Promise<Need[]> }

const FROZEN = ['id', 'key', 'project', 'createdAt'] as const
const FACTS = ['factoryRevisions', 'workAttempts', 'workReviews', 'specProposals', 'guidanceNotes', 'workDeliveries', 'factorySuggestions'] as const
const KEYED = ['testCases', 'feedback', 'feedbackThemes'] as const
const EDITED = ['factoryPhases', 'factoryComments'] as const

export const factory: Module<FactoryHandle> = {
  name: 'factory',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const records = use(workspace)
    const store = createStore(platform, records)
    const revisions = createRevisions(platform, store)
    records.policy('requirements', { owner: 'factory', reads: 'place', serverCreated: true, openWhile: factoryOn, written: savedVersions({ platform, revisions }, 'requirement'), serverOwnedFields: [...FROZEN, 'revision', 'revisionMark'] })
    records.policy('blueprints', { owner: 'factory', reads: 'place', serverCreated: true, openWhile: factoryOn, written: savedVersions({ platform, revisions }, 'blueprint'), serverOwnedFields: [...FROZEN, 'revision', 'revisionMark', 'approved', 'read'] })
    records.policy('workOrders', {
      owner: 'factory', reads: 'place',
      serverCreated: true,
      openWhile: factoryOn,
      derived: data => ({ ...stageOfText(data), ...lineOfText(data) }),
      serverOwnedFields: [...FROZEN, 'ready', 'canceledAt', 'pins', 'stage', 'attempts', 'latestAttempt', 'acceptedAttempt', 'latestDelivery', 'parent', 'blockedBy', 'from', 'tests', 'line', 'fits'],
    })
    for (const collection of KEYED) records.policy(collection, { owner: 'factory', reads: 'place', serverCreated: true, openWhile: factoryOn, serverOwnedFields: [...FROZEN] })
    for (const collection of EDITED) records.policy(collection, { owner: 'factory', reads: 'place', openWhile: factoryOn })
    records.policy('testRuns', { owner: 'factory', reads: 'place', serverCreated: true, openWhile: factoryOn, serverOwnedFields: [...FROZEN, 'attempt', 'workOrder', 'agentRun'] })
    for (const collection of FACTS) records.policy(collection, { owner: 'factory', reads: 'place', serverOwned: true })
    records.policy('checkTries', { owner: 'factory', reads: 'owner', serverOwned: true })
    const results = createResults({ platform, records, store })
    records.policy('testResults', { owner: 'factory', reads: 'place', openWhile: factoryOn, takes: results.take })
    const { requireAccount, requireReader, membershipIn } = use(identity)
    const parts: Omit<Factory, 'starts' | 'holds'> = {
      platform,
      requireAccount,
      requireReader,
      records,
      files: use(files),
      documents: use(documents),
      machines: use(machines),
      runs: use(runs),
      store,
      revisions,
      results,
      orders: createOrders({ platform, records, store, revisions }),
      attempts: createAttemptReader(platform.db, records),
      buildGate: createBuildGate(platform),
    }
    const context = { ...parts, membershipIn, starts: createStarts(parts), holds: createHolds(parts) }
    context.machines.workSwitch(createSwitch(records))
    context.machines.buildGate(context.buildGate)
    context.runs.workGrants(createWorkGrants(context.machines))
    context.runs.buildGate(context.buildGate)
    const lanes = [createSwitchState, createRequirements, createBlueprints, createWorkOrders, createTests, createCustomerFeedback, createAttempts, createMoves, createReviews, createDeliveries, createCompares, createTries, createPresses, createOrderPresses, createAgentTests, createSuggestionLane, createVersions, createAgentLane].map((create): Lane => create(context))
    lanes.push(context.holds.lane)
    context.runs.onWorkChange(async (accountId, run) => {
      for (const lane of lanes) await lane.changed?.(accountId, run)
    })
    return {
      needs: createNeeds(platform, records),
      erase: { close: accountId => endPresses(platform, accountId) },
      routes(app) {
        for (const lane of lanes) lane.routes(app)
      },
    }
  },
}
