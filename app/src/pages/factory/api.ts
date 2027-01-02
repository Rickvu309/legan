import type { Blueprint, FeedbackRead, FactoryKind, FactorySuggestion, Requirement, TestCase, TestRun, WorkOrder } from '../../../../shared/index.ts'
import { ApiError, api, remote } from '../../lib/remote/index.ts'
import { getState, insert, patch, uid } from '../../lib/store.ts'
import { moveAttempt, moveFresh } from './attempts/moveStandIn.ts'
import { attemptContent, startAttempt } from './attempts/standIn.ts'
import { deliver, look, pullRequestText, refresh } from './delivery/standIn.ts'
import { createCalls, type Access } from './calls.ts'
import { freeze, missing, nextKey, refusal, restoreSpec, savedSpecs, specVersions } from './demoStore.ts'
import type { DraftCollection } from './kit/kinds.ts'
import { markOf } from './kit/spec.ts'
import { linkProblem } from './work-orders/relations.ts'
import { agentRun, fixTestResult, recordTestResult } from './tests/standIn.ts'
import { addFeedback, addTheme, linkWork, workTextOf } from './feedback/standIn.ts'
import { goOn, leaveLine, lookAtLine, press, stopAll } from './press/standIn.ts'
import { checkAttempt, decideGuidance, decideProposal, reviewAttempt } from './review/standIn.ts'
import { tryChecks } from './target/standIn.ts'
import { decideSuggestions, undoSuggestions } from './suggest/standIn.ts'
import { nowISO } from './kit/clock.ts'

type FactoryApi = ReturnType<typeof createCalls>

export const githubDemo: { read: FeedbackRead } = { read: { problem: 'Connect a computer to read GitHub.' } }

export const standIn = { reachable: true, refusesEdits: false, losesAnswers: false, waitMs: 0 }

export const access = { answer: async (): Promise<Access> => ({ enabled: false }) }

const answers = new Map<unknown, unknown>()

async function once<T>(requestId: unknown, make: () => T): Promise<T> {
  if (standIn.waitMs) await new Promise(resolve => setTimeout(resolve, standIn.waitMs))
  const unanswered = () => new ApiError({ code: 'network', message: 'Legan can’t be reached right now. Check your connection, then try again.', status: 0 })
  if (!standIn.reachable) throw unanswered()
  if (!answers.has(requestId)) {
    answers.set(requestId, make())
    lookAtLine()
  }
  if (standIn.losesAnswers) throw unanswered()
  return answers.get(requestId) as T
}

function orderById(id: string): WorkOrder {
  const order = getState().workOrders?.find(one => one.id === id)
  if (!order) throw missing()
  return order
}

function changed(id: string, fields: Partial<WorkOrder>): WorkOrder {
  patch('workOrders', id, { ...fields, updatedAt: nowISO() })
  return orderById(id)
}

function approvedPins(id: unknown): NonNullable<WorkOrder['pins']> {
  const approved = getState().blueprints?.find(one => one.id === id)?.approved
  if (!approved) throw refusal(422, 'blueprint_not_found', 'The blueprint is not in this project. Choose another one.')
  return { blueprint: { id: String(id), revision: approved.revision }, requirements: approved.requirements, at: nowISO() }
}

function made(collection: 'workOrders' | 'testCases' | 'testRuns', prefix: string, key: string, fields: Record<string, unknown>): unknown {
  const at = nowISO()
  const record = { body: [], ...fields, id: uid(prefix), key: nextKey(key, getState()[collection]), createdAt: at, updatedAt: at }
  insert(collection, record as never)
  return record
}

const CHANGES = {
  ready: { ready: true, stage: 'ready' },
  draft: { ready: false, stage: 'draft' },
  cancel: { stage: 'canceled' },
  reopen: { canceledAt: null },
} satisfies Record<string, Partial<WorkOrder>>

function createSuggested(kind: FactoryKind, { project, record }: FactorySuggestion): { id: string; key: string } {
  const at = nowISO()
  const { title = '', body = [], criteria = [], requirements = [], blueprint, outOfScope = '' } = record ?? {}
  const base = { project, title, body, createdAt: at, updatedAt: at }
  if (kind === 'testCase') {
    const { checks = [], proof, preconditions = '', steps = [] } = record ?? {}
    const [first, second] = checks.map(one => ({ requirement: one.requirement, criterion: one.criterion }))
    const made = { ...base, id: uid('tcs'), key: nextKey('TC', getState().testCases), preconditions, steps, requirement: first?.requirement ?? null, criterion: first?.criterion ?? null, ...(second && { also: second }), ...(proof && { proof }), labels: [] }
    insert('testCases', made)
    return made
  }
  const spec = { ...base, section: 'features' as const, revision: null, revisionMark: null }
  if (kind === 'requirement') {
    const made = { ...spec, id: uid('rqm'), key: nextKey('REQ', getState().requirements), criteria }
    insert('requirements', made)
    return made
  }
  if (kind === 'blueprint') {
    const made = { ...spec, id: uid('bpr'), key: nextKey('BP', getState().blueprints), requirements, approved: null }
    insert('blueprints', made)
    return made
  }
  const made = {
    ...base, id: uid('wor'), key: nextKey('WO', getState().workOrders), criteria, outOfScope, ready: false, repository: null, target: null, pins: approvedPins(blueprint),
    stage: 'draft' as const, attempts: 0, latestAttempt: null, acceptedAttempt: null, latestDelivery: null,
  }
  insert('workOrders', made)
  return made
}

