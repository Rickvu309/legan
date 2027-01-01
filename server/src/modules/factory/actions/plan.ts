import type { z } from 'zod'
import type { AgentStep, Blueprint, Criterion, Requirement, WorkOrder } from '../../../../../shared/index.ts'
import { HttpError, newId, type Tx } from '../../../platform/index.ts'
import { isRefusal, type Actor, type Builder } from '../actor.ts'
import { stepOf } from '../agentSteps.ts'
import { approvalIn, approvalInput, approveBlueprintIn, blueprintInput, createBlueprintIn, editedWords } from '../blueprints.ts'
import { repeatIn, tellsSteps, type Text } from '../caseWords.ts'
import type { Factory } from '../context.ts'
import { archivedKind, archiveIn, archiveInput, blueprintEdit, changeBlueprintIn, changeRequirementIn, changeWorkOrderIn, COLLECTION, readAt, requirementEdit, workOrderEdit, type ArchivedKind } from '../edits.ts'
import { createRequirementIn, requirementInput } from '../requirements.ts'
import { idFrom, ORIGIN, within } from '../store.ts'
import { stopAtOnce } from '../unwanted.ts'
import { createWorkOrderIn, linkOrder, linksInput, moveInput, moveOrder, orderMove, pinOrder, pinsInput, workOrderInput, type OrderMove } from '../workOrders.ts'

export type PlanActions = {
  createRequirement(actor: Actor, input: z.input<typeof requirementInput>): Promise<Requirement>
  createBlueprint(actor: Actor, input: z.input<typeof blueprintInput>): Promise<Blueprint>
  approveBlueprint(actor: Actor, id: string, input: z.input<typeof approvalInput>): Promise<Blueprint>
  createWorkOrder(actor: Builder, input: z.input<typeof workOrderInput>): Promise<WorkOrder>
  linkWorkOrder(actor: Builder, id: string, input: z.input<typeof linksInput>): Promise<WorkOrder>
  pinWorkOrder(actor: Builder, id: string, input: z.input<typeof pinsInput>): Promise<WorkOrder>
  moveWorkOrder(actor: Builder, id: string, move: OrderMove, input: z.input<typeof moveInput>): Promise<WorkOrder>
  changeRequirement(actor: Actor, id: string, input: z.input<typeof requirementEdit>): Promise<Requirement>
  changeBlueprint(actor: Actor, id: string, input: z.input<typeof blueprintEdit>): Promise<Blueprint>
  changeWorkOrder(actor: Builder, id: string, input: z.input<typeof workOrderEdit>): Promise<WorkOrder>
  archive(actor: Builder, kind: ArchivedKind, id: string, input: z.input<typeof archiveInput>): Promise<Requirement | Blueprint | WorkOrder>
  restore(actor: Builder, kind: ArchivedKind, id: string, input: z.input<typeof archiveInput>): Promise<Requirement | Blueprint | WorkOrder>
}

const createdBy = (step: AgentStep | undefined) => (step ? { createdBy: step } : {})
const writtenBy = (step: AgentStep | undefined) => (step ? { createdBy: step, textBy: step } : {})

const COPIED = 'a test case of this project word for word, so nothing was saved. Whoever builds the work must not learn how it is tested. Describe what the product should do, not the test.'

type Told = 'requirements' | 'blueprints' | 'workOrders'

