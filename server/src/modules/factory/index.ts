import { isDeepStrictEqual } from 'node:util'
import { type AccountId, type MachineId, type Module, type RunId, type Tx } from '../../platform/index.ts'
import { documents } from '../documents/index.ts'
import { files } from '../files/index.ts'
import { identity } from '../identity/index.ts'
import { machines, mayUseComputer } from '../machines/index.ts'
import { runs } from '../runs/index.ts'
import { workspace, type Policy } from '../workspace/index.ts'
import { createActions, type FactoryHandle } from './actions/index.ts'
import type { Actor } from './actor.ts'
import { createAgentLane } from './agent.ts'
import { createAgentTests } from './agentTests.ts'
import { authorshipOf } from './agentSteps.ts'
import { attemptFields, createAttemptReader, createAttempts, createStarts } from './attempts.ts'
import { createBlueprints } from './blueprints.ts'
import type { Factory, Lane } from './context.ts'
import { visibleFits } from './fits.ts'
import { createCompares } from './compares.ts'
import { createCustomerFeedback } from './customerFeedback.ts'
import { createDeliveries } from './deliveries.ts'
import { createHolds } from './holds.ts'
import { lineOfText } from './line.ts'
import { createMoves } from './moves.ts'
import { createPresses } from './press.ts'
import { createLine, endPresses, type Connections } from './presses.ts'
import { createRequirements } from './requirements.ts'
import { createGithubReviews } from './githubReviews.ts'
import { createReviews } from './reviews.ts'
import { createRevisions } from './revisions.ts'
import { createStore, issueLink } from './store.ts'
import { createVersions, savedVersions } from './versions.ts'
import { COLLECTION, createSuggestionLane } from './suggestions.ts'
import { createBuildGate, createSwitch, createSwitchState, factoryOn } from './switch.ts'
import { createWorkGrants } from './workGrants.ts'
import { createResults } from './results.ts'
import { createTests } from './tests.ts'
import { createTries } from './tries.ts'
import { createIssueReads } from './issues.ts'
import { createOrders, createWorkOrders, stageOfText } from './workOrders.ts'

export type { Actor, FactoryHandle }
export { BUILD_ENDED_TOPIC } from './buildEnded.ts'

const FROZEN = ['id', 'key', 'project', 'createdAt'] as const
const FACTS = ['factoryRevisions', 'workReviews', 'specProposals', 'guidanceNotes', 'workDeliveries', 'factorySuggestions'] as const
const KEYED = ['testCases', 'feedback', 'feedbackThemes'] as const

const MARKS: NonNullable<Policy['marks']> = { outside: ({ outside }) => outside === true }

