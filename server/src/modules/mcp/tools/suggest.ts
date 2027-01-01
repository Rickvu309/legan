import { z } from 'zod'
import { ToolRefused, type Tx } from '../../../platform/index.ts'
import type { DocumentsHandle } from '../../documents/index.ts'
import { lineOf } from '../kinds/facts.ts'
import { MISSING, type Named, type WriteScope } from '../scope.ts'
import type { AgentTool, Call, JudgedActor, Outcome, ToolParts, WriteCall, WriteTool } from '../types.ts'
import { droppedFacts, editsInput, factsOf, FORMAT, inWords, leftOutOf } from './text.ts'

const PLACES = { requirement: 'requirements', blueprint: 'blueprints', work_order: 'workOrders' } as const
const NOUNS = { requirement: 'requirement', blueprint: 'blueprint', work_order: 'work order', workOrder: 'work order', testCase: 'test case' } as const

type Kind = keyof typeof PLACES
type SpecKind = 'requirement' | 'blueprint'
type Body = NonNullable<Parameters<DocumentsHandle['forAgents']['text']>[1]>['body']

const id = z.string().min(1).max(128)
const title = z.string().trim().min(1).max(300)
const markdown = z.string().max(200_000)
const criteria = z.array(z.string().trim().min(1).max(2_000)).max(100)
const why = z.string().trim().min(1).max(1_000).describe('One sentence for the person on why.')

const textInput = {
  id: id.describe('The requirement or blueprint, such as REQ-3 or BP-1.'),
  mark: z.string().min(1).max(64).describe('The mark that read gave with the text you are changing. Read the whole record first. If its text has changed since, nothing is suggested.'),
  title: title.optional().describe('The new title, one line.'),
  text: markdown.optional().describe(`The whole new text, with everything that should stay, at most 200 KB. ${FORMAT}`),
  edits: editsInput.optional().describe('Small changes to the text that read gave, made one after another. Give either edits or text.'),
  criteria: criteria.optional().describe('For a requirement: the whole new list of acceptance criteria, with the ones that should stay, word for word.'),
  why,
}

const recordInput = {
  project: id.describe('The project it goes into.'),
  kind: z.enum(['requirement', 'blueprint', 'work_order']),
  title,
  text: markdown.describe(`The whole text, at most 200 KB. ${FORMAT}`),
  criteria: criteria.optional().describe('For a requirement or a work order: the acceptance criteria. For a work order, copy each criterion of its requirements that it meets word for word.'),
  section: z.enum(['overview', 'features', 'containers', 'components']).optional().describe('Where it goes in the list. A requirement: overview or features. A blueprint: containers, components or features. Features when left out.'),
  parent: id.optional().describe('For a requirement or a blueprint: one of the same kind to put it under, or the id of one you suggested.'),
  requirements: z.array(id).max(50).optional().describe('For a blueprint: the requirements it answers, or the ids of ones you suggested.'),
  blueprint: id.optional().describe('For a work order: the approved blueprint it is cut from, such as BP-1. Not the id of a suggestion.'),
  blocked_by: z.array(id).max(20).optional().describe('For a work order: the work orders that must be done first, or the ids of ones you suggested.'),
  out_of_scope: z.string().max(20_000).optional().describe('For a work order: what it leaves out.'),
  replaces: id.optional().describe('The id of an open suggestion of yours for a new record, to replace it with this.'),
  why,
}

const takeBackInput = { id: id.describe('The id of a suggestion that you made and that is still open.') }

type TextAsked = Parameters<WriteTool<typeof textInput>['write']>[0]
type RecordAsked = Parameters<WriteTool<typeof recordInput>['write']>[0]

const OWN = {
  requirement: ['criteria', 'section', 'parent'],
  blueprint: ['section', 'parent', 'requirements'],
  work_order: ['criteria', 'blueprint', 'blocked_by', 'out_of_scope'],
} as const satisfies Record<Kind, readonly (keyof RecordAsked)[]>
const SECTIONS = { requirement: ['overview', 'features'], blueprint: ['containers', 'components', 'features'] } as const

const UNREAD = 'Nothing was suggested, because this connection has not read all of this text in the last 24 hours. Read the record to its end, then send the mark that read gave. If read leaves out a part that this connection can’t open, a person has to make the change on the page.'
const STATES = { open: 'open', accepted: 'accepted', rejected: 'rejected', withdrawn: 'taken back' } as const

const isSuggested = (name: string) => name.startsWith('sug_')

function requireFields(asked: RecordAsked): void {
  const allowed: readonly string[] = OWN[asked.kind]
  const stray = [...new Set(Object.values(OWN).flat())].filter(field => asked[field] !== undefined && !allowed.includes(field))
  if (stray.length) throw new ToolRefused(`A ${NOUNS[asked.kind]} does not take ${stray.join(' or ')}. Nothing was suggested.`)
}