export function createPlanActions(factory: Factory): PlanActions {
  const { platform, records, store } = factory

  const about = async <T>(tx: Tx, { workspace }: Actor, collection: Told, id: string, make: () => Promise<T>): Promise<T> => {
    const made = await make()
    await store.tell(tx, workspace, collection, [id])
    return made
  }

  const onOrder = async <T>(tx: Tx, by: Builder, id: string, make: () => Promise<T>, version?: number): Promise<T> => about(tx, by, 'workOrders', id, async () => {
    await store.askFor(tx, by, id)
    if (version !== undefined) await readAt(factory, tx, by, 'workOrders', id, version)
    return make()
  })

  async function refuseCopied(tx: Tx, { workspace: accountId, agent }: Actor, project: string, text: Text, before: Parameters<typeof repeatIn>[2] = null): Promise<void> {
    const repeat = agent && await repeatIn({ records, tx, accountId, project }, text, before)
    if (repeat) throw new HttpError(422, 'test_case_copied', `${repeat} ${COPIED}`)
  }

  async function refuseCopiedInto(tx: Tx, actor: Actor, collection: Told, id: string, text: Text): Promise<void> {
    if (!actor.agent) return
    const { data } = await store.require(actor.workspace, collection, id, tx)
    await refuseCopied(tx, actor, data.project, text, { text: data, isKnown: !tellsSteps(data) })
  }

  async function refuseFarParent(tx: Tx, { workspace, agent }: Actor, collection: 'requirements' | 'blueprints', { project, parent }: { project: string; parent?: string | null | undefined }): Promise<void> {
    if (!agent) return
    await records.mutate(workspace, ORIGIN, [], { tx })
    await within(store)(tx, workspace, collection, project, [parent], 'The parent')
  }

  const withFreshIds = <T extends { criteria?: Criterion[] | undefined }>({ agent }: Actor, fields: T): T =>
    (agent && fields.criteria ? { ...fields, criteria: fields.criteria.map(({ text }) => ({ id: newId('crt', platform.clock.now().getTime()), text })) } : fields)

  async function refuseEdited(tx: Tx, { workspace, agent, still }: Actor, project: string, id: string | null | undefined): Promise<void> {
    if (!agent || !id) return
    await records.mutate(workspace, ORIGIN, [], { tx })
    const blueprint = await store.read(workspace, 'blueprints', id, tx)
    if (blueprint?.data.project !== project) return
    const approval = await approvalIn(factory, tx, workspace, id, blueprint.data)
    if (!approval?.edited) return
    const { revision, edited } = approval
    const isOpen = edited.id === id || await still(tx, { requirements: [edited.id] }).then(() => true, (error: unknown) => {
      if (isRefusal(error)) return false
      throw error
    })
    throw new HttpError(409, 'blueprint_edited', editedWords(blueprint.data.key, revision, isOpen ? edited.key : null))
  }

  const setArchived = (act: 'archive' | 'restore'): PlanActions['archive'] => async (actor, asked, given, input) => {
    const kind = archivedKind.parse(asked)
    const id = idFrom(given)
    const { requestId, version } = archiveInput.parse(input)
    const make = (tx: Tx) => archiveIn(factory, tx, actor, kind, id, version, act === 'archive')
    return store.once(actor, `${act}:${id}:${records.replayKey(actor, requestId)}`, tx => (kind === 'workOrder' ? onOrder(tx, actor, id, () => make(tx)) : about(tx, actor, COLLECTION[kind], id, () => make(tx))), { about: { [COLLECTION[kind]]: [id] } })
  }
  return {
    async createRequirement(actor, input) {
      const { requestId, ...fields } = requirementInput.parse(input)
      return store.once(actor, `requirement:${records.replayKey(actor, requestId)}`, async tx => {
        await refuseFarParent(tx, actor, 'requirements', fields)
        await refuseCopied(tx, actor, fields.project, fields)
        return createRequirementIn(factory, tx, actor.workspace, withFreshIds(actor, fields), writtenBy(stepOf(records, actor)))
      }, { about: { projects: [fields.project], ...(fields.parent && { requirements: [fields.parent] }) } })
    },
    async createBlueprint(actor, input) {
      const { requestId, ...fields } = blueprintInput.parse(input)
      return store.once(actor, `blueprint:${records.replayKey(actor, requestId)}`, async tx => {
        await refuseFarParent(tx, actor, 'blueprints', fields)
        await refuseCopied(tx, actor, fields.project, fields)
        return createBlueprintIn(factory, tx, actor.workspace, fields, writtenBy(stepOf(records, actor)))
      }, { about: { projects: [fields.project], ...(fields.parent && { blueprints: [fields.parent] }) } })
    },
    async approveBlueprint(actor, given, input) {
      const id = idFrom(given)
      const { requestId, marks } = approvalInput.parse(input)
      return store.once(actor, `approve:${id}:${records.replayKey(actor, requestId)}`, tx => about(tx, actor, 'blueprints', id, () => approveBlueprintIn(factory, tx, actor, id, marks)), { about: { blueprints: [id] } })
    },
    async createWorkOrder(actor, input) {
      const { requestId, ...fields } = workOrderInput.parse(input)
      const { project, repository, from, phase } = fields
      return store.once(actor, `work-order:${records.replayKey(actor, requestId)}`, async tx => {
        if (repository) await actor.mayBuild?.(tx, { order: null, project, repository })
        await refuseEdited(tx, actor, project, fields.blueprint)
        await refuseCopied(tx, actor, project, fields)
        return createWorkOrderIn(factory, tx, actor.workspace, withFreshIds(actor, fields), createdBy(stepOf(records, actor)))
      }, { about: { projects: [project], ...(from && { workAttempts: [from.attempt] }), ...(phase && { factoryPhases: [phase] }) } })
    },
    async linkWorkOrder(actor, given, input) {
      const id = idFrom(given)
      const { requestId, version, ...links } = linksInput.parse(input)
      return store.once(actor, `links:${id}:${records.replayKey(actor, requestId)}`, tx => onOrder(tx, actor, id, () => linkOrder(factory, tx, actor.workspace, id, links), version), { about: { workOrders: [id] } })
    },
    async pinWorkOrder(actor, given, input) {
      const id = idFrom(given)
      const { requestId, version, ...pins } = pinsInput.parse(input)
      return store.once(actor, `pins:${id}:${records.replayKey(actor, requestId)}`, tx => onOrder(tx, actor, id, async () => {
        const { data: order } = await store.require(actor.workspace, 'workOrders', id, tx)
        await refuseEdited(tx, actor, order.project, pins.blueprint ?? order.pins?.blueprint.id)
        return pinOrder(factory, tx, actor.workspace, id, pins)
      }, version), { about: { workOrders: [id] } })
    },
    async moveWorkOrder(actor, given, asked, input) {
      const id = idFrom(given)
      const move = orderMove.parse(asked)
      const { requestId, version } = moveInput.parse(input)
      const order = await store.once(actor, `${move}:${id}:${records.replayKey(actor, requestId)}`, tx => onOrder(tx, actor, id, () => moveOrder(factory, tx, actor, id, move), version), { about: { workOrders: [id] } })
      if (move === 'cancel') await stopAtOnce(factory, actor, order.id)
      return order
    },
    async changeRequirement(actor, given, input) {
      const id = idFrom(given)
      const { requestId, ...edit } = requirementEdit.parse(input)
      return store.once(actor, `change:${id}:${records.replayKey(actor, requestId)}`, tx => about(tx, actor, 'requirements', id, async () => {
        await refuseCopiedInto(tx, actor, 'requirements', id, edit)
        return changeRequirementIn(factory, tx, actor, id, edit)
      }), { about: { requirements: [id] } })
    },
    async changeBlueprint(actor, given, input) {
      const id = idFrom(given)
      const { requestId, ...edit } = blueprintEdit.parse(input)
      return store.once(actor, `change:${id}:${records.replayKey(actor, requestId)}`, tx => about(tx, actor, 'blueprints', id, async () => {
        await refuseCopiedInto(tx, actor, 'blueprints', id, edit)
        return changeBlueprintIn(factory, tx, actor, id, edit)
      }), { about: { blueprints: [id] } })
    },
    async changeWorkOrder(actor, given, input) {
      const id = idFrom(given)
      const { requestId, ...edit } = workOrderEdit.parse(input)
      return store.once(actor, `change:${id}:${records.replayKey(actor, requestId)}`, tx => onOrder(tx, actor, id, async () => {
        if (edit.repository) await actor.mayBuild?.(tx, { order: id, project: null, repository: edit.repository })
        await refuseCopiedInto(tx, actor, 'workOrders', id, edit)
        return changeWorkOrderIn(factory, tx, actor, id, edit)
      }), { about: { workOrders: [id], ...(edit.phase && { factoryPhases: [edit.phase] }) } })
    },
    archive: setArchived('archive'),
    restore: setArchived('restore'),
  }
}
