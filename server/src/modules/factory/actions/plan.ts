import type { z } from 'zod'
import type { AgentStep, Blueprint, Requirement, WorkOrder } from '../../../../../shared/index.ts'
import type { Actor } from '../actor.ts'
import { stepOf } from '../agentSteps.ts'
import { approvalInput, approveBlueprintIn, blueprintInput, createBlueprintIn } from '../blueprints.ts'
import type { Factory } from '../context.ts'
import { archivedKind, archiveIn, archiveInput, blueprintEdit, changeBlueprintIn, changeRequirementIn, changeWorkOrderIn, requirementEdit, workOrderEdit, type ArchivedKind } from '../edits.ts'
import { createRequirementIn, requirementInput } from '../requirements.ts'
import { idFrom } from '../store.ts'
import { stopAtOnce } from '../unwanted.ts'
import { createWorkOrderIn, linkOrder, linksInput, moveInput, moveOrder, orderMove, pinOrder, pinsInput, workOrderInput, type OrderMove } from '../workOrders.ts'

export type PlanActions = {
  createRequirement(actor: Actor, input: z.input<typeof requirementInput>): Promise<Requirement>
  createBlueprint(actor: Actor, input: z.input<typeof blueprintInput>): Promise<Blueprint>
  approveBlueprint(actor: Actor, id: string, input: z.input<typeof approvalInput>): Promise<Blueprint>
  createWorkOrder(actor: Actor, input: z.input<typeof workOrderInput>): Promise<WorkOrder>
  linkWorkOrder(actor: Actor, id: string, input: z.input<typeof linksInput>): Promise<WorkOrder>
  pinWorkOrder(actor: Actor, id: string, input: z.input<typeof pinsInput>): Promise<WorkOrder>
  moveWorkOrder(actor: Actor, id: string, move: OrderMove, input: z.input<typeof moveInput>): Promise<WorkOrder>
  changeRequirement(actor: Actor, id: string, input: z.input<typeof requirementEdit>): Promise<Requirement>
  changeBlueprint(actor: Actor, id: string, input: z.input<typeof blueprintEdit>): Promise<Blueprint>
  changeWorkOrder(actor: Actor, id: string, input: z.input<typeof workOrderEdit>): Promise<WorkOrder>
  archive(actor: Actor, kind: ArchivedKind, id: string, input: z.input<typeof archiveInput>): Promise<Requirement | Blueprint | WorkOrder>
  restore(actor: Actor, kind: ArchivedKind, id: string, input: z.input<typeof archiveInput>): Promise<Requirement | Blueprint | WorkOrder>
}

const createdBy = (step: AgentStep | undefined) => (step ? { createdBy: step } : {})
const writtenBy = (step: AgentStep | undefined) => (step ? { createdBy: step, textBy: step } : {})

export function createPlanActions(factory: Factory): PlanActions {
  const { records, store } = factory
  const setArchived = (act: 'archive' | 'restore'): PlanActions['archive'] => async (actor, asked, given, input) => {
    const kind = archivedKind.parse(asked)
    const id = idFrom(given)
    const { requestId, version } = archiveInput.parse(input)
    return store.once(actor, `${act}:${id}:${records.replayKey(actor, requestId)}`, tx => archiveIn(factory, tx, actor, kind, id, version, act === 'archive'))
  }
  return {
    async createRequirement(actor, input) {
      const { requestId, ...fields } = requirementInput.parse(input)
      return store.once(actor, `requirement:${records.replayKey(actor, requestId)}`, tx => createRequirementIn(factory, tx, actor.workspace, fields, writtenBy(stepOf(records, actor))))
    },
    async createBlueprint(actor, input) {
      const { requestId, ...fields } = blueprintInput.parse(input)
      return store.once(actor, `blueprint:${records.replayKey(actor, requestId)}`, tx => createBlueprintIn(factory, tx, actor.workspace, fields, writtenBy(stepOf(records, actor))))
    },
    async approveBlueprint(actor, given, input) {
      const id = idFrom(given)
      const { requestId, marks } = approvalInput.parse(input)
      return store.once(actor, `approve:${id}:${records.replayKey(actor, requestId)}`, tx => approveBlueprintIn(factory, tx, actor, id, marks))
    },
    async createWorkOrder(actor, input) {
      const { requestId, ...fields } = workOrderInput.parse(input)
      return store.once(actor, `work-order:${records.replayKey(actor, requestId)}`, tx => createWorkOrderIn(factory, tx, actor.workspace, fields, createdBy(stepOf(records, actor))))
    },
    async linkWorkOrder(actor, given, input) {
      const id = idFrom(given)
      const { requestId, ...links } = linksInput.parse(input)
      return store.once(actor, `links:${id}:${records.replayKey(actor, requestId)}`, tx => linkOrder(factory, tx, actor.workspace, id, links))
    },
    async pinWorkOrder(actor, given, input) {
      const id = idFrom(given)
      const { requestId, ...pins } = pinsInput.parse(input)
      return store.once(actor, `pins:${id}:${records.replayKey(actor, requestId)}`, tx => pinOrder(factory, tx, actor.workspace, id, pins))
    },
    async moveWorkOrder(actor, given, asked, input) {
      const id = idFrom(given)
      const move = orderMove.parse(asked)
      const { requestId } = moveInput.parse(input)
      const order = await store.once(actor, `${move}:${id}:${records.replayKey(actor, requestId)}`, tx => moveOrder(factory, tx, actor, id, move))
      if (move === 'cancel') await stopAtOnce(factory, actor, order.id)
      return order
    },
    async changeRequirement(actor, given, input) {
      const id = idFrom(given)
      const { requestId, ...edit } = requirementEdit.parse(input)
      return store.once(actor, `change:${id}:${records.replayKey(actor, requestId)}`, tx => changeRequirementIn(factory, tx, actor, id, edit))
    },
    async changeBlueprint(actor, given, input) {
      const id = idFrom(given)
      const { requestId, ...edit } = blueprintEdit.parse(input)
      return store.once(actor, `change:${id}:${records.replayKey(actor, requestId)}`, tx => changeBlueprintIn(factory, tx, actor, id, edit))
    },
    async changeWorkOrder(actor, given, input) {
      const id = idFrom(given)
      const { requestId, ...edit } = workOrderEdit.parse(input)
      return store.once(actor, `change:${id}:${records.replayKey(actor, requestId)}`, tx => changeWorkOrderIn(factory, tx, actor, id, edit))
    },
    archive: setArchived('archive'),
    restore: setArchived('restore'),
  }
}
