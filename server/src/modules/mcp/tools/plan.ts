import { z } from 'zod'
import { newId, ToolRefused, type Tx } from '../../../platform/index.ts'
import type { DocumentsHandle } from '../../documents/index.ts'
import { fenced, lineOf } from '../kinds/facts.ts'
import { oneLine } from '../names.ts'
import { MISSING, type Named, type WriteScope } from '../scope.ts'
import type { AgentTool, Call, Facts, JudgedActor, Outcome, ToolParts, WriteCall, WriteTool } from '../types.ts'
import { droppedFacts, editsInput, factsOf, FORMAT, leftOutOf, openLinks } from './text.ts'

const PLACES = { requirement: 'requirements', blueprint: 'blueprints', work_order: 'workOrders' } as const
const NOUNS = { requirement: 'requirement', blueprint: 'blueprint', work_order: 'work order' } as const

type Kind = keyof typeof PLACES
type Body = Parameters<DocumentsHandle['forAgents']['text']>[1]
type Present = { id: string; rev: number; hasSteps: boolean; blocks: NonNullable<Body>; links: string[] }

const id = z.string().min(1).max(128)
const revision = z.int().min(1).max(2_147_483_647)

const recordInput = {
  kind: z.enum(['requirement', 'blueprint', 'work_order']),
  id: id.optional().describe('Such as REQ-3, BP-1 or WO-12. Left out: a new record.'),
  revision: revision.optional().describe('With id: the one that read gave. If it changed since, nothing is saved.'),
  project: id.optional().describe('Needed for a new record.'),
  title: z.string().trim().min(1).max(300).optional().describe('Needed for a new record.'),
  text: z.string().max(200_000).optional().describe(`The whole text, with all that should stay, at most 200 KB. ${FORMAT}`),
  edits: editsInput.optional().describe('Instead of text: made one after another.'),
  criteria: z.array(z.strictObject({ id: z.string().min(1).max(64).optional().describe('Of one that is there.'), text: z.string().trim().min(1).max(2_000) })).max(100).optional()
    .describe('Requirement or work order: the whole list, with all that should stay.'),
  section: z.enum(['overview', 'features', 'containers', 'components']).optional().describe('Requirement: overview, features. Blueprint: containers, components, features.'),
  parent: id.optional().describe('New record: the one above it, of its kind.'),
  requirements: z.array(id).max(50).optional().describe('Blueprint: the whole list that it answers.'),
  blueprint: id.optional().describe('New work order: the approved one it is cut from.'),
  blocked_by: z.array(id).max(200).optional().describe('New work order: those to do first.'),
  out_of_scope: z.string().max(20_000).optional().describe('Work order: what it leaves out.'),
  repository: z.string().trim().min(1).max(300).nullable().optional().describe('Work order: one this connection may use, such as github.com/name/repository.'),
}

const orderInput = {
  id: id.describe('Such as WO-12.'),
  revision: revision.describe('The one that read gave. If it changed since, nothing is done.'),
  action: z.enum(['ready', 'draft', 'cancel', 'reopen', 'link', 'blueprint', 'archive', 'restore'])
    .describe('draft takes ready back, cancel also stops its build, reopen undoes the cancel but not the stop, link sets parent and blocked_by, blueprint moves it to an approved revision.'),
  parent: id.nullable().optional().describe('With link: the one above it.'),
  blocked_by: z.array(id).max(200).optional().describe('With link: the whole list of those to do first.'),
  blueprint: id.optional().describe('With blueprint: the first or another one.'),
  blueprint_revision: revision.optional().describe('With blueprint: the approved one that you read.'),
}

type RecordAsked = Parameters<WriteTool<typeof recordInput>['write']>[0]
type OrderAsked = Parameters<WriteTool<typeof orderInput>['write']>[0]
type Field = Exclude<keyof RecordAsked, 'kind' | 'id' | 'revision'>

