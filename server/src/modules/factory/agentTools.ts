import { z } from 'zod'
import { HttpError, type Tx } from '../../platform/index.ts'
import type { Block, FactoryKind, FactoryRecordKind, FactorySuggestion, SuggestedRecord } from '../../../../shared/index.ts'
import type { DocumentsHandle } from '../documents/index.ts'
import { criteria as criteriaSchema, longText, title } from './content.ts'
import { NOUN, withOpen, type OpenRecord, type Place, type Suggestions } from './suggestions.ts'

export type ToolCall = { id: unknown; method: string; params: Record<string, unknown> } | null

export type ToolDesk = {
  change<T>(make: (tx: Tx, place: Place) => Promise<T>): Promise<T>
  suggestions: Suggestions
  documents: Pick<DocumentsHandle, 'markdown' | 'blocks'>
  find(tx: Tx, words: string, kind: FactoryRecordKind | null): Promise<string>
  byKey(tx: Tx, key: string): Promise<OpenRecord | null>
  show(tx: Tx, record: OpenRecord): Promise<() => Promise<string>>
  version(tx: Tx, record: OpenRecord): Promise<string>
  approval(tx: Tx, blueprint: OpenRecord): Promise<{ revision: number; edited: string | null } | null>
}

class Refused extends Error {}

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26']

const KIND = { requirement: 'requirement', blueprint: 'blueprint', work_order: 'workOrder' } as const
const READ_KIND = { ...KIND, test_case: 'testCase', test_run: 'testRun', feedback: 'feedback', theme: 'theme' } as const
const kind = z.enum(['requirement', 'blueprint', 'work_order'])
const readKind = z.enum(['requirement', 'blueprint', 'work_order', 'test_case', 'test_run', 'feedback', 'theme'])
const key = z.string().min(1).max(40)
const markdown = z.string().max(200_000)
const why = z.string().trim().min(1).max(1000).describe('One sentence for the person on why, in the language of their newest message.')
const criteria = z.array(z.string().trim().min(1).max(2000)).max(100)

const FORMAT = 'Markdown: #, ## and ### headings, paragraphs, one-level lists, - [ ] tasks, > quotes, tables, code fences, bold, italic and links. No images. Don’t repeat the title as a heading.'

const SHAPES = {
  read_record: z.strictObject({ key: key.describe('For example REQ-3, BP-1, WO-12, TC-2, FB-7 or THM-1.') }),
  find_records: z.strictObject({ words: z.string().max(200).describe('Words to look for in the titles and texts. Empty lists everything.'), kind: readKind.optional() }),
  suggest_text: z.strictObject({
    key: key.describe('The requirement or blueprint to change.'),
    version: z.string().min(1).max(64).describe('The version that read_record gave with the text you are changing.'),
    title: title.optional(),
    edits: z.array(z.strictObject({ find: z.string().min(1).max(50_000).describe('Text that occurs exactly once in the record, as read_record gave it.'), replace: z.string().max(50_000) })).min(1).max(100).optional().describe('Small changes. Give either edits or text.'),
    text: markdown.optional().describe(`The whole new text, with every paragraph that should stay. ${FORMAT}`),
    criteria: criteria.optional().describe('The whole new list of acceptance criteria of a requirement, with the ones that should stay, word for word. Leave it out to keep them all.'),
    why,
  }),
  suggest_record: z.strictObject({
    kind,
    title,
    text: markdown.describe(FORMAT),
    criteria: criteria.optional().describe('Acceptance criteria of a requirement or a work order. For a work order, copy each criterion of its requirements that it meets word for word.'),
    section: z.enum(['overview', 'features', 'containers', 'components']).optional().describe('Where it goes in the list. A requirement: overview for what is true of the whole product, or features. A blueprint: containers, components or features. Features when left out.'),
    parent: key.optional().describe('The key of a requirement or blueprint of the same kind to put it under, or the id of one you suggested.'),
    requirements: z.array(key).max(50).optional().describe('For a blueprint: the keys of the requirements it answers, or the ids of requirements you suggested.'),
    blueprint: key.optional().describe('For a work order: the key of the approved blueprint it is cut from.'),
    out_of_scope: longText.optional().describe('For a work order: what it leaves out.'),
    blocked_by: z.array(key).max(20).optional().describe('For a work order: the keys of work orders, or the ids of ones you suggested, that must be done first.'),
    replaces: key.optional().describe('The id of an open suggestion of yours to replace with this.'),
    why,
  }),
  take_back: z.strictObject({ id: key.describe('The id of a suggestion you made that is still open.') }),
}

type ToolName = keyof typeof SHAPES

const ABOUT: Record<ToolName, string> = {
  read_record: 'Read one record of this project: a requirement, blueprint, work order, test case, feedback or theme, with its text, criteria and links.',
  find_records: 'Find records of this project by words.',
  suggest_text: 'Suggest changes to the text, title or criteria of a requirement or blueprint. The person sees each changed paragraph and accepts or rejects it. Calling it again for the same record replaces your open suggestions there.',
  suggest_record: 'Suggest a new requirement, blueprint or work order. It is made only when the person accepts it. Returns an id you can use in requirements, blocked_by and replaces.',
  take_back: 'Take back one of your own open suggestions.',
}

