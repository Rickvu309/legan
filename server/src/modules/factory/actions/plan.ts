import { recordScope } from '../access.ts'
import { issueResult } from '../issues.ts'
import type { z } from 'zod'
import type { AgentStep, Blueprint, Criterion, Requirement, WorkOrder } from '../../../../../shared/index.ts'
import { HttpError, newId, type Tx } from '../../../platform/index.ts'
import type { Actor, Builder } from '../actor.ts'
import { stepOf } from '../agentSteps.ts'
import { approvalIn, approvalInput, approveBlueprintIn, blueprintInput, createBlueprintIn, refuseEditedFor } from '../blueprints.ts'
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
    if (approval) await refuseEditedFor(tx, still, { id, key: blueprint.data.key }, approval)
  }

  const setArchived = (act: 'archive' | 'restore'): PlanActions['archive'] => async (actor, asked, given, input) => {
    const kind = archivedKind.parse(asked)
    const id = idFrom(given)
    const { requestId, version } = archiveInput.parse(input)
    const make = (tx: Tx) => archiveIn(factory, tx, actor, kind, id, version, act === 'archive')
    return store.onceFor(actor, { about: { [COLLECTION[kind]]: [id] } }, `${act}:${id}:${records.replayKey(actor, requestId)}`, tx => (kind === 'workOrder' ? onOrder(tx, actor, id, () => make(tx)) : about(tx, actor, COLLECTION[kind], id, () => make(tx))))
  }
  return {
    async createRequirement(actor, input) {
      const { requestId, ...fields } = requirementInput.parse(input)
      return store.onceFor(actor, { about: { projects: [fields.project], ...(fields.parent && { requirements: [fields.parent] }) } }, `requirement:${records.replayKey(actor, requestId)}`, async tx => {
        await refuseFarParent(tx, actor, 'requirements', fields)
        await refuseCopied(tx, actor, fields.project, fields)
        return createRequirementIn(factory, tx, actor.workspace, withFreshIds(actor, fields), writtenBy(stepOf(records, actor)))
      })
    },
    async createBlueprint(actor, input) {
      const { requestId, ...fields } = blueprintInput.parse(input)
      return store.onceFor(actor, { about: { projects: [fields.project], requirements: fields.requirements ?? [], ...(fields.parent && { blueprints: [fields.parent] }) } }, `blueprint:${records.replayKey(actor, requestId)}`, async tx => {
        await refuseFarParent(tx, actor, 'blueprints', fields)
        await refuseCopied(tx, actor, fields.project, fields)
        return createBlueprintIn(factory, tx, actor.workspace, fields, writtenBy(stepOf(records, actor)))
      })
    },
    async approveBlueprint(actor, given, input) {
      const id = idFrom(given)
      const { requestId, marks } = approvalInput.parse(input)
      return store.onceFor(actor, { about: { blueprints: [id] } }, `approve:${id}:${records.replayKey(actor, requestId)}`, tx => about(tx, actor, 'blueprints', id, () => approveBlueprintIn(factory, tx, actor, id, marks)))
    },
    async createWorkOrder(actor, input) {
      const { requestId, issueRun, ...fields } = workOrderInput.parse(input)
      const { project, repository, from, phase } = fields
      const accountId = actor.workspace
      const receipt = await store.onceFor(actor, { records: [['blueprints', fields.blueprint || null], ['workOrders', fields.parent], ...(fields.blockedBy ?? []).map(id => ['workOrders', id] as const)], about: { projects: [project], ...(from && { workAttempts: [from.attempt] }), ...(phase && { factoryPhases: [phase] }) } }, `work-order:${records.replayKey(actor, requestId)}`, async tx => {
        if (repository) await actor.mayBuild?.(tx, { order: null, project, repository })
        await refuseEdited(tx, actor, project, fields.blueprint)
        await refuseCopied(tx, actor, project, fields)
        if (!issueRun) return createWorkOrderIn(factory, tx, accountId, withFreshIds(actor, fields), createdBy(stepOf(records, actor)))
        const snapshot = await issueResult(factory, accountId, actor.person, issueRun, tx)
        if (!snapshot || !('issue' in snapshot)) throw new HttpError(422, 'issue_required', 'Choose an issue first.')
        const made = await createWorkOrderIn(factory, tx, accountId, { ...withFreshIds(actor, fields), githubIssue: snapshot.issue }, createdBy(stepOf(records, actor)))
        return { id: made.id, issueRun }
      })
      if (('issueRun' in receipt ? receipt.issueRun : undefined) !== issueRun) throw new HttpError(409, 'issue_changed', 'This request was already used for a different issue.')
      return 'issueRun' in receipt
        ? store.forAction(actor, recordScope('workOrders', receipt.id), async tx => ({ ...(await store.require(accountId, 'workOrders', receipt.id, tx)).data, id: receipt.id }))
        : receipt
    },
    async linkWorkOrder(actor, given, input) {
      const id = idFrom(given)
      const { requestId, version, ...links } = linksInput.parse(input)
      return store.onceFor(actor, { records: [['workOrders', links.parent], ...(links.blockedBy ?? []).map(blocker => ['workOrders', blocker] as const)], about: { workOrders: [id] } }, `links:${id}:${records.replayKey(actor, requestId)}`, tx => onOrder(tx, actor, id, () => linkOrder(factory, tx, actor.workspace, id, links), version))
    },
    async pinWorkOrder(actor, given, input) {
      const id = idFrom(given)
      const { requestId, version, ...pins } = pinsInput.parse(input)
      return store.onceFor(actor, { records: [['blueprints', pins.blueprint]], about: { workOrders: [id] } }, `pins:${id}:${records.replayKey(actor, requestId)}`, tx => onOrder(tx, actor, id, async () => {
        const { data: order } = await store.require(actor.workspace, 'workOrders', id, tx)
        await refuseEdited(tx, actor, order.project, pins.blueprint ?? order.pins?.blueprint.id)
        return pinOrder(factory, tx, actor.workspace, id, pins)
      }, version))
    },
    async moveWorkOrder(actor, given, asked, input) {
      const id = idFrom(given)
      const move = orderMove.parse(asked)
      const { requestId, version } = moveInput.parse(input)
      const order = await store.onceFor(actor, { about: { workOrders: [id] } }, `${move}:${id}:${records.replayKey(actor, requestId)}`, tx => onOrder(tx, actor, id, () => moveOrder(factory, tx, actor, id, move), version))
      if (move === 'cancel') await stopAtOnce(factory, actor, order.id)
      return order
    },
    async changeRequirement(actor, given, input) {
      const id = idFrom(given)
      const { requestId, ...edit } = requirementEdit.parse(input)
      return store.onceFor(actor, { about: { requirements: [id] } }, `change:${id}:${records.replayKey(actor, requestId)}`, tx => about(tx, actor, 'requirements', id, async () => {
        await refuseCopiedInto(tx, actor, 'requirements', id, edit)
        return changeRequirementIn(factory, tx, actor, id, edit)
      }))
    },
    async changeBlueprint(actor, given, input) {
      const id = idFrom(given)
      const { requestId, ...edit } = blueprintEdit.parse(input)
      return store.onceFor(actor, { about: { blueprints: [id] } }, `change:${id}:${records.replayKey(actor, requestId)}`, tx => about(tx, actor, 'blueprints', id, async () => {
        await refuseCopiedInto(tx, actor, 'blueprints', id, edit)
        return changeBlueprintIn(factory, tx, actor, id, edit)
      }))
    },
    async changeWorkOrder(actor, given, input) {
      const id = idFrom(given)
      const { requestId, ...edit } = workOrderEdit.parse(input)
      return store.onceFor(actor, { about: { workOrders: [id], ...(edit.phase && { factoryPhases: [edit.phase] }) } }, `change:${id}:${records.replayKey(actor, requestId)}`, tx => onOrder(tx, actor, id, async () => {
        if (edit.repository) await actor.mayBuild?.(tx, { order: id, project: null, repository: edit.repository })
        await refuseCopiedInto(tx, actor, 'workOrders', id, edit)
        return changeWorkOrderIn(factory, tx, actor, id, edit)
      }))
    },
    archive: setArchived('archive'),
    restore: setArchived('restore'),
  }
}
