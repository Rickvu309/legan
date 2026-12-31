import { z } from 'zod'
import { tool, ToolRefused, type Tool, type Tx } from '../../platform/index.ts'
import type { Block, CaseCheck, Criterion, FactoryKind, FactoryRecordKind, FactorySuggestion, KnownCases, SuggestedRecord } from '../../../../shared/index.ts'
import type { DocumentsHandle } from '../documents/index.ts'
import { criteria as criteriaSchema, longText, title } from './content.ts'
import { PROOFS } from './caseLinks.ts'
import { wordsOf, type copiedFrom } from './caseWords.ts'
import { firstPart } from './firstPart.ts'
import { NOUN, withOpen, type OpenRecord, type Place, type Suggestions } from './suggestions.ts'

export type ToolDesk = {
  change<T>(make: (tx: Tx, place: Place) => Promise<T>): Promise<T>
  suggestions: Suggestions
  documents: { markdown(body: Block[]): Promise<string>; blocks(text: string, previous: Block[]): ReturnType<DocumentsHandle['blocks']> }
  find(tx: Tx, words: string, kind: FactoryRecordKind | null): Promise<string>
  byKey(tx: Tx, key: string): Promise<OpenRecord | null>
  show(tx: Tx, record: OpenRecord): Promise<() => Promise<string>>
  version(tx: Tx, record: OpenRecord): Promise<string>
  uncovered(tx: Tx, requirement: OpenRecord): Promise<string>
  tests(tx: Tx, texts: readonly string[]): Promise<{ known: KnownCases | null; copied: ReturnType<typeof copiedFrom> }>
  approval(tx: Tx, blueprint: OpenRecord): Promise<{ revision: number; edited: string | null } | null>
}

const KIND = { requirement: 'requirement', blueprint: 'blueprint', work_order: 'workOrder', test_case: 'testCase' } as const
const READ_KIND = { ...KIND, test_run: 'testRun', feedback: 'feedback', theme: 'theme' } as const
const kind = z.enum(['requirement', 'blueprint', 'work_order', 'test_case'])
const readKind = z.enum(['requirement', 'blueprint', 'work_order', 'test_case', 'test_run', 'feedback', 'theme'])
const key = z.string().min(1).max(40)
const markdown = z.string().max(200_000)
const why = z.string().trim().min(1).max(1000).describe('One sentence for the person on why, in the language of their newest message.')
const criteria = z.array(z.string().trim().min(1).max(2000)).max(100)
const filled = z.string().trim().min(1).max(5000)

const FORMAT = 'Markdown: #, ## and ### headings, paragraphs, one-level lists, - [ ] tasks, > quotes, tables, code fences, bold, italic and links. A line with only [Picture: what it shows] is a picture of the person, and [Picture 2: what it shows] is a second one with the same words: keep, move or remove that line, with its number, but you can’t add one. No other images. Don’t repeat the title as a heading.'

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
    text: markdown.describe(`${FORMAT} For a test case: one or two sentences on why it is worth testing, or empty.`),
    criteria: criteria.optional().describe('Acceptance criteria of a requirement or a work order. For a work order, copy each criterion of its requirements that it meets word for word.'),
    section: z.enum(['overview', 'features', 'containers', 'components']).optional().describe('Where it goes in the list. A requirement: overview for what is true of the whole product, or features. A blueprint: containers, components or features. Features when left out.'),
    parent: key.optional().describe('The key of a requirement or blueprint of the same kind to put it under, or the id of one you suggested.'),
    requirements: z.array(key).max(50).optional().describe('For a blueprint: the keys of the requirements it answers, or the ids of requirements you suggested.'),
    blueprint: key.optional().describe('For a work order: the key of the approved blueprint it is cut from.'),
    out_of_scope: longText.optional().describe('For a work order: what it leaves out.'),
    blocked_by: z.array(key).max(20).optional().describe('For a work order: the keys of work orders, or the ids of ones you suggested, that must be done first.'),
    checks: z.array(z.strictObject({ requirement: key, criterion: z.string().trim().min(1).max(2000).describe('The criterion, word for word, without its number.') })).min(1).max(2).optional()
      .describe('For a test case: the acceptance criterion it checks, or two that it checks together.'),
    proof: z.enum(PROOFS).optional().describe('For a test case, what shows the result: command for a command that ends well only when the case holds, picture for a screenshot, person for what only a person can judge.'),
    before: longText.optional().describe('For a test case: the accounts, data and settings a tester needs first.'),
    steps: z.array(z.strictObject({ action: filled.describe('Exactly what to do.'), expected: filled.describe('What should happen, so that anyone sees at once if it did.') })).min(1).max(50).optional().describe('For a test case: every step with its expected result.'),
    replaces: key.optional().describe('The id of an open suggestion of yours to replace with this.'),
    why,
  }),
  take_back: z.strictObject({ id: key.describe('The id of a suggestion you made that is still open.') }),
  change_record: z.strictObject({ id: key }),
}