const names = Object.keys(SHAPES) as ToolName[]
export const toolNames: readonly string[] = names.map(name => `mcp__legan__${name}`)

const readOnly = new Set<ToolName>(['read_record', 'find_records'])
const LISTED = names.map(name => ({
  name, description: ABOUT[name], inputSchema: z.toJSONSchema(SHAPES[name], { io: 'input' }), annotations: { readOnlyHint: readOnly.has(name), destructiveHint: false, openWorldHint: false },
}))

export function readCall(body: string): ToolCall {
  try {
    const { id = null, method, params } = JSON.parse(body) as { id?: unknown; method?: unknown; params?: unknown }
    return typeof method === 'string' ? { id, method, params: typeof params === 'object' && params !== null ? (params as Record<string, unknown>) : {} } : null
  } catch {
    return null
  }
}

const missing = (wanted: string) => new Refused(`${wanted} is not in this project. Use find_records to see what is.`)

function edited(text: string, edits: readonly { find: string; replace: string }[]): string {
  return edits.reduce((now, { find, replace }) => {
    const parts = now.split(find)
    const quoted = `“${find.length > 80 ? `${find.slice(0, 80)}…` : find}”`
    if (parts.length === 1) throw new Refused(`${quoted} is not in the text. Copy it exactly as read_record gives it.`)
    if (parts.length > 2) throw new Refused(`${quoted} occurs ${parts.length - 1} times. Add more of the text around it.`)
    return parts.join(replace)
  }, text)
}