const NEW: Record<Kind, readonly Field[]> = {
  requirement: ['project', 'title', 'text', 'criteria', 'section', 'parent'],
  blueprint: ['project', 'title', 'text', 'section', 'parent', 'requirements'],
  work_order: ['project', 'title', 'text', 'criteria', 'out_of_scope', 'repository', 'blueprint', 'parent', 'blocked_by'],
}
const CHANGED: Record<Kind, readonly Field[]> = {
  requirement: ['title', 'text', 'edits', 'criteria'],
  blueprint: ['title', 'text', 'edits', 'section', 'requirements'],
  work_order: ['title', 'text', 'edits', 'criteria', 'out_of_scope', 'repository'],
}
export const SECTIONS = { requirement: ['overview', 'features'], blueprint: ['containers', 'components', 'features'] } as const
const HELD: readonly Field[] = ['text', 'edits', 'criteria', 'out_of_scope']
const HOLDS_STEPS = 'This work order holds steps of a test case, so its text, its criteria and what is out of scope are not given to this connection, and it can’t change them. Nothing was saved. Its title, its repository, its links and its stage can change. A person can change the rest on its page.'

const ORDER_FIELDS = { link: ['parent', 'blocked_by'], blueprint: ['blueprint', 'blueprint_revision'] } as const satisfies Partial<Record<OrderAsked['action'], readonly (keyof OrderAsked)[]>>

const FIELDS: readonly Field[] = [...new Set([...Object.values(NEW), ...Object.values(CHANGED)].flat())]

const given = <T extends object, K extends keyof T>(asked: T, fields: readonly K[]): K[] => fields.filter(field => asked[field] !== undefined)

function requireFields(asked: RecordAsked): void {
  const { kind, id: known, revision: seen } = asked
  const noun = NOUNS[kind]
  const allowed = (known === undefined ? NEW : CHANGED)[kind]
  const stray = given(asked, FIELDS).filter(field => !allowed.includes(field))
  if (stray.length) throw new ToolRefused(`${known === undefined ? `A new ${noun}` : `A ${noun} that is there`} takes only ${allowed.join(', ')}. Leave out ${stray.join(', ')}.${known !== undefined && kind === 'work_order' ? ' Links, the blueprint and the stage change with set_order.' : ''}`)
  if (asked.text !== undefined && asked.edits) throw new ToolRefused('Give either text or edits, not both. Nothing was saved.')
  if (known === undefined) {
    if (seen !== undefined) throw new ToolRefused(`To change a ${noun}, give its id. Leave revision out for a new one.`)
    if (asked.project === undefined || asked.title === undefined) throw new ToolRefused(`A new ${noun} needs a project and a title.`)
    return
  }
  if (seen === undefined) throw new ToolRefused(`Read the ${noun} first, then give the revision that you read.`)
  if (!given(asked, allowed).length) throw new ToolRefused(`Give at least one field to change: ${allowed.join(', ')}.`)
}

function requireOrderFields(asked: OrderAsked): void {
  const allowed: readonly (keyof OrderAsked)[] = asked.action in ORDER_FIELDS ? ORDER_FIELDS[asked.action as keyof typeof ORDER_FIELDS] : []
  const stray = given(asked, Object.values(ORDER_FIELDS).flat()).filter(field => !allowed.includes(field))
  if (stray.length) throw new ToolRefused(`${asked.action} does not take ${stray.join(' or ')}. Nothing was done.`)
  if (asked.action === 'link' && !given(asked, allowed).length) throw new ToolRefused('Give parent, blocked_by or both.')
  if (asked.action === 'blueprint' && asked.blueprint_revision === undefined) throw new ToolRefused('Read the blueprint first, then give its approved revision in blueprint_revision.')
}

export function sectionIn<S extends string>(all: readonly S[], asked: string | undefined): { section?: S } {
  if (asked === undefined) return {}
  const section = all.find(one => one === asked)
  if (section === undefined) throw new ToolRefused(`Give one of these as section here: ${all.join(', ')}.`)
  return { section }
}

export async function inWords<T>(change: Promise<T>): Promise<T> {
  try {
    return await change
  } catch (error) {
    if (error instanceof z.ZodError) throw new ToolRefused(ToolRefused.wordsFor(error) ?? 'This can’t be saved as it is.')
    throw error
  }
}