type ToolName = keyof typeof SHAPES

const ABOUT: Record<ToolName, string> = {
  read_record: 'Read one record of this project: a requirement, blueprint, work order, test case, feedback or theme, with its text, criteria and links.',
  find_records: 'Find records of this project by words.',
  suggest_text: 'Suggest changes to the text, title or criteria of a requirement or blueprint. The person sees each changed paragraph and accepts or rejects it. Calling it again for the same record replaces your open suggestions there.',
  suggest_record: 'Suggest a new requirement, blueprint, work order or test case. It is made only when the person accepts it. Returns an id you can use in requirements, blocked_by and replaces.',
  take_back: 'Take back one of your own open suggestions.',
  change_record: 'Change a record.',
}

const names = Object.keys(SHAPES) as ToolName[]
export const toolNames: readonly string[] = names.map(name => `mcp__legan__${name}`)

const readOnly = new Set<ToolName>(['read_record', 'find_records'])

const missing = (wanted: string) => new ToolRefused(`${wanted} is not in this project. Use find_records to see what is.`)

function edited(text: string, edits: readonly { find: string; replace: string }[]): string {
  return edits.reduce((now, { find, replace }) => {
    const parts = now.split(find)
    const quoted = `“${find.length > 80 ? `${firstPart(find, 80)}…` : find}”`
    if (parts.length === 1) throw new ToolRefused(`${quoted} is not in the text. Copy it exactly as read_record gives it.`)
    if (parts.length > 2) throw new ToolRefused(`${quoted} occurs ${parts.length - 1} times. Add more of the text around it.`)
    return parts.join(replace)
  }, text)
}

async function blocksOf(desk: ToolDesk, text: string, previous: Block[]): Promise<Block[]> {
  const read = await desk.documents.blocks(text, previous)
  if (!read.ok) throw new ToolRefused(`The text can’t be read: ${read.problems.join(' ')}`)
  if (read.body.length > 2000) throw new ToolRefused('The text has more than 2000 paragraphs. Suggest less at once.')
  return read.body
}

const plainWords = (text: string) => text.trim().replace(/\s+/g, ' ')