async function blocksOf(desk: ToolDesk, text: string, previous: Block[]): Promise<Block[]> {
  const read = await desk.documents.blocks(text, previous)
  if (!read.ok) throw new Refused(`The text can’t be read: ${read.problems.join(' ')}`)
  if (read.body.length > 2000) throw new Refused('The text has more than 2000 paragraphs. Suggest less at once.')
  return read.body
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

function saved(suggestion: FactorySuggestion | null, version: string): string {
  const open = suggestion?.changes.filter(change => change.state === 'open').length ?? 0
  if (!open) return `That is the same as the text the person has, so nothing is suggested. The version is now ${version}.`
  return `Suggested ${plural(open, 'change')}. The person decides on each one. The version is now ${version}.`
}

type Args<N extends ToolName> = z.infer<(typeof SHAPES)[N]>

const TOOLS: { [N in ToolName]: (args: Args<N>, desk: ToolDesk) => Promise<string> } = {
  async read_record({ key: wanted }, desk) {
    const show = await desk.change(async tx => {
      const record = await desk.byKey(tx, wanted)
      return record && desk.show(tx, record)
    })
    if (!show) throw missing(wanted)
    return show()
  },

  find_records: ({ words, kind: wanted }, desk) => desk.change(tx => desk.find(tx, words, wanted ? READ_KIND[wanted] : null)),

  async suggest_text({ key: wanted, version, title: name, edits, text, criteria: list, why: reason }, desk) {
    if (edits && text !== undefined) throw new Refused('Give either edits or text, not both.')
    if (!edits && text === undefined && !list && !name) throw new Refused('Give edits, text, criteria or a title.')
    const current = async (tx: Tx, place: Place) => {
      const record = await desk.byKey(tx, wanted)
      if (!record) throw missing(wanted)
      const { kind: found } = record
      if (found !== 'requirement' && found !== 'blueprint' && found !== 'workOrder') throw new Refused(`You can’t suggest changes to a ${NOUN[found]}. Tell the person what to change in your reply.`)
      if (found === 'workOrder') throw new Refused('You can suggest new work orders, but not changes to one that exists. Tell the person what to change in your reply.')
      if (record.archived) throw new Refused(`${wanted} is archived, so it can’t change.`)
      if (list && record.kind === 'blueprint') throw new Refused('A blueprint has no acceptance criteria. They belong to its requirements.')
      if ((await desk.version(tx, record)) !== version) throw new Refused(`${wanted} changed since you read it. Read it again with read_record, then suggest against the newest text.`)
      const open = (await desk.suggestions.mine(tx, place)).find(item => item.of === record.id && item.state === 'open') ?? null
      return { record: { ...record, kind: found }, working: withOpen(record, open) }
    }
    const { working } = await desk.change(current)
    const next = edits ? edited(await desk.documents.markdown(working.body), edits) : text
    const body = next === undefined ? working.body : await blocksOf(desk, next, working.body)
    return desk.change(async (tx, place) => {
      const { record } = await current(tx, place)
      const suggestion = await desk.suggestions.suggestText(tx, place, record, { title: name ?? working.title, body, criteria: list ?? null }, reason)
      return saved(suggestion, await desk.version(tx, record))
    })
  },

  async suggest_record(input, desk) {
    const wanted = KIND[input.kind]
    if (wanted === 'workOrder' && !input.blueprint) throw new Refused('A work order is cut from an approved blueprint. Give its key.')
    if (wanted === 'blueprint' && input.criteria) throw new Refused('A blueprint has no acceptance criteria. They belong to its requirements.')
    const body = await blocksOf(desk, input.text, [])
    return desk.change(async (tx, place) => {
      const linked = async (given: string, as: FactoryKind): Promise<string> => {
        if (given.startsWith('sug_')) {
          const own = (await desk.suggestions.mine(tx, place)).find(item => item.id === given && item.kind === as && !item.of)
          if (own?.state === 'open' || own?.state === 'accepted') return own.made ?? own.id
          throw new Refused(`${given} is not an open suggestion of yours for a ${NOUN[as]}.`)
        }
        const found = await desk.byKey(tx, given)
        if (found?.kind !== as) throw new Refused(`${given} is not a ${NOUN[as]} in this project.`)
        return found.id
      }
      const all = async (given: readonly string[] | undefined, as: FactoryKind) => {
        const ids: string[] = []
        for (const one of new Set(given)) ids.push(await linked(one, as))
        return ids
      }
      let blueprint: { id: string; revision: number } | null = null
      if (wanted === 'workOrder' && input.blueprint) {
        const from = await desk.byKey(tx, input.blueprint)
        if (from?.kind !== 'blueprint') throw new Refused(`${input.blueprint} is not a blueprint in this project.`)
        const approval = await desk.approval(tx, from)
        if (!approval) throw new Refused(`${input.blueprint} is not approved yet, so no work order can be cut from it. Tell the person to read and approve it first.`)
        if (approval.edited) throw new Refused(`${approval.edited} was edited after revision ${approval.revision} of ${input.blueprint} was approved, so the text you see is not the approved one and no work order can be cut from it. Tell the person to approve ${input.blueprint} again first.`)
        blueprint = { id: from.id, revision: approval.revision }
      }
      const record: SuggestedRecord = {
        title: input.title, body, criteria: criteriaSchema.parse((input.criteria ?? []).map((text, i) => ({ id: `c${i + 1}`, text }))),
        ...(wanted !== 'workOrder' && { section: input.section ?? 'features', parent: input.parent ? await linked(input.parent, wanted) : null }),
        ...(wanted === 'blueprint' && { requirements: await all(input.requirements, 'requirement') }),
        ...(blueprint && { blueprint: blueprint.id, blueprintRevision: blueprint.revision, outOfScope: input.out_of_scope ?? '', blockedBy: await all(input.blocked_by, 'workOrder') }),
      }
      const { id } = await desk.suggestions.suggestRecord(tx, place, wanted, record, input.why, input.replaces ?? null)
      return `Suggested the ${NOUN[wanted]} “${input.title}”. Its id is ${id}. The person decides if it is made.`
    })
  },

  async take_back({ id }, desk) {
    if (!(await desk.change((tx, place) => desk.suggestions.takeBack(tx, place, id)))) throw new Refused(`${id} is not an open suggestion of yours.`)
    return 'Taken back.'
  },
}

const problemsOf = (error: z.ZodError) => error.issues.slice(0, 5).map(issue => `${issue.path.join('.') || 'input'}: ${issue.message}`).join('\n')

async function use<N extends ToolName>(name: N, given: unknown, desk: ToolDesk): Promise<string> {
  const args = SHAPES[name].parse(given) as Args<N>
  return TOOLS[name](args, desk)
}

export async function answerCall(call: ToolCall, desk: ToolDesk): Promise<object | null> {
  if (!call) return { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'This is not a JSON-RPC message.' } }
  const { id, method, params } = call
  const result = (value: object) => ({ jsonrpc: '2.0', id, result: value })
  if (method.startsWith('notifications/')) return null
  if (method === 'initialize') {
    const asked = String(params['protocolVersion'])
    return result({ protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0], capabilities: { tools: {} }, serverInfo: { name: 'legan', version: '1' } })
  }
  if (method === 'ping') return result({})
  if (method === 'tools/list') return result({ tools: LISTED })
  if (method !== 'tools/call') return { jsonrpc: '2.0', id, error: { code: -32601, message: `${method.slice(0, 60)} is not available here.` } }
  const name = names.find(one => one === params['name'])
  const said = (text: string, isError: boolean) => result({ content: [{ type: 'text', text }], ...(isError && { isError }) })
  if (!name) return said('There is no such tool.', true)
  try {
    return said(await use(name, params['arguments'] ?? {}, desk), false)
  } catch (error) {
    if (error instanceof Refused) return said(error.message, true)
    if (error instanceof z.ZodError) return said(problemsOf(error), true)
    if (error instanceof HttpError && error.status !== 401 && error.status < 500) return said(error.message, true)
    throw error
  }
}