export const issueStandIn: Pick<FactoryApi, 'readIssue'> = {
  readIssue: async () => ({ id: '', result: { choices: [], omitted: 0 } }),
}

const standIns = {
  readIssue: (...args) => issueStandIn.readIssue(...args),
  access: async () => access.answer(),
  createBlueprint: ({ requestId, project, title, body, requirements, section, parent, order }) => once(requestId, () => {
    const at = nowISO()
    const blueprint = {
      id: uid('bpr'), key: nextKey('BP', getState().blueprints), project, title, body: body ?? [], requirements: requirements ?? [],
      section: section ?? 'features', parent: parent ?? null, order, revision: null, revisionMark: null, approved: null, createdAt: at, updatedAt: at,
    } as Blueprint
    insert('blueprints', blueprint)
    return blueprint
  }),
  approveBlueprint: (id, { requestId, marks }) => once(requestId, () => {
    const blueprint = getState().blueprints?.find(b => b.id === id)
    if (!blueprint) throw missing()
    const seen = marks as Record<string, string>
    const requirements = (getState().requirements ?? []).filter(r => blueprint.requirements.includes(r.id))
    const changed = [blueprint, ...requirements].find(r => seen[r.id] !== markOf(r))
    if (changed) throw refusal(409, 'blueprint_changed', `${changed.key} changed while you were approving. Read it again, then approve.`)
    const pins = requirements.map(r => ({ id: r.id, revision: freeze('requirement', r, []) }))
    const approved = { revision: freeze('blueprint', blueprint, pins), at: nowISO(), by: getState().session.me, requirements: pins }
    patch('blueprints', id, { approved })
    return { ...blueprint, approved }
  }),
  versions: async (id, options) => {
    if (standIn.waitMs) await new Promise(resolve => setTimeout(resolve, standIn.waitMs))
    if (!standIn.reachable) throw refusal(0, 'network', 'Couldn’t load saved versions.')
    return specVersions(id, options?.before)
  },
  version: async (id, n) => {
    if (standIn.waitMs) await new Promise(resolve => setTimeout(resolve, standIn.waitMs))
    if (!standIn.reachable) throw refusal(0, 'network', 'Couldn’t load this version.')
    const version = savedSpecs.get(id)?.find(v => v.n === n)
    if (!version) throw missing()
    return version
  },
  restoreSpec: (id, { requestId, mark, ...place }) => once(requestId, () => restoreSpec(id, mark, place)),
  revision: async (id, n) => {
    if (standIn.waitMs) await new Promise(resolve => setTimeout(resolve, standIn.waitMs))
    const kept = getState().factoryRevisions?.find(r => r.of === id && r.n === n)
    if (!standIn.reachable || !kept) throw refusal(standIn.reachable ? 404 : 0, standIn.reachable ? 'not_found' : 'network', 'Nothing is here.')
    return { body: [], ...kept }
  },
  createRequirement: ({ requestId, project, title, body, criteria, section, parent, order }) => once(requestId, () => {
    const at = nowISO()
    const requirement = {
      id: uid('rqm'), key: nextKey('REQ', getState().requirements), project, title, body: body ?? [], criteria: criteria ?? [],
      section: section ?? 'features', parent: parent ?? null, order, revision: null, revisionMark: null, createdAt: at, updatedAt: at,
    } as Requirement
    insert('requirements', requirement)
    return requirement
  }),
  createWorkOrder: ({ requestId, project, blueprint, title, body, outOfScope, criteria, repository, target, ...planning }) => once(requestId, () => {
    const at = nowISO()
    const order = {
      ...planning, id: uid('wor'), key: nextKey('WO', getState().workOrders), project, title, body: body ?? [], outOfScope: outOfScope ?? '', criteria: criteria ?? [], ready: false, repository: repository ?? null, target: target ?? null,
      pins: blueprint ? approvedPins(blueprint) : null, stage: 'draft', attempts: 0, latestAttempt: null, acceptedAttempt: null, latestDelivery: null, createdAt: at, updatedAt: at,
    } as WorkOrder
    insert('workOrders', order)
    return order
  }),
  changeWorkOrder: (id, change, { requestId }) => once(requestId, () => changed(id, {
    ...CHANGES[change],
    ...(change === 'cancel' && { canceledAt: nowISO() }),
    ...(change === 'reopen' && { stage: orderById(id).ready ? 'ready' : 'draft' }),
  })),
  moveWorkOrder: (id, { requestId, blueprint, criteria }) => once(requestId, () => changed(id, { pins: approvedPins(blueprint ?? orderById(id).pins?.blueprint.id), ...(criteria && { criteria }) })),
  linkWorkOrder: (id, { requestId, parent, blockedBy }) => once(requestId, () => {
    const problem = linkProblem(getState().workOrders ?? [], orderById(id), { ...(parent !== undefined && { parent }), ...(blockedBy && { blockedBy }) })
    if (problem) throw refusal(422, 'link_loop', problem)
    return changed(id, { ...(parent !== undefined && { parent }), ...(blockedBy && { blockedBy: [...blockedBy] }) })
  }),
  createTestCase: ({ requestId, ...input }) => once(requestId, () => made('testCases', 'tcs', 'TC', { preconditions: '', steps: [], requirement: null, criterion: null, labels: [], ...input }) as TestCase),
  createTestRun: ({ requestId, cases, ...input }) => once(requestId, () => made('testRuns', 'trn', 'TR', {
    attempt: null, completedAt: null, ...input, cases: [...new Set(cases as string[])],
  }) as TestRun),
  agentRun: (id, { requestId, act }) => once(requestId, () => agentRun(id, act)),
  recordTestResult: result => once(`test-result:${result.id}`, () => recordTestResult(result)),
  fixTestResult: (id, input) => once(input.requestId, () => fixTestResult(id, input, (words, blueprint) => made('workOrders', 'wor', 'WO', { ...words, pins: blueprint ? approvedPins(blueprint) : null }) as WorkOrder)),
  createFeedback: ({ requestId, ...input }) => once(requestId, () => addFeedback(input)),
  addManyFeedback: ({ requestId, project, theme, items }) => once(requestId, () => (items as Record<string, unknown>[]).map(item => addFeedback({ ...item, project, theme: theme ?? null }))),
  createTheme: ({ requestId, ...input }) => once(requestId, () => addTheme(input)),
  workFromFeedback: async ({ requestId, project, from, make, title }): Promise<Requirement | WorkOrder> => {
    const input = { requestId: `${requestId}:made`, project, title, ...workTextOf(from) }
    const record: Requirement | WorkOrder = await (make === 'requirement' ? standIns.createRequirement(input) : standIns.createWorkOrder(input))
    linkWork(from, make, record.id)
    return record
  },
  startAttempt: (id, { requestId, machine, account, model, answer, anyway, from, resolve }) => once(requestId, () => startAttempt(orderById(id), { machine, account, model }, answer, anyway, from, resolve)),
  moveAttempt: (id, { requestId, machine, account, model }) => once(requestId, () => moveAttempt(id, { machine, account, model })),
  moveFresh: (id, { requestId }) => once(requestId, () => moveFresh(id)),
  press: ({ requestId, ...ask }) => once(requestId, () => press(ask)),
  stopAll: (project, { requestId }) => once(requestId, () => stopAll(project)),
  leaveLine: (id, { requestId }) => once(requestId, () => leaveLine(orderById(id))),
  goOn: (hold, { requestId }) => once(requestId, () => goOn(hold)),
  attempt: id => once(uid('read'), () => attemptContent(id)),
  readGithub: (_id, { requestId }) => once(requestId, () => uid('read')),
  stopGithub: async () => {},
  githubRead: async () => githubDemo.read,
  githubGiven: async () => [...(githubDemo.read.feedback?.comments ?? []), ...(githubDemo.read.feedback?.checks ?? [])],
  reviewAttempt: (id, input) => once(input.requestId, () => reviewAttempt(id, input)),
  decideProposal: (id, decision, { requestId }) => once(requestId, () => decideProposal(id, decision)),
  decideSuggestions: ({ requestId, decision, items }) => once(requestId, () => decideSuggestions(requestId, decision, items, createSuggested)),
  undoSuggestions: ({ requestId, decision }) => once(requestId, () => undoSuggestions(decision)),
  decideGuidance: (id, decision, { requestId }) => once(requestId, () => decideGuidance(id, decision)),
  pullRequestText: id => once(uid('read'), () => pullRequestText(id)),
  deliverAttempt: (id, { requestId, options }) => once(requestId, () => deliver(id, options)),
  checkAttempt: (id, { requestId, install }) => once(requestId, () => checkAttempt(id, !!install)),
  tryChecks: ({ requestId, machine, repository }) => once(requestId, () => tryChecks(machine, repository)),
  refreshDelivery: (id, { requestId }) => once(requestId, () => refresh(id)),
  lookDelivery: id => once(uid('read'), () => look(id)),
} satisfies Partial<FactoryApi>

let calls: FactoryApi | null = null

export const serverCalls = (): FactoryApi => (calls ??= createCalls(api().request))

export const factoryApi = (): Pick<FactoryApi, keyof typeof standIns> => remote() ? serverCalls() : standIns

const ARRIVES_WITHIN_MS = 4000

export async function arrived(collection: DraftCollection, id: string): Promise<void> {
  await Promise.race([remote()?.reached(collection, id, 1), new Promise(resolve => setTimeout(resolve, remote() ? ARRIVES_WITHIN_MS : 0))])
}