function criterionIn({ key: from, criteria: listed }: OpenRecord, wanted: string): Criterion {
  const found = listed.find(one => plainWords(one.text) === plainWords(wanted))
  if (!found) throw new ToolRefused(`“${wanted}” is not a criterion of ${from} that the person has. Copy one word for word from read_record. One that you suggested has to be accepted first.`)
  return found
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
    if (edits && text !== undefined) throw new ToolRefused('Give either edits or text, not both.')
    if (!edits && text === undefined && !list && !name) throw new ToolRefused('Give edits, text, criteria or a title.')
    const current = async (tx: Tx, place: Place) => {
      const record = await desk.byKey(tx, wanted)
      if (!record) throw missing(wanted)
      const { kind: found } = record
      if (found !== 'requirement' && found !== 'blueprint' && found !== 'workOrder') throw new ToolRefused(`You can’t suggest changes to a ${NOUN[found]}. Tell the person what to change in your reply.`)
      if (found === 'workOrder') throw new ToolRefused('You can suggest new work orders, but not changes to one that exists. Tell the person what to change in your reply.')
      if (record.archived) throw new ToolRefused(`${wanted} is archived, so it can’t change.`)
      if (list && record.kind === 'blueprint') throw new ToolRefused('A blueprint has no acceptance criteria. They belong to its requirements.')
      if ((await desk.version(tx, record)) !== version) throw new ToolRefused(`${wanted} changed since you read it. Read it again with read_record, then suggest against the newest text.`)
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
    if (wanted === 'workOrder' && !input.blueprint) throw new ToolRefused('A work order is cut from an approved blueprint. Give its key.')
    if (wanted === 'testCase') {
      if (!input.checks) throw new ToolRefused('Say in checks which acceptance criterion of which requirement this test case checks.')
      if (!input.steps) throw new ToolRefused('A test case needs steps, each with what to do and what should happen.')
      if (!input.proof) throw new ToolRefused('Say in proof what shows the result: command, picture or person.')
    } else if (input.checks || input.steps || input.proof || input.before) throw new ToolRefused('Only a test case has checks, proof, before and steps.')
    if (wanted === 'blueprint' && input.criteria) throw new ToolRefused('A blueprint has no acceptance criteria. They belong to its requirements.')
    const body = await blocksOf(desk, input.text, [])
    return desk.change(async (tx, place) => {
      const linked = async (given: string, as: FactoryKind): Promise<string> => {
        if (given.startsWith('sug_')) {
          const own = (await desk.suggestions.mine(tx, place)).find(item => item.id === given && item.kind === as && !item.of)
          if (own?.state === 'open' || own?.state === 'accepted') return own.made ?? own.id
          throw new ToolRefused(`${given} is not an open suggestion of yours for a ${NOUN[as]}.`)
        }
        const found = await desk.byKey(tx, given)
        if (found?.kind !== as) throw new ToolRefused(`${given} is not a ${NOUN[as]} in this project.`)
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
        if (from?.kind !== 'blueprint') throw new ToolRefused(`${input.blueprint} is not a blueprint in this project.`)
        const approval = await desk.approval(tx, from)
        if (!approval) throw new ToolRefused(`${input.blueprint} is not approved yet, so no work order can be cut from it. Tell the person to read and approve it first.`)
        if (approval.edited) throw new ToolRefused(`${approval.edited} was edited after revision ${approval.revision} of ${input.blueprint} was approved, so the text you see is not the approved one and no work order can be cut from it. Tell the person to approve ${input.blueprint} again first.`)
        blueprint = { id: from.id, revision: approval.revision }
      }
      const checked: { requirement: OpenRecord; check: CaseCheck }[] = []
      for (const { requirement: from, criterion } of (wanted === 'testCase' && input.checks) || []) {
        const requirement = await desk.byKey(tx, from)
        if (requirement?.kind !== 'requirement') throw new ToolRefused(`${from} is not a requirement in this project. A test case checks a requirement that exists, not one you suggested.`)
        const { id, text } = criterionIn(requirement, criterion)
        if (checked.some(one => one.check.requirement === requirement.id && one.check.criterion === id)) throw new ToolRefused('The two criteria are the same one. Name it once, or name another one.')
        checked.push({ requirement, check: { requirement: requirement.id, criterion: id, text } })
      }
      if (wanted === 'testCase') {
        const steps = (input.steps ?? []).map((step, i) => ({ id: `s${i + 1}`, ...step }))
        const record: SuggestedRecord = { title: input.title, body, criteria: [], checks: checked.map(one => one.check), ...(input.proof && { proof: input.proof }), preconditions: input.before?.trim() ?? '', steps }
        const { id } = await desk.suggestions.suggestRecord(tx, place, wanted, record, input.why, input.replaces ?? null)
        const left: string[] = []
        for (const requirement of new Map(checked.map(one => [one.requirement.id, one.requirement])).values()) left.push(await desk.uncovered(tx, requirement))
        return [`Suggested the test case “${input.title}”. Its id is ${id}. The person decides if it is made.`, ...left].join('\n\n')
      }
      const record: SuggestedRecord = {
        title: input.title, body, criteria: criteriaSchema.parse((input.criteria ?? []).map((text, i) => ({ id: `c${i + 1}`, text }))),
        ...(wanted !== 'workOrder' && { section: input.section ?? 'features', parent: input.parent ? await linked(input.parent, wanted) : null }),
        ...(wanted === 'blueprint' && { requirements: await all(input.requirements, 'requirement') }),
        ...(blueprint && { blueprint: blueprint.id, blueprintRevision: blueprint.revision, outOfScope: input.out_of_scope ?? '', blockedBy: await all(input.blocked_by, 'workOrder') }),
      }
      const tests = wanted === 'workOrder' ? await desk.tests(tx, [input.text, wordsOf(record)]) : null
      if (tests?.copied) throw new ToolRefused(`This repeats ${tests.copied.name}, word for word: “${tests.copied.words}” Whoever builds the work must not learn how it is tested. Describe what the product should do, not the test.`)
      const { id } = await desk.suggestions.suggestRecord(tx, place, wanted, record, input.why, input.replaces ?? null, tests?.known)
      return `Suggested the ${NOUN[wanted]} “${input.title}”. Its id is ${id}. The person decides if it is made.`
    })
  },

  async change_record() {
    return 'changed'
  },
  async take_back({ id }, desk) {
    if (!(await desk.change((tx, place) => desk.suggestions.takeBack(tx, place, id)))) throw new ToolRefused(`${id} is not an open suggestion of yours.`)
    return 'Taken back.'
  },
}

const offered = <N extends ToolName>(name: N, desk: () => ToolDesk): Tool =>
  tool(name, ABOUT[name], { reads: readOnly.has(name), input: SHAPES[name], use: (args: Args<N>) => TOOLS[name](args, desk()) })

export const toolsFor = (desk: () => ToolDesk): readonly Tool[] => names.map(name => offered(name, desk))