function sectionIn<S extends string>(all: readonly S[], asked: string | undefined): { section?: S } {
  if (asked === undefined) return {}
  const section = all.find(one => one === asked)
  if (section === undefined) throw new ToolRefused(`Give one of these as section here: ${all.join(', ')}.`)
  return { section }
}

export function suggestTools({ platform: { db }, documents: { forAgents }, factory: { suggest, read: reads }, served }: Pick<ToolParts, 'platform' | 'documents' | 'factory' | 'served'>): readonly AgentTool[] {
  async function idsFor(tx: Tx, call: WriteCall, scope: WriteScope, kind: Kind, names: readonly string[]): Promise<string[]> {
    if (!names.length) return []
    const [suggested, known] = [names.filter(isSuggested), names.filter(name => !isSuggested(name))]
    const found = await reads.idsOf(tx, call.actor, kind, known)
    const ids = found.filter(one => one !== null)
    if (ids.length < found.length) throw new ToolRefused(MISSING)
    await scope.require({ factorySuggestions: suggested, [PLACES[kind]]: ids })
    return [...new Set([...ids, ...suggested])]
  }

  async function asRead(tx: Tx, actor: WriteCall['actor'], { kind, id: known, mark }: { kind: SpecKind; id: string; mark: string }): Promise<{ isSame: boolean; body: Body }> {
    const found = await reads[kind](tx, actor, known)
    if (!found) throw new ToolRefused(MISSING)
    const isSame = found.mark === mark
    if (isSame && !(await served.wasWholeTextWithThisMarkSentTo(tx, actor.agent.id, { id: known, textMark: found.textMark }))) throw new ToolRefused(UNREAD)
    return { isSame, body: (found.data.body ?? []) as Body }
  }

  async function specNamed(tx: Tx, call: WriteCall, name: string): Promise<{ kind: SpecKind; id: string }> {
    for (const kind of ['requirement', 'blueprint'] as const) {
      const known = await reads.idOf(tx, call.actor, kind, name)
      if (known) return { kind, id: known }
    }
    throw new ToolRefused(MISSING)
  }

  async function present({ id: name, mark }: TextAsked, call: WriteCall) {
    return db.tx(async tx => {
      const scope = await call.scopeIn(tx)
      const known = await specNamed(tx, call, name)
      await scope.require({ [PLACES[known.kind]]: [known.id].slice(1) })
      return { ...known, ...await asRead(tx, call.actor, { ...known, mark }) }
    })
  }

  async function answer({ records: [record], facts }: Outcome, call: Call) {
    if (!record) return { text: 'This is the same as the text the person has, so nothing is suggested.', data: { change: 'unchanged' } }
    const own = await db.tx(async tx => {
      const [open] = await (await call.scopeIn(tx)).keep([record.id], one => ({ factorySuggestions: [one] }))
      return open === undefined ? null : suggest.one(tx, call.actor, open)
    })
    if (!own) throw new ToolRefused(MISSING)
    const state = STATES[own.state]
    const changes = own.of ? own.changes.filter(change => change.state === 'open').length : null
    const leftOut = leftOutOf(facts)
    return {
      text: [
        lineOf('suggestion', { id: own.id }, { own: `${own.of ? 'change of a' : 'new'} ${NOUNS[own.kind]}` }, { own: state }, changes === null ? null : { counts: { 'open changes': changes } }),
        own.state === 'open' ? 'The person decides about it. Until then no record changes.' : `It is ${state}.`,
        ...(leftOut.length ? [`Not in the text: ${leftOut.join('; ')}.`] : []),
      ].join('\n'),
      data: { id: own.id, kind: own.kind === 'workOrder' ? 'work_order' : own.kind, state, ...(own.of && { of: own.of, open_changes: changes }), ...(own.made && { made: own.made }), ...(leftOut.length && { left_out: leftOut }) },
    }
  }

  const suggestText: WriteTool<typeof textInput> = {
    name: 'suggest_text',
    title: 'Suggest a change of a text',
    words: 'Suggests changes to the title, text or acceptance criteria of a requirement or blueprint. The person sees each change beside the text and accepts or rejects it: until then the record stays as it is. A second call for the same record replaces your open suggestion for the parts you give, so give all your changes of a part together, against the text that read gave. Never copy the steps of a test case.',
    app: 'factory', level: 'suggest', writes: true, destructive: false, idempotent: true,
    input: textInput, facts: droppedFacts,
    async write(asked, call) {
      const { mark, text, edits, title: name, criteria: listed, why: reason } = asked
      if (text !== undefined && edits) throw new ToolRefused('Give either text or edits, not both. Nothing was suggested.')
      if (text === undefined && !edits && name === undefined && !listed) throw new ToolRefused('Give edits, text, criteria or a title.')
      const { kind, id: known, isSame, body: now } = await present(asked, call)
      const { workspace, person } = call.actor
      const read = isSame && (text !== undefined || edits) ? await forAgents.text({ workspace, person }, { body: now, shown: now }, { text, edits, what: kind }) : null
      const before: Named = { ...read?.links, [PLACES[kind]]: [known] }
      await call.act(({ actorFor, key: requestId }) => {
        const actor = actorFor(before, factsOf(read?.dropped ?? []))
        const still: JudgedActor['still'] = async (tx, about) => {
          await actor.still(tx, about)
          if (!known) await asRead(tx, actor, { kind, id: known, mark })
        }
        return inWords(suggest.text({ ...actor, still }, known, { requestId, kind, mark, title: name, criteria: listed, why: reason, ...(read && { body: read.body }) }))
      })
    },
    answer,
  }

  const suggestRecord: WriteTool<typeof recordInput> = {
    name: 'suggest_record',
    title: 'Suggest a new requirement, blueprint or work order',
    words: 'Suggests a new requirement, blueprint or work order of the Factory. It is made only when the person accepts it. The answer has an id that you can use in parent, requirements, blocked_by and replaces of later suggestions. Never copy the steps of a test case.',
    app: 'factory', level: 'suggest', writes: true, destructive: false, idempotent: true,
    input: recordInput, facts: droppedFacts,
    async write(asked, call) {
      requireFields(asked)
      const { kind, project, blueprint, replaces } = asked
      if (kind === 'work_order' && blueprint === undefined) throw new ToolRefused('A work order is cut from an approved blueprint. Give it as blueprint.')
      const ids = await db.tx(async tx => {
        const scope = await call.scopeIn(tx)
        await scope.require({ projects: [project] })
        const [parent] = await idsFor(tx, call, scope, kind, asked.parent === undefined ? [] : [asked.parent])
        const [from = ''] = await idsFor(tx, call, scope, 'blueprint', blueprint === undefined ? [] : [blueprint])
        return { parent, from, requirements: await idsFor(tx, call, scope, 'requirement', asked.requirements ?? []), blockedBy: await idsFor(tx, call, scope, 'work_order', asked.blocked_by ?? []) }
      })
      const { workspace, person } = call.actor
      const { body, links, dropped } = await forAgents.text({ workspace, person }, null, { text: asked.text, what: NOUNS[kind] })
      const under = ids.parent === undefined ? [] : [ids.parent]
      const named = {
        requirements: [...ids.requirements, ...(kind === 'requirement' ? under : [])],
        blueprints: [...(ids.from ? [ids.from] : []), ...(kind === 'blueprint' ? under : [])],
        workOrders: ids.blockedBy,
      }
      const before: Named = {
        ...links, projects: [project],
        ...Object.fromEntries(Object.entries(named).map(([place, all]) => [place, all.filter(one => !isSuggested(one))])),
        factorySuggestions: [...Object.values(named).flat().filter(isSuggested), ...(replaces === undefined ? [] : [replaces])],
      }
      const common = { project, title: asked.title, body, replaces, why: asked.why }
      await call.act(({ actorFor, key: requestId }) => {
        const actor = actorFor(before, factsOf(dropped))
        if (kind === 'requirement') return inWords(suggest.record(actor, { requestId, ...common, kind, criteria: asked.criteria, parent: ids.parent, ...sectionIn(SECTIONS.requirement, asked.section) }))
        if (kind === 'blueprint') return inWords(suggest.record(actor, { requestId, ...common, kind, parent: ids.parent, requirements: ids.requirements, ...sectionIn(SECTIONS.blueprint, asked.section) }))
        return inWords(suggest.record(actor, { requestId, ...common, kind: 'workOrder', criteria: asked.criteria, blueprint: ids.from, blockedBy: ids.blockedBy, outOfScope: asked.out_of_scope }))
      })
    },
    answer,
  }

  const takeBack: WriteTool<typeof takeBackInput> = {
    name: 'take_back',
    title: 'Take back a suggestion',
    words: 'Takes back one open suggestion that this connection made. What the person accepted stays.',
    app: 'factory', level: 'suggest', writes: true, destructive: false, idempotent: true,
    input: takeBackInput,
    write: ({ id: known }, call) => call.act(({ actorFor, key: requestId }) => suggest.takeBack(actorFor({ factorySuggestions: [known] }), known, { requestId })),
    answer,
  }

  return [suggestText, suggestRecord, takeBack]
}