export const factory: Module<FactoryHandle> = {
  name: 'factory',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const records = use(workspace)
    const computers = use(machines)
    const work = use(runs)
    const signedIn = use(identity)
    const store = createStore(platform, records, signedIn.opensOwn)
    const revisions = createRevisions(platform, store)
    records.policy('requirements', { owner: 'factory', reads: 'place', serverCreated: true, openWhile: factoryOn, written: savedVersions({ platform, revisions }, 'requirement'), derived: authorshipOf, marks: MARKS, words: ({ title, body, criteria }) => ({ title, body, criteria }), serverOwnedFields: [...FROZEN, 'agentWords', 'revision', 'revisionMark', 'createdBy', 'textBy'] })
    records.policy('blueprints', { owner: 'factory', reads: 'place', serverCreated: true, openWhile: factoryOn, written: savedVersions({ platform, revisions }, 'blueprint'), derived: authorshipOf, marks: MARKS, words: ({ title, body }) => ({ title, body }), serverOwnedFields: [...FROZEN, 'agentWords', 'revision', 'revisionMark', 'approved', 'read', 'createdBy', 'textBy'] })
    async function removeOrderWork(tx: Tx, accountId: AccountId, ids: readonly string[], removed: 'project' | 'order' = 'order') {
      if (!ids.length) return
      await work.removeOrderWork(tx, accountId, ids, removed)
      await tx.query('delete from factory_github_reviews where account_id = $1 and order_id = any($2)', [accountId, ids])
    }
    records.onProjectRemoval(async (tx, accountId, projects) => {
      const orders = await records.list(accountId, 'workOrders', { tx, fields: ['project'] })
      await removeOrderWork(tx, accountId, orders.filter(order => order.data && projects.includes(order.data.project)).map(order => order.id), 'project')
    })
    records.policy('workOrders', {
      owner: 'factory', reads: 'place',
      serverCreated: true,
      openWhile: factoryOn,
      whenRead: visibleFits(records),
      removed: removeOrderWork,
      history: data => data['githubIssue'] ? { ...data, githubIssue: issueLink(data['githubIssue']) } : data,
      derived: data => ({ ...stageOfText(data), ...lineOfText(data) }),
      marks: MARKS,
      words: ({ title, body, outOfScope, criteria }) => ({ title, body, outOfScope, criteria }),
      serverOwnedFields: [...FROZEN, 'agentWords', 'createdBy', 'ready', 'readyBy', 'canceledAt', 'canceledBy', 'pins', 'stage', 'attempts', 'latestAttempt', 'acceptedAttempt', 'latestDelivery', 'parent', 'blockedBy', 'from', 'githubIssue', 'tests', 'line', 'lineEnded', 'fits', 'continuesResolution'],
    })
    for (const collection of KEYED) records.policy(collection, { owner: 'factory', reads: 'place', serverCreated: true, openWhile: factoryOn, serverOwnedFields: [...FROZEN] })
    records.policy('factoryPhases', { owner: 'factory', reads: 'place', openWhile: factoryOn })
    records.policy('factoryComments', {
      owner: 'factory', reads: 'place', openWhile: factoryOn,
      async refuses(tx, reader, _id, before, next) {
        if ((before && isDeepStrictEqual(before['on'], next['on'])) || await records.isAlone(tx, reader)) return null
        const on = next['on'] as { kind?: unknown; id?: unknown } | undefined
        if (typeof on?.id === 'string' && typeof on.kind === 'string' && Object.hasOwn(COLLECTION, on.kind)) {
          const collection = COLLECTION[on.kind as keyof typeof COLLECTION]
          const target = await records.get(reader.workspace, collection, on.id, { tx })
          if (!target?.deleted && target?.data?.project === next['project']) return null
        }
        return { reason: 'not_found', text: 'Nothing is here.' }
      },
    })
    records.policy('testRuns', { owner: 'factory', reads: 'place', serverCreated: true, openWhile: factoryOn, serverOwnedFields: [...FROZEN, 'attempt', 'workOrder', 'agentRun'] })
    for (const collection of FACTS) records.policy(collection, { owner: 'factory', reads: 'place', serverOwned: true })
    records.policy('workAttempts', { owner: 'factory', reads: 'place', serverOwned: true, whenRead: attemptFields({ runs: work }) })
    records.policy('checkTries', {
      owner: 'factory', reads: 'place', serverOwned: true,
      async whenRead(tx, reader, rows) {
        const known = new Map<string, { owner: string; usable: boolean }>()
        const found = new Map()
        for (const row of rows) {
          const data = row.data
          if (!data) continue
          if (typeof data['machine'] !== 'string') {
            if (reader.workspace === reader.person) found.set(row, data)
            continue
          }
          const machine = data['machine']
          if (!known.has(machine)) {
            const entry = await computers.get(reader.workspace, machine as MachineId, tx)
            const usable = !!entry && mayUseComputer(entry, reader.person)
            known.set(machine, { owner: entry?.owner ?? '', usable })
          }
          const entry = known.get(machine)
          if (entry?.owner === reader.person || (entry?.usable && typeof data['run'] === 'string'
            && await work.startedBy(reader.workspace, data['run'] as RunId, reader.person, tx))) found.set(row, data)
        }
        return found
      },
    })
    const results = createResults({ platform, records, store })
    records.policy('testResults', { owner: 'factory', reads: 'place', openWhile: factoryOn, takes: results.take })
    const requireReader: Factory['requireReader'] = async c => {
      const reader = await signedIn.requireReader(c)
      if (reader.workspace !== reader.person) await platform.db.tx(tx => store.letIn(tx, reader))
      return reader
    }
    const parts: Omit<Factory, 'starts' | 'holds'> = {
      platform,
      requireReader,
      records,
      files: use(files),
      documents: use(documents),
      machines: computers,
      runs: work,
      store,
      revisions,
      results,
      orders: createOrders({ platform, records, store, revisions }),
      attempts: createAttemptReader(platform.db, records),
      buildGate: createBuildGate(platform),
    }
    const built: Factory = { ...parts, starts: createStarts(parts), holds: createHolds(parts) }
    const connections: Connections = { act: null, chats: null }
    const actions = createActions(built, connections)
    const context = { ...built, membershipIn: signedIn.membershipIn, actions, connections }
    context.machines.workSwitch(createSwitch(records))
    context.machines.buildGate(context.buildGate)
    context.runs.workGrants(createWorkGrants(context.machines))
    context.runs.buildGate(context.buildGate)
    const lanes = [createRequirements, createBlueprints, createIssueReads, createWorkOrders, createTests, createCustomerFeedback, createAttempts, createMoves, createGithubReviews, createReviews, createDeliveries, createCompares, createTries, createPresses, createLine, createAgentTests, createSuggestionLane, createVersions, createAgentLane].map((create): Lane => create(context))
    lanes.push(createSwitchState({ ...context, requireReader: signedIn.requireReader }), context.holds.lane)
    context.runs.onWorkChange(async (accountId, run) => {
      for (const lane of lanes) await lane.changed?.(accountId, run)
    })
    return {
      ...actions,
      erase: { close: accountId => endPresses(platform, accountId), personal: { factory_line_left: { person: 'left_by' } } },
      routes(app) {
        for (const lane of lanes) lane.routes?.(app)
      },
    }
  },
}