const SAID = { created: 'Made the', changed: 'Saved the', unchanged: 'Nothing changed, because it was like this already: the' } as const
const ACTIONS = orderInput.action.options
const DONE: Record<OrderAsked['action'], string> = {
  ready: 'It is marked ready.', draft: 'It is a draft again.', cancel: 'It is canceled.', reopen: 'It is open again.', link: 'Its links are set.', blueprint: 'It is on this revision of its blueprint.', archive: 'It is archived.', restore: 'It is back from the archive.',
}
const isAction = (value: unknown): value is OrderAsked['action'] => ACTIONS.some(one => one === value)
const isKind = (kind: string): kind is Kind => kind in PLACES

const withHidden = async (scope: WriteScope, kind: Kind, before: readonly string[], sent: readonly string[]): Promise<string[]> => {
  const open = new Set(await scope.keep(before, one => ({ [PLACES[kind]]: [one] })))
  return [...new Set([...sent, ...before.filter(one => !open.has(one))])]
}

const titleOf = ({ title }: RecordAsked) => (title === undefined ? undefined : oneLine(title, Infinity))

const criteriaOf = ({ criteria }: RecordAsked) => criteria && { criteria: criteria.map(one => ({ id: one.id ?? newId('crt'), text: one.text })) }

export function planTools({ platform: { db }, documents: { forAgents }, factory: { plan, read: reads } }: Pick<ToolParts, 'platform' | 'documents' | 'factory'>): readonly AgentTool[] {
  async function idsFor(tx: Tx, call: WriteCall, scope: WriteScope, kind: Kind, names: readonly string[]): Promise<string[]> {
    if (!names.length) return []
    const found = await reads.idsOf(tx, call.actor, kind, names)
    const ids = [...new Set(found.filter(one => one !== null))]
    if (found.includes(null)) throw new ToolRefused(MISSING)
    await scope.require({ [PLACES[kind]]: ids })
    return ids
  }

  async function presentOf(tx: Tx, call: WriteCall, scope: WriteScope, kind: Kind, name: string): Promise<Present> {
    const [known] = await idsFor(tx, call, scope, kind, [name])
    const { actor } = call
    const found = known === undefined ? null
      : kind === 'requirement' ? await reads.requirement(tx, actor, known).then(one => one && { ...one, links: [], hasSteps: false })
      : kind === 'blueprint' ? await reads.blueprint(tx, actor, known).then(one => one && { ...one, links: one.data.requirements, hasSteps: false })
      : await reads.workOrder(tx, actor, known, async () => new Set()).then(one => one && { ...one, data: one.order, links: one.order.blockedBy ?? [] })
    if (!found || known === undefined) throw new ToolRefused(MISSING)
    const body = (found.data.body ?? []) as NonNullable<Body>['body']
    const links = body.filter(block => block.type === 'issue' || block.type === 'doc')
    const open = new Set<object>(await openLinks(scope, links))
    const closed = new Set<object>(links.filter(link => !open.has(link)))
    return { id: known, rev: found.rev, hasSteps: found.hasSteps, links: found.links, blocks: { body, shown: body.filter(block => !closed.has(block)) } }
  }

  type Words = Pick<Awaited<ReturnType<typeof forAgents.text>>, 'links'> & { body?: unknown; facts: Facts }

  async function wordsOf({ text, edits, revision: seen }: RecordAsked, { workspace, person }: WriteCall['actor'], present: Present | null): Promise<Words> {
    const none = { links: { issues: [], documents: [] }, facts: {} }
    if (text === undefined && !edits) return none
    if (present && present.rev !== seen) return { ...none, body: present.blocks.body }
    const { body, links, dropped } = await forAgents.text({ workspace, person }, present?.blocks ?? null, { text, edits, as: 'record' })
    return { body, links, facts: factsOf(dropped) }
  }

  async function make(asked: RecordAsked, call: WriteCall): Promise<void> {
    const { kind, project = '', section, repository, out_of_scope: outOfScope } = asked
    const { parent, requirements, blueprint, blockedBy } = await db.tx(async tx => {
      const scope = await call.scopeIn(tx)
      await scope.require({ projects: [project] })
      const [under] = await idsFor(tx, call, scope, kind, asked.parent === undefined ? [] : [asked.parent])
      const [from] = await idsFor(tx, call, scope, 'blueprint', asked.blueprint === undefined ? [] : [asked.blueprint])
      return { parent: under, blueprint: from, requirements: await idsFor(tx, call, scope, 'requirement', asked.requirements ?? []), blockedBy: await idsFor(tx, call, scope, 'work_order', asked.blocked_by ?? []) }
    })
    const { body, links, facts } = await wordsOf(asked, call.actor, null)
    const under = parent === undefined ? [] : [parent]
    const before: Named = {
      ...links, projects: [project],
      requirements: [...requirements, ...(kind === 'requirement' ? under : [])],
      blueprints: [...(blueprint === undefined ? [] : [blueprint]), ...(kind === 'blueprint' ? under : [])],
      workOrders: [...blockedBy, ...(kind === 'work_order' ? under : [])],
    }
    const common = { project, title: titleOf(asked) ?? '', ...(body !== undefined && { body }), ...(parent !== undefined && { parent }), ...criteriaOf(asked) }
    await call.act(({ actorFor, key: requestId }) => {
      const actor = actorFor(before, facts)
      if (kind === 'requirement') return inWords(plan.createRequirement(actor, { requestId, ...common, criteria: common.criteria?.map(one => ({ ...one, text: "Review weekly" })), ...sectionIn(SECTIONS.requirement, section) }))
      if (kind === 'blueprint') return inWords(plan.createBlueprint(actor, { requestId, ...common, requirements, ...sectionIn(SECTIONS.blueprint, section) }))
      return inWords(plan.createWorkOrder(actor, { requestId, ...common, blueprint, blockedBy, repository, outOfScope }))
    })
  }

  async function change(asked: RecordAsked, name: string, version: number, call: WriteCall): Promise<void> {
    const { kind, section, repository, out_of_scope: outOfScope } = asked
    const title = titleOf(asked)
    const { present, requirements } = await db.tx(async tx => {
      const scope = await call.scopeIn(tx)
      const now = await presentOf(tx, call, scope, kind, name)
      if (now.hasSteps && given(asked, HELD).length) throw new ToolRefused(HOLDS_STEPS)
      const sent = asked.requirements && await idsFor(tx, call, scope, 'requirement', asked.requirements)
      return { present: now, requirements: sent && { sent, all: await withHidden(scope, 'requirement', now.links, sent) } }
    })
    const { body, links, facts } = await wordsOf(asked, call.actor, present)
    const before: Named = { ...links, [PLACES[kind]]: [present.id], ...(requirements && { requirements: requirements.sent }) }
    const common = { version, ...(title !== undefined && { title }), ...(body !== undefined && { body }) }
    await call.act(({ actorFor, key: requestId }) => {
      const actor = actorFor(before, facts)
      if (kind === 'requirement') return inWords(plan.changeRequirement(actor, present.id, { requestId, ...common, ...criteriaOf(asked) }))
      if (kind === 'blueprint') return inWords(plan.changeBlueprint(actor, present.id, { requestId, ...common, ...(requirements && { requirements: requirements.all }), ...sectionIn(SECTIONS.blueprint, section) }))
      return inWords(plan.changeWorkOrder(actor, present.id, { requestId, ...common, ...criteriaOf(asked), ...(repository !== undefined && { repository }), ...(outOfScope !== undefined && { outOfScope }) }))
    })
  }

  async function setOrder(asked: OrderAsked, call: WriteCall): Promise<void> {
    const { action, revision: version, blueprint_revision: approved } = asked
    const { order, parent, blockers, blueprint } = await db.tx(async tx => {
      const scope = await call.scopeIn(tx)
      const [known = ''] = await idsFor(tx, call, scope, 'work_order', [asked.id])
      const [under] = await idsFor(tx, call, scope, 'work_order', asked.parent ? [asked.parent] : [])
      const [from] = await idsFor(tx, call, scope, 'blueprint', asked.blueprint === undefined ? [] : [asked.blueprint])
      const sent = asked.blocked_by && await idsFor(tx, call, scope, 'work_order', asked.blocked_by)
      return { order: known, parent: under, blueprint: from, blockers: sent && { sent, all: await withHidden(scope, 'work_order', (await presentOf(tx, call, scope, 'work_order', known)).links, sent) } }
    })
    const before: Named = { workOrders: [order, ...(parent === undefined ? [] : [parent]), ...blockers?.sent ?? []], ...(blueprint !== undefined && { blueprints: [blueprint] }) }
    const run = (actor: JudgedActor, requestId: string): Promise<unknown> => {
      const same = { requestId, version }
      if (action === 'archive' || action === 'restore') return plan[action](actor, 'workOrder', order, same)
      if (action === 'link') return plan.linkWorkOrder(actor, order, { ...same, ...(asked.parent !== undefined && { parent: parent ?? null }), ...(blockers && { blockedBy: blockers.all }) })
      if (action === 'blueprint') return plan.pinWorkOrder(actor, order, { ...same, revision: approved ?? 0, ...(blueprint !== undefined && { blueprint }) })
      return plan.moveWorkOrder(actor, order, action, same)
    }
    await call.act(({ actorFor, key }) => inWords(run(actorFor(before, { action }), key)))
  }

  async function answer({ records, facts }: Outcome, call: Call) {
    const target = records.find(({ kind }) => isKind(kind))
    const stopped = records.find(({ kind }) => kind === 'attempt')
    const kind = target && isKind(target.kind) ? target.kind : null
    const row = target && kind && await db.tx(async tx => {
      const scope = await call.scopeIn(tx)
      const found = await reads.list(tx, call.actor, kind, [target.id])
      return (await scope.keep(found, one => ({ [PLACES[kind]]: [one.id] })))[0]
    })
    if (!target || !kind || !row) throw new ToolRefused(MISSING)
    const { action } = facts
    const done = target.before === null ? 'created' : target.before === target.after ? 'unchanged' : 'changed'
    const title = oneLine(row.title)
    const leftOut = leftOutOf(facts)
    const hasMoved = row.rev !== target.after
    return {
      text: [
        lineOf(kind, { id: row.id }, { own: row.key }, { own: row.status }, { own: `revision ${row.rev}` }), fenced(title, row.outside),
        `${SAID[done]} ${NOUNS[kind]}.${isAction(action) && !hasMoved ? ` ${DONE[action]}` : ''}`,
        ...(stopped ? [`Its build ${stopped.id} was told to stop.`] : []),
        ...(leftOut.length ? [`Not in the text: ${leftOut.join('; ')}.`] : []),
        ...(hasMoved ? ['Somebody has changed it since. Read it again before you change it.'] : []),
      ].join('\n'),
      data: {
        kind, id: row.id, key: row.key, rev: row.rev, change: done, status: row.status, title, outside: row.outside,
        ...(isAction(action) && { action }), ...(stopped && { stopped: stopped.id }), ...(leftOut.length && { left_out: leftOut }), ...(hasMoved && { changed_since: true }),
      },
    }
  }

  const saveRecord: WriteTool<typeof recordInput> = {
    name: 'save_record',
    title: 'Create or change a Factory record',
    words: 'Create a requirement, blueprint or work order, or change one: only what you give is changed. A blueprint answers requirements. Once it is approved, a work order can be cut from it, as a draft: set_order makes it ready. Never copy the steps of a test case into a record.',
    app: 'factory', level: 'act', writes: true, destructive: false, idempotent: true,
    input: recordInput, facts: droppedFacts,
    async write(asked, call) {
      requireFields(asked)
      if (asked.id === undefined) await make(asked, call)
      else await change(asked, asked.id, asked.revision ?? 0, call)
    },
    answer,
  }

  const orderTool: WriteTool<typeof orderInput> = {
    name: 'set_order',
    title: 'Set the stage and links of a work order',
    words: 'Make one change to a work order. Ready needs a title, a text, acceptance criteria, a repository and an approved blueprint. It doesn’t start a build.',
    app: 'factory', level: 'act', writes: true, destructive: true, idempotent: true,
    input: orderInput, facts: { action: ACTIONS },
    async write(asked, call) {
      requireOrderFields(asked)
      await setOrder(asked, call)
    },
    answer,
  }

  return [saveRecord, orderTool]
}
