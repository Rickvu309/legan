import type { z } from 'zod'
import type { Blueprint, Requirement, WorkOrder } from '../../../../../shared/index.ts'
import { HttpError } from '../../../platform/index.ts'
import { recordScope } from '../access.ts'
import { issueResult } from '../issues.ts'
import type { Actor } from '../actor.ts'
import { approvalInput, approveBlueprintIn, blueprintInput, createBlueprintIn } from '../blueprints.ts'
import type { Factory } from '../context.ts'
import { createRequirementIn, requirementInput } from '../requirements.ts'
import { idFrom } from '../store.ts'
import { createWorkOrderIn, linkOrder, linksInput, moveInput, moveOrder, orderMove, pinOrder, pinsInput, stopWork, workOrderInput, type OrderMove } from '../workOrders.ts'

export type PlanActions = {
  createRequirement(actor: Actor, input: z.input<typeof requirementInput>): Promise<Requirement>
  createBlueprint(actor: Actor, input: z.input<typeof blueprintInput>): Promise<Blueprint>
  approveBlueprint(actor: Actor, id: string, input: z.input<typeof approvalInput>): Promise<Blueprint>
  createWorkOrder(actor: Actor, input: z.input<typeof workOrderInput>): Promise<WorkOrder>
  linkWorkOrder(actor: Actor, id: string, input: z.input<typeof linksInput>): Promise<WorkOrder>
  pinWorkOrder(actor: Actor, id: string, input: z.input<typeof pinsInput>): Promise<WorkOrder>
  moveWorkOrder(actor: Actor, id: string, move: OrderMove, input: z.input<typeof moveInput>): Promise<WorkOrder>
}

export function createPlanActions(factory: Factory): PlanActions {
  const { records, store } = factory
  return {
    async createRequirement(actor, input) {
      const { requestId, ...fields } = requirementInput.parse(input)
      return store.onceFor(actor, { projects: [fields.project], records: [['requirements', fields.parent]] }, `requirement:${records.replayKey(actor, requestId)}`, tx => createRequirementIn(factory, tx, actor.workspace, fields))
    },
    async createBlueprint(actor, input) {
      const { requestId, ...fields } = blueprintInput.parse(input)
      return store.onceFor(actor, { projects: [fields.project], records: [['blueprints', fields.parent], ...(fields.requirements ?? []).map(id => ['requirements', id] as const)] }, `blueprint:${records.replayKey(actor, requestId)}`, tx => createBlueprintIn(factory, tx, actor.workspace, fields))
    },
    async approveBlueprint(actor, given, input) {
      const id = idFrom(given)
      const { requestId, marks } = approvalInput.parse(input)
      return store.onceFor(actor, recordScope('blueprints', id), `approve:${id}:${records.replayKey(actor, requestId)}`, tx => approveBlueprintIn(factory, tx, actor.workspace, actor.person, id, marks))
    },
    async createWorkOrder(actor, input) {
      const { requestId, issueRun, ...fields } = workOrderInput.parse(input)
      const accountId = actor.workspace
      const receipt = await store.onceFor(actor, { projects: [fields.project], records: [['blueprints', fields.blueprint || null], ['workOrders', fields.parent], ['workAttempts', fields.from?.attempt], ...(fields.blockedBy ?? []).map(id => ['workOrders', id] as const)] }, `work-order:${records.replayKey(actor, requestId)}`, async tx => {
        if (!issueRun) return createWorkOrderIn(factory, tx, accountId, actor.person, fields)
        const snapshot = await issueResult(factory, accountId, actor.person, issueRun, tx)
        if (!snapshot || !('issue' in snapshot)) throw new HttpError(422, 'issue_required', 'Choose an issue first.')
        const made = await createWorkOrderIn(factory, tx, accountId, actor.person, { ...fields, githubIssue: snapshot.issue })
        return { id: made.id, issueRun }
      })
      if (('issueRun' in receipt ? receipt.issueRun : undefined) !== issueRun) throw new HttpError(409, 'issue_changed', 'This request was already used for a different issue.')
      return 'issueRun' in receipt
        ? store.forAction(actor, recordScope('workOrders', receipt.id), async tx => ({ ...(await store.require(accountId, 'workOrders', receipt.id, tx)).data, id: receipt.id }))
        : receipt
    },
    async linkWorkOrder(actor, given, input) {
      const id = idFrom(given)
      const { requestId, ...links } = linksInput.parse(input)
      return store.onceFor(actor, { records: [['workOrders', id], ['workOrders', links.parent], ...(links.blockedBy ?? []).map(blocker => ['workOrders', blocker] as const)] }, `links:${id}:${records.replayKey(actor, requestId)}`, tx => linkOrder(factory, tx, actor.workspace, id, links))
    },
    async pinWorkOrder(actor, given, input) {
      const id = idFrom(given)
      const { requestId, ...pins } = pinsInput.parse(input)
      return store.onceFor(actor, { records: [['workOrders', id], ['blueprints', pins.blueprint]] }, `pins:${id}:${records.replayKey(actor, requestId)}`, tx => pinOrder(factory, tx, actor.workspace, id, pins))
    },
    async moveWorkOrder(actor, given, asked, input) {
      const id = idFrom(given)
      const move = orderMove.parse(asked)
      const { requestId } = moveInput.parse(input)
      const order = await store.onceFor(actor, recordScope('workOrders', id), `${move}:${id}:${records.replayKey(actor, requestId)}`, tx => moveOrder(factory, tx, actor.workspace, id, move))
      if (move === 'cancel') await stopWork(factory, actor, order)
      return order
    },
  }
}
