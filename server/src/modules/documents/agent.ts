import { buffer } from 'node:stream/consumers'
import { HttpError, parseId, type AccountId, type FileId, type MachineId, type OutboxMessage, type Platform, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import { nfc } from '../../platform/whole.ts'
import type { ProposedIssue, SourcePick, VersionChecks } from '../../../../shared/index.ts'
import { asksForDeck, type DecksHandle } from '../decks/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { Agent, PromptRules, PromptRulesRun, RunFile, RunSettled, RunsHandle, RunView } from '../runs/index.ts'
import { ACTIVITY_COLLECTION, WORKSPACE_LIMITS, type ActivityEntry, type Issue, type WorkspaceHandle } from '../workspace/index.ts'
import { CHECKS_FILE_BYTES, readChecks } from './checks.ts'
import { ConvertError, messageDeadline, readReport, writeReport, type ConvertTurn } from './convert.ts'
import { copiesIn, keepCopy } from './copies.ts'
import { deckFromJson, deckToJson } from './deckJson.ts'
import { DECK_NAME_ONLY, DECK_NAME_PLACE, deckCheckRules, nameRule, newDeckRules, toolDeckRules, openDeckRules, closedDeckRules } from './deckRules.ts'
import { BUSY, LOST, OVER_LIMIT, TIMEOUT } from './files.ts'
import { CONVERT_TURNS } from './limits.ts'
import { GIVEN_FOLDER, GIVEN_TO_READ, SLIDES_PDF_RULE, givenFileRules, givenRows, givesText, joinedIn, keepGiven, markJoined, narrowGiven, toReadRules, unchangedLine, type GivenRow } from './given.ts'
import { LIMITS, problem, type DocumentBody, type Problem } from './model.ts'
import { AGENT, DOCUMENTS_COLLECTION, docState, notFound, type DocState, type Store } from './store.ts'
import type { Behind } from './origins.ts'
import { writeReportChart } from './reportChart.ts'
import { documentScope, type Scope } from './visibility.ts'
import { readProposals } from './proposals.ts'
import type { MadeFile, PageCheck } from './pages.ts'
import { TEMPLATE_FILE, chosenTemplate, templateChoices, templateFacts, titleBesideTemplate, toolTemplateRules, type ChosenTemplate, type KnownValues } from './templates.ts'
import { templateIdOf, toolOf, toolRules, type Tool } from './tools.ts'
import { VERSIONS_COLLECTION, contentHash, strongerMark, versionRecordId, type DocumentKind, type VersionContent, type VersionSummary } from './versions.ts'
import { noun, quote } from './words.ts'

export const SETTLED_TOPIC = 'runs.settled.documents'

export const needsConverter = ({ converts }: { converts?: boolean }): readonly 'converter'[] => (converts === false ? [] : ['converter'])

const BUSY_AGAIN_MS = 5_000
const BUSY_ATTEMPTS = 40
const LOST_ATTEMPTS = 4

type Tried = Pick<OutboxMessage, 'attempt' | 'waits'>
type EndedRun = RunView & Tried & { until: number }

const unfinished = (run: RunView): string => (run.unchecked ? ` ${UNCHECKED}` : '')

type Slot = 'first' | 'second' | 'draft' | 'draftDeck' | 'unchanged' | `given${number}`

const SLOT_SUFFIX: Readonly<Partial<Record<Slot, string>>> = { first: '', second: '-new', draft: '-draft', draftDeck: '-draft-deck' }
const suffixOf = (slot: Slot): string => SLOT_SUFFIX[slot] ?? `-${slot}`
const outcomeActivityId = (runId: string, slot: Slot = 'first') => `act-${runId}-document${suffixOf(slot)}`

export type AgentResult = { document: string | null; version: number | null; applied: boolean; file: string | null; checks: VersionChecks | null; why?: string }
export type AgentOutcome = { document: string | null; applied: boolean; results: AgentResult[]; noDocument?: true; unchanged?: string }

const CONTENT_BUDGET = WORKSPACE_LIMITS.recordBytes - 100_000

export const FILE_FOR: Readonly<Record<DocumentKind, string>> = { document: 'report.md', deck: 'deck.json' }

export const READ_BACK_FILES: readonly string[] = [FILE_FOR.document, FILE_FOR.deck, TEMPLATE_FILE]

export const REFERENCE_LIMIT = 5
export const REFERENCE_FOLDER = 'reference'
const REFERENCES_NOT_WRITTEN = 2
const REFERENCE_BYTES = LIMITS.deckJsonBytes
const READ_BACK_BYTES: Readonly<Record<DocumentKind, number>> = { document: LIMITS.markdownBytes, deck: LIMITS.deckJsonBytes }
const EXTENSION: Readonly<Record<DocumentKind, string>> = { document: '.md', deck: '.json' }

const otherKind = (kind: DocumentKind): DocumentKind => (kind === 'deck' ? 'document' : 'deck')

const CHART_FORMAT = [
  '- A chart, only when at least three numbers belong together, over time or by group, and the text says something about them. Write it as a block of its own between paragraphs, not inside a list, a quote or a table, in exactly this form:',
  writeReportChart({ kind: 'column', categories: ['Q1', 'Q2', 'Q3'], series: [{ name: 'Revenue (bn VND)', values: [12, 15.5, 14] }] }),
  '- Use exactly these keys and valid JSON. In a chart, "kind" is "column", "bar" or "line": a line for a change over time, bars for long names, columns for the rest. Each series has one value for each category: a plain number without quotes, units or thousands separators, or null where the value is missing. Each category and series name is one line of plain text. The unit stands in the name of the series, and one chart holds one unit.',
  '- Every number in a chart comes from the files or from the person, or is worked out from them. Never make one up. Put one line with the source under each chart, in the language of the document. Use at most three charts, with at most four series in a chart, and do not repeat the numbers of a chart in a table: Legan shows them with it.',
  '- The person sees a chart with numbers they can edit. In your reply, call it the chart, and never mention the block or its name. In Word and PDF, the chart is a table with its numbers, so never promise a picture of it there.',
]

const REPORT_FORMAT = [
  '- Headings with #, ## and ### only. Paragraphs separated by a blank line.',
  '- Lists with - or 1. on one level only. Tasks with - [ ] and - [x]. Quotes with >. A callout is a quote that starts with [!NOTE] on its own line.',
  '- Tables in GitHub form, with a header row. Code in ``` fences.',
  ...CHART_FORMAT,
  '- **bold**, *italic*, ~~struck~~, <u>underlined</u>, `code` and [links](https://example.com). Use <br> for a line break inside a paragraph.',
  '- A paragraph that holds only [REF](legan:issue/REF) or [REF](legan:doc/REF) links a work item or a document. Keep these as they are.',
]

const TITLE_RULE = '- Start report.md with one line, “# ” and the document’s title: the name the person gave it, else a few words that say what it is about. Legan names the document with it and takes the line out of the text. So write it also when they say exactly what the text may hold.'

const PICTURE_RULE = '- A line that holds only ![what it shows](picture:ID) is a picture the person added. Keep that line as it is, or move or remove the whole line. You can’t add a picture or change its ID.'

const REPORT_RULES = [
  'The document is the file report.md in this folder. Edit that file in place and save it as Markdown. When you finish, Legan reads report.md back and it becomes the whole document, so keep every part that should stay.',
  'Make only the change the person asks for. Keep every other part as it is, word for word, including text the person wrote; never drop or reword a paragraph they did not ask you to change.',
  'Write it this way:',
  ...REPORT_FORMAT,
  PICTURE_RULE,
  '- Other images and horizontal rules are dropped. Write no other copy of the document; only report.md is read.',
].join('\n')

const CHECK_FILE = '.legan-check.md'

const UNCHECKED = 'Legan did not finish checking it against your files.'

const checkRules = (open: 'reply' | 'list' = 'reply'): string => [
  'Check a report before you finish, when you wrote it new or rewrote it as a whole and it draws on files in this folder. Skip the check for an answer, a small change, slides, or a report with no files behind it.',
  `- First make report.md complete, so that it could go out as it is. Then, before you check anything, write ${CHECK_FILE} with one line: the reply the person should get if the check is cut short, in the language of their request. It says what the report is and that its check against their files did not finish. From then on report.md must stay a complete report. The person never sees ${CHECK_FILE}; do not mention it.`,
  '- Read the source files and report.md again and compare them. Look for these: a figure, in the text, a table or a chart, or a date, name or quote that differs from the files. A conclusion the numbers do not support: recompute each one you derived, and ask what a condition, a balance or a right in the files does to it. Two places that contradict each other. A comparison that leaves out a case the report itself lists. A claim from outside the files with no link to its source. Your own suggestion written as if the files had decided it. A goal, benchmark or reason in the files that would change the reader’s decision and is missing.',
  '- Correct each mistake in report.md with small edits. An edit may correct, soften or remove a claim, or add something the files say. It never adds a fact the files do not give, not even one you are sure of, such as a date, a figure, a name or a law. Leave the rest as it is and keep to the length asked for. Take two minutes at most.',
  ...(open === 'list'
    ? ['- If something is missing that the files do not give, it is a point in the list of points to check, not a line in the report or in your reply.', '- Then give your normal reply about the report.']
    : ['- If something seems missing that the files do not give, say so in your reply to the person, not in the report.', '- Then give your normal reply about the report. Mention the check only if it changed or missed something the person should know.']),
].join('\n')

const DECK_FORMAT = [
  'The file is { "slides": [ ... ] }. Each slide has "layout" and may have "id", "title", "body", "notes" (speaker notes) and "source".',
  '- "layout" is one of "title", "action", "chart", "twoColumn", "table", "section".',
  '- A "chart" slide needs "chart": { "label": "Revenue", "unit": "bn VND", "series": [{ "label": "Q1", "value": 12 }] } with at least one point.',
  '- A "twoColumn" slide needs "columns": [{ "heading": "...", "text": "..." }, { "heading": "...", "text": "..." }], exactly two.',
  '- A "table" slide needs "table": { "columns": ["Heading", ...], "rows": [["cell", ...]] }, each row as wide as the headings.',
]

const DECK_RULES = [
  'The slide deck is the file deck.json in this folder. Edit that file in place and keep it valid JSON. When you finish, Legan reads deck.json back and it becomes the whole deck, so keep every slide that should stay.',
  'Make only the change the person asks for. Keep every other slide and field as it is, word for word; never drop or reword a slide they did not ask you to change.',
  ...DECK_FORMAT,
  `- Keep the "id" of a slide you change or move. Leave "id" out for a new slide. At most ${LIMITS.slides} slides.`,
  '- Write no other copy of the deck; only deck.json is read.',
].join('\n')

function formatRules(kind: DocumentKind): string[] {
  return kind === 'deck'
    ? ['Write deck.json as valid JSON, this way:', ...DECK_FORMAT, `- At most ${LIMITS.slides} slides.`]
    : ['Write report.md as Markdown, this way:', ...REPORT_FORMAT, '- Images and horizontal rules are dropped.']
}

const PDF_RULES: Readonly<Record<DocumentKind, string>> = {
  document: `If the person wants the document as a PDF, save only ${FILE_FOR.document} and make no PDF of it yourself: Legan makes the PDF from the document. Do not write about that PDF in your reply: not that it is attached or missing, and not how to get one.`,
  deck: SLIDES_PDF_RULE,
}
const NO_PDF_OF_SLIDES = 'Make no PDF of slides either, and do not promise one.'
const OTHER_PDF = 'A PDF of something else, such as a filled form, is a file like any other: save it.'

function newResultRules(forIssue: boolean): string {
  const document = forIssue ? 'the work item’s document' : 'a document the person can open and edit in Legan'
  const deck = forIssue ? 'the work item’s slide deck' : 'a slide deck the person can open and edit in Legan'
  return [
    `If the person asks for a written document, such as a report, memo, plan or letter, save it as report.md in this folder: Legan turns report.md into ${document}. If they ask for slides, save them as deck.json in this folder: Legan turns deck.json into ${deck}. Save at most one of the two, and neither when they ask for something else, such as an answer about a file. Any other file you save is sent as it is.`,
    'Write report.md as Markdown, this way:',
    TITLE_RULE,
    ...REPORT_FORMAT,
    '- Images and horizontal rules are dropped.',
    'Write deck.json as valid JSON, this way:',
    ...DECK_FORMAT,
    `- At most ${LIMITS.slides} slides.`,
    'In your reply, call the result the document or the slides, never report.md or deck.json: the person sees it in Legan, not as a file.',
    PDF_RULES.document,
    NO_PDF_OF_SLIDES,
    OTHER_PDF,
  ].join('\n')
}

export function agentInstructions(kind: DocumentKind): string {
  return kind === 'deck' ? DECK_RULES : REPORT_RULES
}

export type AskInput = {
  requestId: string
  sessionId: string
  message: string
  pick?: SourcePick | null
  agent?: Agent
  knows?: (agent: unknown) => boolean
  model?: string | null
  machineId?: MachineId | null
  issueId?: string | null
  startedBy: AccountId
}

type AskedRow = { run_id: string; document_id: string; kind: DocumentKind; base_rev: string; base_sha256: string | null }

function unchanged(base: Pick<AskedRow, 'base_rev' | 'base_sha256'> | null, doc: DocState): boolean | null {
  if (!base) return null
  return base.base_sha256 === null ? Number(base.base_rev) === doc.rev : base.base_sha256 === contentHash(doc.content)
}

type Outcome =
  | { outcome: 'applied'; document: string; version: number }
  | { outcome: 'not_applied'; document: string; version: number }
  | { outcome: 'created'; document: string; version: number }
  | { outcome: 'invalid'; document: string | null; problems: string[] }
  | { outcome: 'ignored'; why: string }

const NOT_TAKEN = { outcome: 'ignored', why: 'other_kind' } as const
const SAME = { outcome: 'ignored', why: 'same' } as const
const READ_ONLY = { outcome: 'ignored', why: 'read_only' } as const
const DROPPED = { outcome: 'ignored', why: 'deleted' } as const
const wasDropped = (result: Outcome | null): boolean => result?.outcome === 'ignored' && result.why === DROPPED.why

type Handed = { kind: DocumentKind; document_id: string; creates: DocumentKind | null }

const madeByRun = ({ document_id }: Handed, runId: string): boolean => document_id === `doc-${runId}` || document_id === `deck-${runId}`

function notTaken(run: RunView, handed: Handed | null): DocumentKind | null {
  if (!handed || handed.creates || madeByRun(handed, run.id)) return null
  const other = otherKind(handed.kind)
  return rootFile(run, FILE_FOR[other]) ? other : null
}

const called = (kind: DocumentKind) => (kind === 'deck' ? 'the slides' : 'the document')

type Holder = 'request' | 'issue' | 'session'

const HOLDER: Readonly<Record<Holder, string>> = { request: 'This request is about', issue: 'This work item already has', session: 'This conversation already has' }

function existingRules(holder: Holder, kind: DocumentKind, title: string): string {
  const name = FILE_FOR[kind]
  return [
    `${HOLDER[holder]} the ${noun(kind)} ${quote(title)}, and it is the file ${name} in this folder. If the person asks for a change to it, or for a new or updated ${noun(kind)}, edit ${name} in place: Legan turns it into the next version of ${quote(title)}. If they ask for something else, leave ${name} as it is.`,
    kind === 'document' && `Its title ${quote(title)} is kept apart: report.md holds only the body, so do not add the title as a heading and do not mention that it is not there.`,
    kind === 'deck' ? `${nameRule(title, name, DECK_NAME_PLACE)} ${DECK_NAME_ONLY}` : nameRule(title, name, 'at the top of the document'),
    `In your reply, call it ${kind === 'deck' ? 'the slides' : 'the document'}, never ${name}: the person sees it in Legan as a ${noun(kind)} they can open and edit, not as a file.`,
    `Earlier versions of ${called(kind)} are not in this folder. If the person asks for one back, do not try to rebuild it in ${name}, do not write it again from memory, and tell them that they can restore it in Legan, from Version history in Document options.`,
    PDF_RULES[kind],
    OTHER_PDF,
    agentInstructions(kind),
  ].filter(Boolean).join('\n')
}

function createRules(kind: DocumentKind, target: DocState): string {
  const name = FILE_FOR[kind]
  const asked = kind === 'deck' ? 'slides' : 'a written document, such as a report, memo, plan or letter'
  return [
    `This work item has no ${noun(kind)} yet. If the person asks for ${asked}, save ${kind === 'deck' ? 'them' : 'it'} as ${name} in this folder: Legan turns ${name} into a new ${noun(kind)} in this work item, and ${quote(target.title)} stays as it is unless you also change ${FILE_FOR[target.kind]}. Save at most one new ${noun(kind)}, and none when they ask for something else.`,
    ...formatRules(kind),
    ...(kind === 'document' ? [TITLE_RULE] : []),
    `In your reply, call it ${called(kind)}, never ${name}.`,
    PDF_RULES[kind],
  ].join('\n')
}

type Reference = { doc: DocState; path: string }

function givenRules(given: readonly Reference[]): string {
  const named = given.map(r => `${r.path} is the ${noun(r.doc.kind)} ${quote(r.doc.title)}`).join('; ')
  return `The folder ${REFERENCE_FOLDER}/ holds the other documents of this work item, to read and not to edit: ${named}. Legan never reads them back, so a change there is lost.`
}

function toolResultRules(kind: DocumentKind): string {
  const name = FILE_FOR[kind]
  return [
    `Save the ${noun(kind)} as ${name} in this folder: Legan turns ${name} into a new ${noun(kind)}. Save no other version of it.`,
    ...formatRules(kind),
    `In your reply, call it ${called(kind)}, never ${name}.`,
  ].join('\n')
}

function referenceRules(target: DocState, given: readonly Reference[], left: number, others: readonly DocState[], creates: DocumentKind | null, alone: boolean): string | null {
  const lines: string[] = []
  if (given.length) lines.push(givenRules(given))
  if (left) lines.push(`${left} older ${left === 1 ? 'document' : 'documents'} of this work item ${left === 1 ? 'was' : 'were'} left out of ${REFERENCE_FOLDER}/ to keep the folder small.`)
  if (others.length) lines.push(`Only ${quote(target.title)}${alone ? '' : ` and the files in ${GIVEN_FOLDER}/`} can be changed in this turn. If the person asks for a change to another document of this work item, change nothing and tell them to open its tab in Legan and ask there.`)
  const taken = otherKind(target.kind)
  if (creates === null && others.some(d => d.kind === taken)) lines.push(`Do not save ${FILE_FOR[taken]}: this work item already has a ${noun(taken)}, so Legan makes no second one.`)
  return lines.length ? lines.join('\n') : null
}

const leftOutRules = (left: number): string => `${left === 1 ? 'One document here is private and was' : `${left} documents here are private and were`} left out. Don’t guess what ${left === 1 ? 'it says' : 'they say'}.`
const leftOutNote = (left: number): string => `Legan left out ${left === 1 ? 'a private document' : `${left} private documents`}. To work on ${left === 1 ? 'it, ask on its' : 'one, ask on that document’s'} own page.`
const LEFT_OUT = /^Legan left out (?:a private document|\d+ private documents)\. To work on .+ own page\.$/

export const toldOutside = (text: string): string => text.split('\n\n').filter(part => !LEFT_OUT.test(part)).join('\n\n')

const WINDOWS_KEEPS = /^(?:con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i

function referencePath(folder: string, title: string, kind: DocumentKind, taken: Set<string>): string {
  const clean = nfc(title).replace(/[\p{Cc}\\/<>:"|?*]/gu, '').replace(/^[.\s]+|(?<![.\s])[.\s]+$/g, '').slice(0, 80).replace(/[\uD800-\uDBFF]$/, '').trim() || 'Untitled'
  const stem = WINDOWS_KEEPS.test(clean) ? `_${clean}` : clean
  for (let n = 1; ; n++) {
    const path = `${folder}/${n === 1 ? stem : `${stem} (${n})`}${EXTENSION[kind]}`
    if (!taken.has(path.toLocaleLowerCase())) {
      taken.add(path.toLocaleLowerCase())
      return path
    }
  }
}

function rootFile(run: RunView, name: string) {
  return run.files.find(f => f.path === name) ?? null
}

const nameOf = (path: string): string => path.split('/').at(-1) ?? path

function attachOf(run: RunView, name: string) {
  const file = rootFile(run, name)
  return file ? [{ fileId: file.fileId, path: file.path, name: nameOf(name) }] : []
}

function dropped<F extends { fileId: string; name: string }>(run: RunView, kind: DocumentKind, files: readonly F[], earlier: readonly F[]): { text: string; attach: F[] } {
  const finished = run.state === 'done'
  const drafts = earlier.filter(draft => !files.some(({ fileId }) => fileId === draft.fileId))
  const attached = files.length && drafts.length ? ' The file and its earlier draft are attached.' : files.length || drafts.length ? ` The ${finished && files.length ? 'file' : 'draft'} is attached.` : ''
  return {
    text: `${finished ? `Legan finished, but the ${noun(kind)} was deleted while it worked` : `The ${noun(kind)} was deleted while Legan worked`}, so its changes were not applied.${attached}`,
    attach: [...files, ...drafts.map(draft => (files.length ? { ...draft, name: `draft of ${draft.name}` } : draft))],
  }
}

const folded = (text: string) => text.trim().toLocaleLowerCase()

function withoutTitle(content: VersionContent, title: string): VersionContent {
  if (!('body' in content)) return content
  const [lead, ...rest] = content.body
  return lead?.type === 'h' && lead.level === 1 && folded(lead.text) === folded(title) ? { body: rest } : content
}

function firstTitle(content: VersionContent): string {
  if ('design' in content) return ''
  if ('slides' in content) return content.slides.find(s => s.title.trim())?.title.trim() ?? ''
  for (const block of content.body) if (block.type === 'h' && block.text.trim()) return block.text.trim()
  return ''
}

export const fileText = async (content: Exclude<VersionContent, { design: unknown }>, turn: ConvertTurn): Promise<string> => ('slides' in content ? deckToJson({ slides: content.slides }) : writeReport(content.body, turn))

export function notOpened(error: unknown): unknown {
  if (!(error instanceof ConvertError)) return error
  if (error.reason === TIMEOUT) return new HttpError(503, 'document_open_timeout', 'It took too long to open this document. Try again. If it happens again, split it into two documents.')
  return error.reason === OVER_LIMIT
    ? new HttpError(422, 'document_over_limit', 'This document is too large for Legan to work on. Split it into two documents.')
    : new HttpError(503, 'document_not_ready', 'Legan could not open this document. Try again.')
}

const notWritten = (error: unknown): null => {
  if (error instanceof ConvertError) return null
  throw error
}

type Named = Pick<DocState, 'id' | 'title' | 'kind'>
type NameOf = (doc: Named) => string | null
type Words = string | { docs: readonly Named[]; say: (name: NameOf) => string }

const byTitle: NameOf = doc => quote(doc.title)
const inWords = (words: Words, name: NameOf): string => (typeof words === 'string' ? words : words.say(name))
const orA = (name: NameOf, doc: Named): string => name(doc) ?? `a ${noun(doc.kind)}`
const startsWith = (name: NameOf, doc: Named): string => name(doc) ?? `A ${noun(doc.kind)}`

const withFiles = (text: string, files: readonly unknown[]): string => (files.length ? `${text} The file is attached.` : text)

type Writes = Awaited<ReturnType<WorkspaceHandle['writesInto']>>
const GIVEN_FIELDS = ['kind', 'title', 'body', 'slides', 'design', 'outside', 'template', 'fields', 'guidelines']
const CLOSED_PLACE = { project: null, team: null, visibility: 'Only you' }

const COPIED = 'Legan saved the change in a copy only you can open. The original is unchanged.'

const editedMeanwhile = (doc: DocState) => (name: NameOf): string => `${startsWith(name, doc)} was edited while Legan worked`

const holdsNothing = (content: VersionContent): boolean =>
  'body' in content ? content.body.every(block => block.type !== 'table' && 'text' in block && !block.text.trim()) : 'slides' in content && !content.slides.length

const withoutDocument = (told: Record<string, unknown> | null | undefined, file: string | null): AgentResult => {
  const why = told?.['text']
  return { document: null, version: null, applied: false, file, checks: null, ...(typeof why === 'string' && { why }) }
}

const isFinished = ({ state, unchecked }: RunView): boolean => state === 'done' && !unchecked

const givenKey = (runId: string, { n }: Pick<GivenRow, 'n'>): string => `run:${runId}:given:${n}`
const givenDone = (runId: string): string => `run:${runId}:given`
const givenFile = (run: RunView, { path }: GivenRow) => (path === null ? null : run.files.find(file => nfc(file.path) === path) ?? null)

const startTurn = (account: AccountId): ConvertTurn => ({ line: 'starts', account, until: performance.now() + CONVERT_TURNS.atStartMs })

const RUN_TIME = 'run_'.length + 10
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const startOf = (runId: string): Date => new Date(Array.from(runId.slice('run_'.length, RUN_TIME)).reduce((time, digit) => time * 32 + CROCKFORD.indexOf(digit), 0))
export const startedAfter = (one: string, other: string): boolean => one.slice(0, RUN_TIME) > other.slice(0, RUN_TIME)

export type AgentWork = {
  outcome(accountId: AccountId, runId: string): Promise<AgentOutcome | null>
  handsText(accountId: AccountId, issueId: string, sessionId: string): Promise<boolean>
  ask(accountId: AccountId, documentId: string, input: AskInput): Promise<RunView>
  promptRules: PromptRules
  onSettled(message: OutboxMessage<RunSettled>): Promise<void>
}

export function createAgentWork(platform: Platform, store: Store, records: WorkspaceHandle, stored: FilesHandle, runs: RunsHandle, decks: DecksHandle, behindRun: Behind, known: (accountId: AccountId) => Promise<KnownValues>, pageCheck: PageCheck): AgentWork {
  const { db, clock, log } = platform

  const sharedIssue = async (accountId: AccountId, id: string | null): Promise<string | null> =>
    id && (await records.closedIssues(accountId, [id], { onlyKnown: true })).has(id) ? null : id

  const ask: AgentWork['ask'] = async (accountId, documentId, input) => {
    const doc = await store.read(accountId, documentId)
    if (!doc || !(await records.openTo({ workspace: accountId, person: input.startedBy }, [documentId])).has(documentId)) throw notFound()
    return runs.start(accountId, {
      requestId: input.requestId,
      sessionId: input.sessionId,
      issueId: input.issueId ?? (await sharedIssue(accountId, doc.issue)),
      documentId,
      message: input.message.trim(),
      chosen: 'by the person in the app',
      pick: input.pick ?? null,
      ...(input.knows && { knows: input.knows }),
      ...(input.agent && { agent: input.agent }),
      model: input.model ?? null,
      machineId: input.machineId ?? null,
      startedBy: input.startedBy,
    })
  }

  const asked = async (accountId: AccountId, run: RunView, documentId: string): Promise<AskedRow | null> => {
    const { rows } = await db.query<AskedRow>(
      `select run_id, document_id, kind, base_rev, base_sha256 from documents_runs
       where account_id = $1 and document_id = $2 and run_id = $3`,
      [accountId, documentId, run.id],
    )
    return rows[0] ?? null
  }

  const remembersBase = async (tx: Tx, accountId: AccountId, run: RunView, documentId: string, kind: DocumentKind, rev: number, content: VersionContent, fileId: string | null) => {
    await tx.query(
      `insert into documents_runs (account_id, run_id, session_id, document_id, kind, base_rev, base_sha256, file_id, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (account_id, run_id) do update set base_rev = excluded.base_rev, base_sha256 = excluded.base_sha256, created_at = excluded.created_at`,
      [accountId, run.id, run.sessionId, documentId, kind, rev, contentHash(content), fileId, clock.now()],
    )
  }

  type NotRead = { ok: false; problems: Problem[]; unread?: true }

  const readResult = async (accountId: AccountId, fileId: RunView['files'][number]['fileId'], kind: DocumentKind, previous: DocState | null, { attempt, waits, until }: Tried & { until: number }, name = FILE_FOR[kind]): Promise<{ ok: true; content: VersionContent } | NotRead> => {
    const opened = await stored.open(accountId, fileId)
    if (!opened) return { ok: false, problems: [problem(name, 'is gone from the file store')] }
    const cap = kind === 'deck' ? LIMITS.deckJsonBytes : LIMITS.markdownBytes
    if (opened.meta.size > cap) {
      opened.stream.destroy()
      return { ok: false, problems: [problem(name, `is larger than ${cap / 1_000_000} MB`)] }
    }
    const text = new TextDecoder().decode(await buffer(opened.stream))
    let content: VersionContent
    try {
      if (kind === 'deck') {
        const deck = deckFromJson(text, { given: previous && 'slides' in previous.content ? { slides: previous.content.slides } : undefined })
        if (!deck.ok) return deck
        content = { slides: deck.value.slides }
      } else {
        const before: DocumentBody = previous && 'body' in previous.content ? previous.content.body : []
        const body = await readReport(text, before, AGENT, { line: 'results', account: accountId, until })
        if (!body.ok) return body
        content = { body: body.value }
      }
    } catch (error) {
      if (error instanceof ConvertError && (error.reason === BUSY || error.reason === LOST)) {
        if (error.reason === BUSY ? waits + 1 >= BUSY_ATTEMPTS : attempt >= LOST_ATTEMPTS) return { ok: false, unread: true, problems: [problem(name, 'could not be read just now')] }
        throw error.reason === BUSY ? Object.assign(new Error(`${name} waits for its turn to be read`), { retryAfterMs: BUSY_AGAIN_MS }) : error
      }
      if (error instanceof ConvertError) return { ok: false, problems: [problem(name, error.reason === TIMEOUT ? 'took too long to read; make it shorter or simpler' : 'is too complex to read; make it shorter or simpler')] }
      throw error
    }
    if (Buffer.byteLength(JSON.stringify(content)) > CONTENT_BUDGET) {
      return { ok: false, problems: [problem(name, `holds more than a ${noun(kind)} can keep; make it shorter or split it into two`)] }
    }
    return { ok: true, content }
  }

  type Result = { ok: true; content: VersionContent; title: string } | NotRead
  type Found = { kind: DocumentKind; fileId: RunView['files'][number]['fileId'] | null; read: Result }

  const deckDraft = async (accountId: AccountId, run: RunView, besideFile: boolean): Promise<Found | null> => {
    const draft = await decks.draft(accountId, run.id)
    const stands = draft && (besideFile ? decks.on && draft.complete : draft.complete || !run.unchecked)
    const design = stands ? await decks.check(accountId, draft.deck) : null
    if (!design) return null
    const [cover] = await decks.outline(accountId, design)
    return { kind: 'deck', fileId: null, read: { ok: true, content: { design }, title: cover?.title ?? '' } }
  }

  const resultFor = async (accountId: AccountId, run: EndedRun, kind: DocumentKind | null, previous: DocState | null): Promise<Found | null> => {
    if (!kind) return null
    if (kind === 'deck' && (!previous || 'design' in previous.content)) {
      const draft = await deckDraft(accountId, run, !previous && rootFile(run, FILE_FOR.deck) !== null)
      if (draft || previous) return draft
    }
    const file = rootFile(run, FILE_FOR[kind])
    if (!file) return null
    const read = await readResult(accountId, file.fileId, kind, previous, run)
    return { kind, fileId: file.fileId, read: read.ok ? { ...read, title: firstTitle(read.content) } : read }
  }

  const activity = async (tx: Tx, accountId: AccountId, run: RunView, words: Words, extra: Partial<Pick<ActivityEntry, 'attach' | 'document' | 'version'>>, slot: Slot = 'first') => {
    if (!run.issueId) return
    const ids = typeof words === 'string' ? [] : words.docs.map(({ id }) => id)
    const open = await records.openBeside(tx, accountId, run.issueId, ids)
    const text = inWords(words, doc => (open.has(doc.id) ? byTitle(doc) : null))
    await records.addActivity(accountId, 'server:documents', {
      mutationId: `documents:${run.id}:activity${suffixOf(slot)}`,
      id: outcomeActivityId(run.id, slot),
      entry: { issue: run.issueId, kind: 'comment', who: AGENT, text, at: clock.now().toISOString(), replies: [], session: run.sessionId, run: run.id, ...extra, attach: ids.every(id => open.has(id)) ? extra.attach ?? [] : [] },
    }, { tx })
  }

  const present = async (tx: Tx, accountId: AccountId, files: readonly { fileId: string; name: string }[]): Promise<{ fileId: string; name: string }[]> => {
    const there = await stored.present(tx, accountId, files.map(({ fileId }) => fileId as FileId))
    return files.flatMap(({ fileId, name }) => (there.has(fileId as FileId) ? [{ fileId, name }] : []))
  }

  const explain = async (tx: Tx, accountId: AccountId, run: RunView, words: Words, extra: Parameters<typeof activity>[4], slot: Slot, file: string | null = null) => {
    const attach = file ? attachOf(run, file) : []
    await activity(tx, accountId, run, typeof words === 'string' ? withFiles(words, attach) : { ...words, say: name => withFiles(words.say(name), words.docs.every(name) ? attach : []) }, { ...extra, attach }, slot)
    const files = await present(tx, accountId, attach)
    await runs.explain(tx, accountId, run.id, `document${suffixOf(slot)}`, async () => ({ text: withFiles(inWords(words, byTitle), files), attach: files }))
  }

  const invalid = async (tx: Tx, accountId: AccountId, run: RunView, kind: DocumentKind, doc: Named | null, document: string | null, { problems, unread }: NotRead, slot: Slot = 'first', path = FILE_FOR[kind]): Promise<Outcome> => {
    const name = nameOf(path)
    const subject = (named: NameOf) => (doc ? `Legan’s changes to ${orA(named, doc)} were not applied` : `Legan’s ${noun(kind)} was not created`)
    const say = (named: NameOf) => doc && !named(doc) ? `${subject(named)}, because Legan could not use the file it wrote.` : unread ? `${subject(named)}, because Legan could not read ${name} just now.` : [
      `${subject(named)}, because ${name} has ${problems.length === 1 ? 'a problem' : 'problems'}:`,
      ...problems.map(p => `- ${p.message}`),
      `Ask Legan to fix ${name}, or make the change yourself.`,
    ].join('\n')
    await explain(tx, accountId, run, { docs: doc ? [doc] : [], say }, document ? { document } : {}, slot, path)
    return { outcome: 'invalid', document, problems: problems.map(p => p.message) }
  }

  const liveIssue = async (accountId: AccountId, issueId: string | null, options?: { tx?: Tx }): Promise<Issue | null> =>
    (issueId ? records.issue(accountId, issueId, options) : null)

  const liveDoc = async (accountId: AccountId, id: unknown, options?: { tx?: Tx }): Promise<DocState | null> =>
    typeof id === 'string' && id ? docState(await records.get(accountId, DOCUMENTS_COLLECTION, id, options)) : null

  const lockedWithConversation = <T>(accountId: AccountId, run: RunView, documentId: string, work: (tx: Tx) => Promise<T>): Promise<T> =>
    store.locked(accountId, documentId, async tx => {
      await runs.holdRunning(tx, accountId, run.id)
      await tx.query(`select pg_advisory_xact_lock(hashtextextended('documents:conversation:' || $1 || ':' || $2, 0))`, [accountId, run.sessionId])
      return work(tx)
    })

  const link = async (tx: Tx, accountId: AccountId, run: RunView, documentId: string, isClosed = false) => {
    const issue = isClosed ? null : await liveIssue(accountId, run.issueId, { tx })
    if (issue && !(await liveDoc(accountId, issue.document, { tx })) && (await records.openBeside(tx, accountId, issue.id, [documentId])).has(documentId)) {
      await records.setIssueDocument(accountId, 'server:documents', { mutationId: `documents:${run.id}:link`, id: issue.id, document: documentId }, { tx })
    }
    const current = (await runs.session(accountId, run.sessionId, { tx }))?.documentId
    const newer = current && current !== documentId ? (await store.versions.list(tx, accountId, current)).some(version => version.run !== null && startedAfter(version.run, run.id)) : false
    await runs.linkDocument(accountId, run.sessionId, documentId, { tx, behind: run.unchecked || newer, live: async id => (await liveDoc(accountId, id, { tx })) !== null })
  }

  const tellDropped = async (tx: Tx, accountId: AccountId, run: RunView, kind: DocumentKind, files: ActivityEntry['attach'], slot: Slot): Promise<void> => {
    const [draftKey, draftSlot] = kind === 'deck' ? [`run:${run.id}:draft-deck`, 'draftDeck' as const] : [`run:${run.id}:draft`, 'draft' as const]
    const again = wasDropped(await store.remembered<Outcome>(tx, accountId, draftKey))
    const id = outcomeActivityId(run.id, draftSlot)
    if (again) await records.mutate(accountId, 'server:documents', [], { tx })
    const told = again ? ((await records.get<string>(accountId, ACTIVITY_COLLECTION, id, { tx }))?.data as ActivityEntry | null | undefined) : null
    const { text, attach } = dropped(run, kind, files, told?.attach ?? [])
    if (told) await records.addActivity(accountId, 'server:documents', { mutationId: `documents:${run.id}:told${suffixOf(slot)}`, id, replaces: true, entry: { ...told, text, attach } }, { tx })
    else await activity(tx, accountId, run, text, { attach }, slot)
    await runs.explain(tx, accountId, run.id, `document${suffixOf(again ? draftSlot : slot)}`, async earlier => dropped(run, kind, await present(tx, accountId, files), await present(tx, accountId, earlier)))
  }

  type Writing = { closed?: boolean; seen: DocState | null; baseRev: number | null; refused: ((name: NameOf) => string) | null; listed: Awaited<ReturnType<typeof listsOf>>; outside: boolean; usedWeb: boolean | null; behind: string[]; slot: Slot }

  const usedWebBy = async (accountId: AccountId, run: RunView): Promise<boolean | null> => (await runs.usedWeb(accountId, [run.id])).get(run.id) ?? null

  const write = async (tx: Tx, accountId: AccountId, run: RunView, doc: DocState, content: VersionContent, { closed = false, seen, baseRev, refused, listed, outside, usedWeb, behind, slot }: Writing): Promise<{ rev: number | null; result: Outcome }> => {
    const applied = refused === null ? await store.commit(tx, accountId, doc, content, { seen, origin: 'server:documents', by: AGENT, reason: 'agent', run: run.id, unchecked: run.unchecked, ...listed, outside, usedWeb, behind }) : null
    if (applied?.status === 'applied') {
      const kept = doc.kind === 'deck' ? 'The earlier slides are kept in the deck’s history.' : 'The earlier text is kept in the document’s history.'
      const say = (name: NameOf) => `${name(doc) ? `Legan updated ${name(doc)}. ${kept}` : `Legan updated a ${noun(doc.kind)} for this work item. Only people who can open it see the change.`}${unfinished(run)}`
      await activity(tx, accountId, run, { docs: [doc], say }, { document: doc.id, version: applied.version.n }, slot)
      return { rev: applied.rev, result: { outcome: 'applied', document: doc.id, version: applied.version.n } }
    }
    const why = refused ?? editedMeanwhile(doc)
    const from = await store.versions.latest(tx, accountId, doc.id, { applied: true, upTo: baseRev })
    const version: VersionSummary = await store.versions.add(tx, accountId, doc.id, { kind: doc.kind, reason: 'agent_not_applied', by: AGENT, run: run.id, rev: baseRev, title: doc.title, content, why: `${why(byTitle)}, so this version was not applied.`, unchecked: run.unchecked, ...listed, outside: outside || doc.outside, usedWeb: strongerMark(from?.usedWeb ?? null, usedWeb) })
    const current = `the current ${doc.kind === 'deck' ? 'slides' : 'text'} and restore it if you want it.`
    const where = closed
      ? `in that ${noun(doc.kind)}’s history. To find it, open the ${noun(doc.kind)} that became private and select Version history. There you can compare it with ${current}`
      : `in the ${noun(doc.kind)}’s history: open the history to compare it with ${current}`
    const say = (name: NameOf) => `${why(name)}, so Legan’s version was not applied and nothing was overwritten. It is saved as version ${version.n} ${where}${unfinished(run)}`
    await explain(tx, accountId, run, { docs: [doc], say }, closed ? {} : { document: doc.id, version: version.n }, slot)
    return { rev: null, result: { outcome: 'not_applied', document: doc.id, version: version.n } }
  }

  const writesInto = async (tx: Tx, accountId: AccountId, run: EndedRun, documentId: string): Promise<Writes> => {
    const asker = await runs.askedBy(tx, accountId, run.id)
    if (!asker) return 'not theirs'
    return records.writesInto(tx, asker, documentId, async () => {
      const project = (await liveIssue(accountId, run.issueId, { tx }))?.project ?? run.projectId ?? (await runs.session(accountId, run.sessionId, { tx }))?.projectId
      return sourcesOf(tx, accountId, run, project)
    })
  }

  type Copied = { of: DocState; content: VersionContent; id: string; slot: Slot } & Pick<New, 'behind' | 'listed' | 'outside' | 'usedWeb'>

  const asGiven = async (accountId: AccountId, doc: DocState, rev: number | null): Promise<DocState> => {
    if (rev === null || rev === doc.rev) return doc
    const [data] = await records.past(accountId, DOCUMENTS_COLLECTION, doc.id, GIVEN_FIELDS, { upTo: rev, lastOnly: true })
    const given = data && docState({ collection: DOCUMENTS_COLLECTION, id: doc.id, rev, deleted: false, data: { ...data } })
    if (!given) throw new Error('The document revision given to the work is unavailable.')
    return given
  }

  const copyOf = async (tx: Tx, accountId: AccountId, run: EndedRun, { of, content, id, slot, behind, listed, outside, usedWeb }: Copied): Promise<Outcome> => {
    const asker = await runs.askedBy(tx, accountId, run.id)
    const made = asker && await records.madeFor(tx, asker, {}, async () => null)
    if (!made || made === 'erased') return DROPPED
    const { template, fields, guidelines } = of.data as Partial<ChosenTemplate>
    const from = await store.versions.latest(tx, accountId, of.id, { applied: true, upTo: of.rev })
    const { version } = await putNew(tx, accountId, run, {
      id, kind: of.kind, title: of.title, content, issue: (await liveIssue(accountId, run.issueId, { tx }))?.id ?? null,
      more: { owner: made.owner, ...CLOSED_PLACE, ...(template && { template, fields, guidelines }) }, behind, listed, outside: outside || of.outside, usedWeb: strongerMark(from?.usedWeb ?? null, usedWeb), slot,
    })
    await keepCopy(tx, records, asker, run.sessionId, of.id, id, clock.now())
    await link(tx, accountId, run, id, true)
    await tellMade(tx, accountId, run, { id, title: of.title, kind: of.kind }, version.n, true, slot)
    await runs.explain(tx, accountId, run.id, `document${suffixOf(slot)}`, async () => ({ text: COPIED + unfinished(run), attach: [] }))
    return { outcome: 'created', document: id, version: version.n }
  }

  type Attempt = (tx: Tx, ready: Ready | null) => Promise<Outcome | null>
  type Ready = { of: DocState; read: Result; isSame: boolean }

  const inOneOrTwo = async (accountId: AccountId, run: EndedRun, documentId: string, attempt: Attempt, prepare: () => Promise<Ready>): Promise<Outcome> => {
    const first = await lockedWithConversation(accountId, run, documentId, tx => attempt(tx, null))
    if (first) return first
    const ready = await prepare()
    const second = await lockedWithConversation(accountId, run, documentId, tx => attempt(tx, ready))
    if (!second) throw new Error(`The result of run ${run.id} was not stored.`)
    return second
  }

  const toExisting = async (accountId: AccountId, run: EndedRun, named: string, was: DocumentKind, key = `run:${run.id}`, slot: Slot = 'first'): Promise<Outcome> => {
    const starter = await db.tx(tx => starterOf(tx, accountId, run.id))
    const [copy] = (await copiesIn(db, records, accountId, starter, run.sessionId, [named])).get(named) ?? []
    const documentId = copy && (await store.versions.latest(db, accountId, copy, { applied: true }))?.run === run.id ? copy : named
    const before = await store.read(accountId, documentId)
    const kind = before?.kind ?? was
    if (kind === 'deck' && documentId !== `deck-${run.id}` && (await decks.draft(accountId, run.id))?.beganEmpty) return makeOnce(accountId, run, 'deck', { key, slot, base: false })
    const found = await resultFor(accountId, run, kind, before)
    if (!found) return { outcome: 'ignored', why: 'no_file' }
    const { read, fileId } = found
    const base = await asked(accountId, run, documentId)
    const listed = await listsOf(accountId, run, before && read.ok ? { ...before, content: read.content } : null)
    const outside = (await runs.wroteOutside(accountId, run.id)) || (read.ok && (await store.outside(accountId, read.content)))
    const usedWeb = await usedWebBy(accountId, run)
    const behind = await behindRun(accountId, run.id)
    const prepare = async (): Promise<Ready> => {
      if (!before) throw new Error(`The document of run ${run.id} is gone.`)
      const of = await asGiven(accountId, before, base ? Number(base.base_rev) : null)
      const again = of === before ? found : await resultFor(accountId, run, kind, of)
      if (!again?.read.ok) return { of, read: again?.read ?? read, isSame: false }
      const input = run.inputs.find(({ document, path }) => document === documentId && path === FILE_FOR[kind])
      const hash = contentHash(again.read.content)
      const sent = input && hash !== base?.base_sha256 ? await readResult(accountId, input.fileId, kind, of, run) : null
      return { of, read: again.read, isSame: hash === base?.base_sha256 || (sent?.ok === true && contentHash(sent.content) === hash) }
    }
    return inOneOrTwo(accountId, run, documentId, async (tx, ready) => {
      const first = await store.remembered<Outcome>(tx, accountId, key)
      if (first) return first
      const there = await store.read(accountId, documentId, { tx })
      const own = base || !there ? null : await store.versions.latest(tx, accountId, documentId, { applied: true })
      const writes = there && read.ok ? await writesInto(tx, accountId, run, documentId) : 'yes'
      const doc = writes === 'yes' || base || own?.run === run.id ? there : null
      let result: Outcome
      if (!read.ok) result = await invalid(tx, accountId, run, kind, doc, documentId, read, slot)
      else if (!doc) {
        await tellDropped(tx, accountId, run, kind, fileId ? attachOf(run, FILE_FOR[kind]) : [], slot)
        result = DROPPED
      } else if (writes !== 'yes') {
        if (!ready) return null
        if (!ready.read.ok) result = await invalid(tx, accountId, run, kind, doc, documentId, ready.read, slot)
        else if (ready.isSame) {
          await explain(tx, accountId, run, { docs: [doc], say: name => unchangedLine([orA(name, doc)]) ?? '' }, {}, slot)
          result = SAME
        } else result = await copyOf(tx, accountId, run, { of: ready.of, content: ready.read.content, id: `${kind === 'deck' ? 'deck' : 'doc'}-${run.id}`, slot, behind, listed, outside, usedWeb })
      } else {
        const same = own?.run === run.id && own.rev === doc.rev ? true : unchanged(base, doc)
        const refused = same ? null : same === null ? (name: NameOf) => `Legan could not tell whether ${orA(name, doc)} changed while it worked` : editedMeanwhile(doc)
        const written = await write(tx, accountId, run, doc, read.content, { seen: before, baseRev: base ? Number(base.base_rev) : null, refused, listed, outside, usedWeb, behind, slot })
        if (written.rev !== null) await remembersBase(tx, accountId, run, doc.id, doc.kind, written.rev, read.content, fileId)
        result = written.result
        await link(tx, accountId, run, doc.id)
      }
      if (kind === 'deck') await decks.kept(tx, accountId, run.id)
      await store.remember(tx, accountId, key, result)
      return result
    }, prepare)
  }

  const textCopies = async (accountId: AccountId, run: RunView): Promise<string[]> => {
    const paths = new Set(run.inputs.map(input => input.path))
    const pairs = run.inputs.filter(input => input.path.endsWith('.txt') && paths.has(input.path.slice(0, -4)))
    if (!pairs.length) return []
    const ids = pairs.map(input => input.fileId).filter(id => parseId('file', id))
    const origins = await stored.origins(accountId, ids)
    const generated = new Set(origins.filter(file => file.source === 'export').map(file => file.id))
    return pairs.filter(input => generated.has(input.fileId)).map(input => input.path.slice(0, -4))
  }

  const listsOf = async (accountId: AccountId, run: EndedRun, made: MadeFile | null): Promise<{ checks: VersionChecks | null; proposals: ProposedIssue[] | null }> => {
    if (!run.tool) return { checks: null, proposals: null }
    const opened = run.toolFile ? await stored.open(accountId, run.toolFile.fileId) : null
    const readable = opened !== null && opened.meta.size <= CHECKS_FILE_BYTES
    if (!readable) opened?.stream.destroy()
    const bytes = readable ? new Uint8Array(await buffer(opened.stream)) : null
    const tool = toolOf(run.tool)
    const checks = await pageCheck(accountId, run, tool, made, readChecks(bytes, await textCopies(accountId, run)))
    return { checks, proposals: run.issueId && tool?.proposes ? readProposals(bytes) : null }
  }

  type Made = { key: string; slot: Slot; base: boolean }

  const templateAsked = async (accountId: AccountId, run: RunView): Promise<ChosenTemplate | null> => {
    const tool = toolOf(run.tool)
    const picked = tool && templateIdOf(tool, run.tool)
    if (tool && !picked) return null
    const opened = run.templateFile ? await stored.open(accountId, run.templateFile.fileId) : null
    const readable = opened !== null && opened.meta.size <= LIMITS.markdownBytes
    if (!readable) opened?.stream.destroy()
    return chosenTemplate(records, accountId, readable ? new Uint8Array(await buffer(opened.stream)) : null, picked, await known(accountId))
  }

  type Place = Pick<Scope, 'visibility'> & Record<'project' | 'team', string | null | undefined>
  type Placed = { place: Partial<Place> & { owner: string | null }; isClosed: boolean }

  const drawsOnFiles = async (tx: Tx, accountId: AccountId, run: EndedRun): Promise<boolean> => {
    const files = await runs.filesBehind(tx, accountId, run.id)
    const exported = new Set((await stored.origins(accountId, files, { tx })).flatMap(({ id, source }) => (source === 'export' ? [id] : [])))
    return files.some(id => !exported.has(id))
  }

  const sourcesOf = async (tx: Tx, accountId: AccountId, run: EndedRun, project: unknown) => {
    const ids = await runs.givenTo(accountId, run.id, { tx })
    const isGone = (await records.closedRefs(accountId, ids.map(id => ({ id, at: new Date(run.createdAt) })), { tx })).length > 0
    return isGone || await drawsOnFiles(tx, accountId, run) ? null : { ids, project: typeof project === 'string' ? project : null }
  }

  const placeOf = async (tx: Tx, accountId: AccountId, run: EndedRun, issue: Issue | null, place: Place): Promise<Placed | 'erased'> => {
    const asker = await runs.askedBy(tx, accountId, run.id)
    const made = asker && await records.madeFor(tx, asker, place, () => sourcesOf(tx, accountId, run, place.project))
    if (made === 'erased') return made
    if (made) return { place: { owner: made.owner, ...(made.keepsPlace ? place : { project: null, team: null, visibility: 'Only you' }) }, isClosed: !made.keepsPlace }
    const owner = issue?.assignee || issue?.creator || null
    const { project, team } = place
    return { place: { owner, ...(place.visibility === 'Only you' && !owner ? { project, team } : place) }, isClosed: false }
  }

  type New = { id: string; kind: DocumentKind; title: string; content: VersionContent; issue: string | null; more: Placed['place'] & Partial<ChosenTemplate>; behind: readonly string[]; listed: Awaited<ReturnType<typeof listsOf>>; outside: boolean; usedWeb: boolean | null; slot: Slot }

  const putNew = async (tx: Tx, accountId: AccountId, run: EndedRun, { id, kind, title, content, issue, more, behind, listed, outside, usedWeb, slot }: New) => {
    const about = issue ?? (run.issueId && (await records.closedIssues(accountId, [run.issueId], { tx })).has(run.issueId) ? run.issueId : null)
    const copiedFor = behind.filter(one => one !== about)
    const data = { ...(kind === 'deck' ? { kind, autoTitle: false, body: [] } : {}), title, pinned: false, ...content, issue: about, ...(copiedFor.length && { copiedFor }), ...(outside && { outside }), ...more, draft: false, createdBy: AGENT, updatedAt: clock.now().toISOString(), updatedBy: AGENT }
    const [created] = await records.mutate(accountId, 'server:documents', [{ mutationId: `documents:${run.id}:create${suffixOf(slot)}`, collection: DOCUMENTS_COLLECTION, id, op: 'put', baseRev: 0, data }], { tx })
    if (created?.status !== 'applied') throw new Error(`The ${noun(kind)} for run ${run.id} was not created: ${created?.status}`)
    const version = await store.versions.add(tx, accountId, id, { kind, reason: 'agent', by: AGENT, run: run.id, rev: created.record.rev, title, content, unchecked: run.unchecked, ...listed, outside, usedWeb })
    return { rev: created.record.rev, version }
  }

  const tellMade = (tx: Tx, accountId: AccountId, run: EndedRun, doc: Named, version: number, isClosed: boolean, slot: Slot) => {
    const say = (name: NameOf) => {
      const shown = isClosed ? null : name(doc)
      return `Legan made ${shown ? `the ${noun(doc.kind)} ${shown}` : `a ${noun(doc.kind)}`} for this work item.${isClosed ? ' Only the person who asked can open it.' : ''}${unfinished(run)}`
    }
    return activity(tx, accountId, run, { docs: [doc], say }, { document: doc.id, version }, slot)
  }

  const create = async (accountId: AccountId, run: EndedRun, issue: Issue | null, kind: DocumentKind | null, made: Made = { key: `run:${run.id}`, slot: 'first', base: true }): Promise<Outcome> => {
    const found = await resultFor(accountId, run, kind, null)
    if (!kind || !found) return { outcome: 'ignored', why: 'no_file' }
    const { read, fileId } = found
    const chosen = kind === 'document' ? await templateAsked(accountId, run) : null
    const written = read.ok ? (chosen ? await titleBesideTemplate(records, accountId, chosen.template, read.content) : read.title) : ''
    const behind = await behindRun(accountId, run.id)
    const session = issue ? null : await runs.session(accountId, run.sessionId)
    const named = issue ? (issue.title?.trim() ?? '') : session?.title ?? ''
    const title = records.fittedTitle(written || named || (kind === 'deck' ? 'Untitled deck' : 'Untitled'))
    const listed = await listsOf(accountId, run, read.ok ? { kind, data: { ...chosen }, title, content: withoutTitle(read.content, title) } : null)
    const projectId = issue ? issue.project : run.projectId ?? session?.projectId ?? null
    const project = !issue && typeof projectId === 'string' ? await records.get(accountId, 'projects', projectId) : null
    const documentId = `${kind === 'deck' ? 'deck' : 'doc'}-${run.id}`
    const outside = await runs.wroteOutside(accountId, run.id)
    const usedWeb = await usedWebBy(accountId, run)
    const team = issue ? issue.team : project?.data && !project.deleted ? (project.data['team'] ?? null) : null
    const scope = await documentScope(records, accountId, { project: typeof projectId === 'string' ? projectId : null, team: typeof team === 'string' ? team : null })
    return lockedWithConversation(accountId, run, documentId, async tx => {
      const first = await store.remembered<Outcome>(tx, accountId, made.key)
      if (first) return first
      const placed = read.ok ? await placeOf(tx, accountId, run, issue, { project: projectId, team, ...scope }) : null
      let result: Outcome
      if (!read.ok) result = await invalid(tx, accountId, run, kind, null, null, read, made.slot)
      else if (!placed || placed === 'erased') {
        if (kind === 'deck') await decks.kept(tx, accountId, run.id)
        result = DROPPED
      } else {
        const content = withoutTitle(read.content, title)
        const { rev, version } = await putNew(tx, accountId, run, { id: documentId, kind, title, content, issue: issue?.id ?? null, more: { ...placed.place, ...chosen }, behind, listed, outside, usedWeb, slot: made.slot })
        if (made.base) await remembersBase(tx, accountId, run, documentId, kind, rev, content, fileId)
        await link(tx, accountId, run, documentId, placed.isClosed)
        await tellMade(tx, accountId, run, { id: documentId, title, kind }, version.n, placed.isClosed, made.slot)
        if (kind === 'deck') await decks.kept(tx, accountId, run.id)
        result = { outcome: 'created', document: documentId, version: version.n }
      }
      await store.remember(tx, accountId, made.key, result)
      return result
    })
  }

  type Target = { left: number; issue: Issue | null } & ({ holder: Holder; doc: DocState; others: DocState[]; creates: DocumentKind | null } | { holder: null; doc: null })

  const wantsSlides = (run: { message: string }, { doc, issue }: Pick<Target, 'doc' | 'issue'>): boolean => asksForDeck(run.message, ...(doc ? [] : [issue?.title, issue?.description]))

  type Starter = AccountId | 'anybody' | null

  const openTo = async (accountId: AccountId, starter: Starter, ids: readonly string[], options?: { tx?: Tx }): Promise<ReadonlySet<string>> =>
    starter === 'anybody' || !starter ? new Set(starter ? ids : []) : records.openTo({ workspace: accountId, person: starter }, ids, options)

  const starterOf = async (tx: Tx, accountId: AccountId, runId: string): Promise<Starter> => (await runs.askedBy(tx, accountId, runId as RunId))?.person ?? null

  const goesOnIn = async (accountId: AccountId, sessionId: string, starter: Starter, ids: readonly string[], options?: { tx?: Tx }): Promise<ReadonlyMap<string, string>> => {
    const copies = await copiesIn(options?.tx ?? db, records, accountId, starter, sessionId, ids)
    const open = await openTo(accountId, starter, [...new Set([...ids, ...[...copies.values()].flat()])], options)
    return new Map(ids.flatMap(id => {
      const found = [...(copies.get(id) ?? []), id].find(one => open.has(one))
      return found === undefined ? [] : [[id, found] as const]
    }))
  }

  const targetOf = async (accountId: AccountId, run: { sessionId: string; issueId: string | null; documentId: string | null; startedBy: Starter }, options?: { tx?: Tx }): Promise<Target | null> => {
    const issue = await liveIssue(accountId, run.issueId, options)
    const session = await runs.session(accountId, run.sessionId, options)
    const held: DocState[] = []
    const joined = await joinedIn(options?.tx ?? db, accountId, run.sessionId)
    const talked = (session?.documentIds ?? []).filter(id => !joined.has(id))
    const about = [...new Set([...(issue?.document ? [issue.document] : []), ...talked])]
    const places = await goesOnIn(accountId, run.sessionId, run.startedBy, [...about, ...(run.documentId ? [run.documentId] : [])], options)
    const placeIn = (id: string | null | undefined): string | null => (id && places.get(id)) || null
    const named = placeIn(run.documentId)
    for (const id of new Set(about.map(placeIn))) {
      const doc = await liveDoc(accountId, id, options)
      if (doc) held.push(doc)
    }
    const closed = await records.closedDocuments(accountId, held.map(d => d.id).filter(id => id !== named), options)
    const listed = held.filter(d => !closed.has(d.id))
    const left = closed.size
    const own = listed.find(d => d.id === placeIn(issue?.document)) ?? null
    const latest = listed.find(d => d.id === placeIn(session?.documentId)) ?? listed.filter(d => d.id !== own?.id).at(-1) ?? null
    const chosen: { holder: Holder; doc: DocState } | null = run.documentId
      ? await liveDoc(accountId, named, options).then(doc => (doc ? { holder: 'request' as const, doc } : null))
      : own ? { holder: 'issue', doc: own } : latest ? { holder: 'session', doc: latest } : null
    if (run.documentId && !chosen) return null
    if (!chosen) return { holder: null, doc: null, issue, left }
    const others = listed.filter(d => d.id !== chosen.doc.id)
    const wanted = otherKind(chosen.doc.kind)
    return { ...chosen, issue, others, left, creates: others.some(d => d.kind === wanted) ? null : wanted }
  }

  const handsText: AgentWork['handsText'] = async (accountId, issueId, sessionId) => {
    const target = await targetOf(accountId, { issueId, sessionId, documentId: null, startedBy: 'anybody' })
    return target?.doc ? [target.doc, ...target.others].some(doc => 'body' in doc.content) || (await givesText(db, accountId, sessionId)) : givesText(db, accountId, sessionId)
  }

  const textOf = async (accountId: AccountId, { content }: DocState, turn: ConvertTurn): Promise<string> => {
    if (!('design' in content)) return fileText(content, turn)
    const slides = (await decks.outline(accountId, content.design)).map(({ title, texts, notes }) => ({ title, texts, notes }))
    return JSON.stringify({ slides }, null, 2) + '\n'
  }

  const ownText = async (accountId: AccountId, doc: DocState, turn: ConvertTurn): Promise<string> => {
    try {
      return await textOf(accountId, doc, turn)
    } catch (error) {
      throw notOpened(error)
    }
  }

  const references = async (accountId: AccountId, run: Pick<PromptRulesRun, 'runId' | 'requestId' | 'retained' | 'readDocument'>, others: readonly DocState[], turn: ConvertTurn, folder = REFERENCE_FOLDER): Promise<{ given: Reference[]; inputs: RunFile[]; left: number }> => {
    const taken = new Set<string>()
    const given: Reference[] = []
    const inputs: RunFile[] = []
    let bytes = 0
    let refused = 0
    for (const doc of others.toReversed()) {
      if (run.retained) {
        const file = run.retained.inputs.find(input => input.document === doc.id && input.path.startsWith(folder + '/'))
        if (file) {
          given.push({ doc, path: file.path })
          inputs.push(file)
        }
        continue
      }
      if (given.length >= REFERENCE_LIMIT || refused >= REFERENCES_NOT_WRITTEN) break
      const text = await textOf(accountId, doc, turn).catch(notWritten)
      if (text === null) {
        refused++
        continue
      }
      const body = new TextEncoder().encode(text)
      if (body.byteLength > READ_BACK_BYTES[doc.kind] || bytes + body.byteLength > REFERENCE_BYTES) continue
      bytes += body.byteLength
      const path = referencePath(folder, doc.title, doc.kind, taken)
      const file = await stored.put(accountId, { name: nameOf(path), body, source: 'export', outside: doc.outside, idempotencyKey: `documents:${folder}:${run.requestId ?? run.runId}:${doc.id}:${doc.rev}` })
      given.push({ doc, path })
      run.readDocument?.(doc)
      inputs.push({ fileId: file.id, path, document: doc.id })
    }
    return { given, inputs, left: others.length - given.length }
  }

  const handedTo = async (accountId: AccountId, runId: string, q: Queryable = db): Promise<Handed | null> =>
    (await q.query<Handed>('select kind, document_id, creates from documents_runs where account_id = $1 and run_id = $2', [accountId, runId])).rows[0] ?? null

  const endedRun = async (accountId: AccountId, runId: RunId, { attempt, waits }: Tried): Promise<EndedRun | null> => {
    const until = messageDeadline()
    const run = await runs.get(accountId, runId)
    return run && { ...run, attempt, waits, until, issueId: await runs.issueOf(accountId, run) }
  }

  const takeGiven = async (accountId: AccountId, run: EndedRun, given: GivenRow): Promise<void> => {
    const file = givenFile(run, given)
    const key = givenKey(run.id, given)
    if (!file || (await store.remembered(db, accountId, key))) return
    const { document_id: documentId, kind, n } = given
    const slot = `given${n}` as const
    const name = nameOf(file.path)
    const previous = await store.read(accountId, documentId)
    const saved = await readResult(accountId, file.fileId, kind, previous, run, name)
    const input = run.inputs.find(({ document, path }) => document === documentId && path === given.path)
    const hash = saved.ok ? contentHash(saved.content) : null
    const before = hash !== null && hash !== given.base_sha256 && input ? await readResult(accountId, input.fileId, kind, previous, run, name) : null
    const same = hash !== null && (hash === given.base_sha256 || (before?.ok === true && contentHash(before.content) === hash))
    const read: typeof saved = saved.ok && !same && holdsNothing(saved.content) ? { ok: false, problems: [problem(name, 'is empty')] } : saved
    const outside = await runs.wroteOutside(accountId, run.id)
    const usedWeb = await usedWebBy(accountId, run)
    const behind = await behindRun(accountId, run.id)
    const listed = await listsOf(accountId, run, previous && saved.ok && !same ? { ...previous, content: saved.content } : null)
    const shown = read.ok && (await store.outside(accountId, read.content))
    const prepare = async (): Promise<Ready> => {
      const of = previous && await asGiven(accountId, previous, Number(given.base_rev))
      if (!of) throw new Error(`The document of run ${run.id} is gone.`)
      const again = of === previous ? read : await readResult(accountId, file.fileId, kind, of, run, name)
      return { of, read: again.ok ? { ...again, title: of.title } : again, isSame: false }
    }
    await inOneOrTwo(accountId, run, documentId, async (tx, ready) => {
      const first = await store.remembered<Outcome>(tx, accountId, key)
      if (first) return first
      const doc = await store.read(accountId, documentId, { tx })
      const keep = async (result: Outcome) => {
        await store.remember(tx, accountId, key, result)
        return result
      }
      if (same) return keep(SAME)
      const closed = (await records.closedDocuments(accountId, [documentId], { tx })).has(documentId)
      if (closed && doc?.kind !== kind) {
        await explain(tx, accountId, run, 'A document was deleted while Legan worked, so its changes were not applied.', {}, slot)
        return keep(DROPPED)
      }
      if (doc?.kind !== kind) {
        const files = attachOf(run, file.path)
        const { text, attach } = dropped(run, kind, files, [])
        await activity(tx, accountId, run, text, { attach }, slot)
        await runs.explain(tx, accountId, run.id, `document${suffixOf(slot)}`, async () => dropped(run, kind, await present(tx, accountId, files), []))
        return keep(DROPPED)
      }
      const chosen = [...(await goesOnIn(accountId, run.sessionId, await starterOf(tx, accountId, run.id), run.chosen, { tx })).values(), ...run.chosen]
      if (!closed && !outside && !doc.outside && !chosen.includes(doc.id)) {
        await explain(tx, accountId, run, { docs: [doc], say: by => `Legan could only read ${orA(by, doc)} in this work, so it was not changed. To change it, open it in Legan and ask there.` }, { document: doc.id }, slot, file.path)
        return keep(READ_ONLY)
      }
      if (!closed && !read.ok) return keep(await invalid(tx, accountId, run, kind, doc, doc.id, read, slot, file.path))
      if (!read.ok) {
        await explain(tx, accountId, run, 'A document became private while Legan worked, so its changes were not applied.', {}, slot)
        return keep(SAME)
      }
      const writes = await writesInto(tx, accountId, run, documentId)
      if (writes !== 'yes') {
        if (closed) {
          await explain(tx, accountId, run, 'A document became private while Legan worked, so its changes were not applied.', {}, slot)
          return keep(SAME)
        }
        if (!ready) return null
        if (!ready.read.ok) return keep(await invalid(tx, accountId, run, kind, doc, doc.id, ready.read, slot, file.path))
        return keep(await copyOf(tx, accountId, run, { of: ready.of, content: ready.read.content, id: `${kind === 'deck' ? 'deck' : 'doc'}-${run.id}-${n}`, slot, behind, listed, outside: outside || shown, usedWeb }))
      }
      const refused = closed ? () => 'A document became private while Legan worked'
        : outside || doc.outside ? (by: NameOf) => `Legan does not change ${orA(by, doc)} in work that holds text from someone else`
        : unchanged(given, doc) ? null : editedMeanwhile(doc)
      const { result } = await write(tx, accountId, run, doc, read.content, { closed, seen: previous, baseRev: Number(given.base_rev), refused, listed, outside: outside || shown, usedWeb, behind, slot })
      if (!closed) {
        const held = (await runs.session(accountId, run.sessionId, { tx }))?.documentIds.includes(doc.id)
        await runs.linkDocument(accountId, run.sessionId, doc.id, { tx, beside: true, live: async id => (await liveDoc(accountId, id, { tx })) !== null })
        if (!held) await markJoined(tx, accountId, run.id, doc.id)
      }
      return keep(result)
    }, prepare)
  }

  const tellUnchanged = async (accountId: AccountId, run: EndedRun, rows: readonly GivenRow[]): Promise<void> => {
    const saved = run.files.length > 0 || (await decks.draft(accountId, run.id))?.complete
    await lockedWithConversation(accountId, run, givenDone(run.id), async tx => {
      if (await store.remembered(tx, accountId, givenDone(run.id))) return
      const docs: DocState[] = []
      const closed = await records.closedDocuments(accountId, rows.map(row => row.document_id), { tx })
      const given = new Set(rows.some(row => !row.path) ? await runs.givenTo(accountId, run.id, { tx, currentOnly: true }) : [])
      for (const row of rows) {
        if (!saved || closed.has(row.document_id) || (!row.path && !given.has(row.document_id))) continue
        const result = isFinished(run) && givenFile(run, row) ? await store.remembered<Outcome>(tx, accountId, givenKey(run.id, row)) : SAME
        const doc = result?.outcome === 'ignored' && result.why === SAME.why ? await store.read(accountId, row.document_id, { tx }) : null
        if (!doc) continue
        const isMeant = [...run.sources, ...run.chosen].includes(doc.id) || run.files.some(file => nfc(file.path) === nfc(referencePath(GIVEN_FOLDER, doc.title, doc.kind, new Set())))
        if (isMeant) docs.push(doc)
      }
      const line = unchangedLine(docs.map(doc => quote(doc.title)))
      const say = (name: NameOf) => unchangedLine([...docs.flatMap(doc => name(doc) ?? []), ...new Set(docs.flatMap(doc => (name(doc) ? [] : [orA(name, doc)])))]) ?? ''
      if (line) await explain(tx, accountId, run, { docs, say }, {}, 'unchanged')
      await store.remember(tx, accountId, givenDone(run.id), { line })
    })
  }

  const givenResults = async (accountId: AccountId, run: RunView, rows: readonly GivenRow[]): Promise<AgentResult[]> => {
    const results: AgentResult[] = []
    for (const row of rows) {
      if (!row.path) continue
      const result = await store.remembered<Outcome>(db, accountId, givenKey(run.id, row))
      if (!result || (result.outcome === 'ignored' && result.why === SAME.why)) continue
      const file = givenFile(run, row)?.path ?? null
      if (result.outcome !== 'applied' && result.outcome !== 'not_applied' && result.outcome !== 'created') {
        results.push(withoutDocument((await records.get(accountId, ACTIVITY_COLLECTION, outcomeActivityId(run.id, `given${row.n}`)))?.data, file))
        continue
      }
      const why = result.outcome !== 'not_applied' ? null : (await records.get(accountId, VERSIONS_COLLECTION, versionRecordId(result.document, result.version)))?.data?.['why']
      results.push({ document: result.document, version: result.version, applied: result.outcome !== 'not_applied', file, checks: null, ...(typeof why === 'string' && { why }) })
    }
    return results
  }

  const keep = async (message: OutboxMessage<RunSettled>): Promise<void> => {
    const { runId, accountId } = message.payload
    const rows = await givenRows(db, accountId, runId)
    const run = rows.length && !(await store.remembered(db, accountId, givenDone(runId))) ? await endedRun(accountId, runId as RunId, message) : null
    if (run && isFinished(run)) for (const row of rows) await takeGiven(accountId, run, row)
    await keepResults(message)
    if (run) await tellUnchanged(accountId, run, rows)
  }

  const keepResults = async (message: OutboxMessage<RunSettled>): Promise<void> => {
    const { runId, accountId } = message.payload
    const handed = await handedTo(accountId, runId)
    const second = `run:${runId}:new`
    const drafted = await decks.draft(accountId, runId as RunId)
    const run = await endedRun(accountId, runId as RunId, message)
    if (!run || run.factory) return
    const other = notTaken(run, handed)
    if ((await store.remembered(db, accountId, `run:${runId}`)) && (!(handed?.creates ?? other ?? drafted) || (await store.remembered(db, accountId, second)))) return
    const report = (result: Outcome) => log.info('documents.run_result', { runId, outcome: result.outcome, ...('document' in result && result.document ? { documentId: result.document } : {}) })
    const written = rootFile(run, FILE_FOR.document)
    if (handed && !madeByRun(handed, run.id)) {
      const edited = await toExisting(accountId, run, handed.document_id, handed.kind)
      report(edited)
      const slot = edited.outcome === 'ignored' && edited.why === 'no_file' ? 'first' : 'second'
      if (handed.creates) report(await makeOnce(accountId, run, handed.creates, { key: second, slot, base: false }))
      else if (other) report(await tellNotTaken(accountId, run, handed.document_id, other, { key: second, slot }))
      return
    }
    if (run.documentId && !run.tool && !run.unchecked) return report(await toExisting(accountId, run, run.documentId, rootFile(run, FILE_FOR.deck) ? 'deck' : 'document'))
    const kind: DocumentKind | null = written ? 'document' : rootFile(run, FILE_FOR.deck) || drafted ? 'deck' : run.unchecked ? 'document' : null
    report(await makeOnce(accountId, run, kind, { key: `run:${run.id}`, slot: 'first', base: !handed }))
    if (written && drafted) report(await makeOnce(accountId, run, 'deck', { key: second, slot: 'second', base: false }))
  }

  const tellNotTaken = (accountId: AccountId, run: EndedRun, documentId: string, saved: DocumentKind, { key, slot }: Pick<Made, 'key' | 'slot'>): Promise<Outcome> =>
    lockedWithConversation(accountId, run, documentId, async tx => {
      const first = await store.remembered<Outcome>(tx, accountId, key)
      if (first) return first
      const changed = await store.read(accountId, documentId, { tx })
      const startedBy = await starterOf(tx, accountId, run.id)
      const target = await targetOf(accountId, { sessionId: run.sessionId, issueId: run.issueId, documentId: null, startedBy }, { tx })
      const kept = (target?.doc ? [...target.others, target.doc] : []).findLast(doc => doc.kind === saved) ?? null
      const alike = changed && kept && folded(changed.title) === folded(kept.title)
      const say = (name: NameOf) => {
        const named = (doc: DocState) => (alike && name(doc) ? `the ${noun(doc.kind)} ${name(doc)}` : orA(name, doc))
        const limit = changed ? `could change only ${named(changed)} here` : `the ${noun(otherKind(saved))} it worked on was deleted`
        return `Legan saved ${saved === 'deck' ? 'slides' : 'a report'}, but ${limit}.${kept && name(kept) ? ` To change ${named(kept)}, open it in Legan and ask there.` : ''}${unfinished(run)}`
      }
      await explain(tx, accountId, run, { docs: [changed, kept].flatMap(doc => doc ?? []), say }, {}, slot, FILE_FOR[saved])
      await store.remember(tx, accountId, key, NOT_TAKEN)
      return NOT_TAKEN
    })

  const makeOnce = async (accountId: AccountId, run: EndedRun, kind: DocumentKind | null, made: Made): Promise<Outcome> => {
    const [id, kept] = kind === 'deck' ? [`deck-${run.id}`, `run:${run.id}:draft-deck`] : [`doc-${run.id}`, `run:${run.id}:draft`]
    if (kind && (await store.remembered(db, accountId, kept))) return toExisting(accountId, run, id, kind, made.key, made.slot)
    return create(accountId, run, await liveIssue(accountId, run.issueId), kind, made)
  }

  const keepDraft = async (accountId: AccountId, runId: RunId, tried: Tried): Promise<void> => {
    const run = await endedRun(accountId, runId, tried)
    if (run?.state !== 'lost' || run.factory) return
    const slides = (await decks.draft(accountId, runId))?.complete ?? false
    if (!run.draft && !slides) return
    const handed = await handedTo(accountId, runId)
    const kept = async (kind: DocumentKind, view: EndedRun, made: Made) => {
      const result = handed?.kind === kind && handed.document_id !== `doc-${runId}`
        ? await toExisting(accountId, view, handed.document_id, kind, made.key, made.slot)
        : await makeOnce(accountId, view, kind, made)
      log.info('documents.draft_kept', { runId, kind, outcome: result.outcome })
    }
    if (run.draft) await kept('document', { ...run, files: [run.draft] }, { key: `run:${runId}:draft`, slot: 'draft', base: !handed })
    if (slides) await kept('deck', { ...run, files: [] }, { key: `run:${runId}:draft-deck`, slot: 'draftDeck', base: !handed && !run.draft })
  }

  const endedWithoutDocument = async (accountId: AccountId, runId: string): Promise<boolean> => {
    const run = await runs.get(accountId, runId as RunId)
    if (!run?.tool || run.state !== 'done' || run.unchecked || run.files.length > 0) return false
    if (await decks.draft(accountId, runId)) return false
    const kept = await Promise.all([`run:${runId}:draft`, `run:${runId}:draft-deck`].map(key => store.remembered(db, accountId, key)))
    return !kept.some(Boolean)
  }

  const onSettled: AgentWork['onSettled'] = async message => {
    const { state, accountId, runId } = message.payload
    if (state === 'lost') return keepDraft(accountId, runId as RunId, message)
    if (state === 'stopped' || state === 'failed') {
      const run = await runs.get(accountId, runId as RunId)
      if (run?.unchecked) await keep(message)
      return
    }
    if (state !== 'done') return
    await keep(message)
    await runs.resultsKept(accountId, runId as RunId, { noDocument: await endedWithoutDocument(accountId, runId) })
  }

  const toolPrompt = async (accountId: AccountId, run: PromptRulesRun, tool: Tool, target: Target): ReturnType<PromptRules> => {
    const turn = startTurn(accountId)
    const read = await references(accountId, run, target.doc ? [...target.others, target.doc] : [], turn)
    const templateId = templateIdOf(tool, run.tool)
    const slides = tool.kind === 'deck' && decks.on
    const sourced = run.hasSources || read.given.length > 0
    return {
      instructions: [toolRules(tool), slides ? toolDeckRules(toolResultRules(tool.kind)) : toolResultRules(tool.kind), templateId && (await toolTemplateRules(records, accountId, templateId, await known(accountId), turn)), read.given.length > 0 && givenRules(read.given)].filter(Boolean).join('\n'),
      check: sourced && tool.kind === 'document' ? checkRules('list') : null,
      slidesCheck: sourced && slides ? deckCheckRules('list') : null,
      inputs: read.inputs,
    }
  }

  const retainedTarget = async (accountId: AccountId, run: PromptRulesRun): Promise<Target> => {
    const issue = await liveIssue(accountId, run.issueId)
    const handed = await handedTo(accountId, run.runId)
    const refs = run.retained?.inputs.flatMap(file => file.document && file.path.startsWith(REFERENCE_FOLDER + '/') ? [file.document] : []) ?? []
    const others = (await Promise.all(refs.toReversed().map(id => liveDoc(accountId, id)))).filter(doc => doc !== null)
    const doc = handed ? await liveDoc(accountId, handed.document_id) : toolOf(run.tool) ? others.pop() : null
    if (!doc) return { issue, holder: null, doc: null, left: 0 }
    return { issue, holder: run.documentId ? 'request' : issue?.document === doc.id ? 'issue' : 'session', doc, others, creates: handed?.creates ?? null, left: 0 }
  }

  const promptRules: AgentWork['promptRules'] = async (accountId, run) => {
    if (run.factory) return null
    const target = run.retained ? await retainedTarget(accountId, run) : await targetOf(accountId, run)
    if (!target) return null
    const rules = await rulesFor(accountId, run, target)
    const removed = run.retained?.removed
    if (rules && removed?.length) rules.narrow = tx => narrowGiven(tx, accountId, run.runId, removed)
    return rules && target.left ? { ...rules, instructions: `${rules.instructions}\n${leftOutRules(target.left)}`, note: leftOutNote(target.left) } : rules
  }

  const givenWith = async (accountId: AccountId, run: PromptRulesRun, target: Target): Promise<{ ids: ReadonlySet<string>; rules: string | null; inputs: RunFile[] }> => {
    const places = await goesOnIn(accountId, run.sessionId, run.startedBy, run.given)
    const ids = [...new Set([...run.sources, ...run.given.toReversed()].flatMap(id => places.get(id) ?? []))].filter(id => id !== target.doc?.id)
    const chosen = new Set(run.chosen.map(id => places.get(id) ?? id))
    const docs = (await Promise.all(ids.map(id => liveDoc(accountId, id)))).filter(doc => doc !== null)
    if (!docs.length) return { ids: new Set(), rules: null, inputs: [] }
    const plain = docs.filter(doc => !('design' in doc.content))
    const mayChange = (doc: DocState) => chosen.has(doc.id) && !doc.outside
    const { given, inputs } = await references(accountId, run, plain.filter(mayChange).toReversed(), startTurn(accountId), GIVEN_FOLDER)
    const decksToRead = plain.filter(doc => doc.kind === 'deck' && !mayChange(doc) && !(target.doc && target.others.some(({ id }) => id === doc.id)))
    const toRead = await references(accountId, run, decksToRead.toReversed(), startTurn(accountId), GIVEN_TO_READ)
    if (!run.retained) await keepGiven(db, accountId, run, docs, given, clock.now())
    const unread = decksToRead.filter(doc => !toRead.given.some(file => file.doc.id === doc.id))
    const rules = [givenFileRules(given, docs.length - given.length), toReadRules(toRead.given, unread)].filter(Boolean).join('\n')
    return { ids: new Set(given.map(({ doc }) => doc.id)), rules, inputs: [...inputs.map(file => ({ ...file, aside: true as const })), ...toRead.inputs] }
  }

  const rulesFor = async (accountId: AccountId, run: PromptRulesRun, target: Target): ReturnType<PromptRules> => {
    const tool = toolOf(run.tool)
    if (tool) return toolPrompt(accountId, run, tool, target)
    const slides = decks.on && wantsSlides(run, target)
    const came = await givenWith(accountId, run, target)
    if (!target.doc) return { instructions: [newResultRules(target.issue !== null), slides && newDeckRules('save deck.json as described above.'), await templateChoices(records, accountId, await known(accountId), [run.message, target.issue?.title, target.issue?.description].filter(Boolean).join('\n')), came.rules].filter(Boolean).join('\n'), check: run.hasSources ? checkRules() : null, slidesCheck: run.hasSources && slides ? deckCheckRules() : null, inputs: came.inputs }
    const { doc, holder, others, creates } = target
    const name = FILE_FOR[doc.kind]
    const turn = startTurn(accountId)
    const retained = run.retained?.inputs.find(input => input.document === doc.id && input.path === name)
    const file = run.retained ? retained && { id: retained.fileId } : 'design' in doc.content ? null : await stored.put(accountId, { name, body: new TextEncoder().encode(await ownText(accountId, doc, turn)), source: 'export', outside: doc.outside, idempotencyKey: content => `documents:run:${run.requestId ?? run.runId}:${content}` })
    const read = await references(accountId, run, others.filter(other => !came.ids.has(other.id)), turn)
    if (!run.retained) await db.query(
      `insert into documents_runs (account_id, run_id, session_id, document_id, kind, base_rev, base_sha256, file_id, creates, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) on conflict do nothing`,
      [accountId, run.runId, run.sessionId, doc.id, doc.kind, doc.rev, contentHash(doc.content), file?.id ?? null, creates, clock.now()],
    )
    const facts = await templateFacts(records, accountId, doc)
    if ((file && !run.retained) || facts) run.readDocument?.(doc)
    const instructions = [file ? existingRules(holder, doc.kind, doc.title) : (decks.on ? openDeckRules : closedDeckRules)(doc.title), facts, creates && createRules(creates, doc), creates === 'deck' && slides && newDeckRules('save deck.json as described above.'), referenceRules(doc, read.given, read.left, others, creates, !came.ids.size), came.rules].filter(Boolean).join('\n')
    const sourced = run.hasSources || read.given.length > 0
    const slidesCheck = sourced && ((!file && decks.on) || (creates === 'deck' && slides)) ? deckCheckRules() : null
    const check = sourced && (slidesCheck || doc.kind === 'document' || creates === 'document') ? checkRules() : null
    return { instructions, check, slidesCheck, inputs: [...(file ? [{ fileId: file.id, path: name, document: doc.id }] : []), ...read.inputs, ...came.inputs] }
  }

  decks.targets(async (accountId, run, { tx }) => {
    const tool = toolOf(run.tool)
    if (tool?.kind === 'document') return null
    const handed = await handedTo(accountId, run.runId, tx)
    const target = handed ? { doc: await liveDoc(accountId, handed.document_id, { tx }), issue: await liveIssue(accountId, run.issueId, { tx }), creates: handed.creates } : await targetOf(accountId, { ...run, startedBy: await starterOf(tx, accountId, run.runId) }, { tx }).then(found => found && { ...found, doc: null, creates: null })
    if (!target) return null
    if (!tool && target.doc && 'design' in target.doc.content) {
      const { id, rev, title, content } = target.doc
      return { deck: content.design, title, opened: async opening => {
        await run.readDocument(id, rev)
        await opening.query('update documents_runs set base_rev = $4, base_sha256 = $5 where account_id = $1 and run_id = $2 and document_id = $3', [accountId, run.runId, id, rev, contentHash(content)])
      } }
    }
    if (!tool && target.doc && target.creates !== 'deck') return null
    if (!tool && !wantsSlides(run, target)) return null
    return { deck: null, title: target.issue?.title?.trim() || (await runs.session(accountId, run.sessionId, { tx }))?.title || 'Untitled deck' }
  })

  const yetToTake = async (accountId: AccountId, runId: string): Promise<boolean> => {
    const run = await runs.get(accountId, runId as RunId)
    if (!run || run.factory) return false
    if (rootFile(run, FILE_FOR.document) || rootFile(run, FILE_FOR.deck)) return true
    const slides = await decks.draft(accountId, runId)
    return slides !== null && (slides.complete || !run.unchecked)
  }

  const workingFile = async (accountId: AccountId, runId: string): Promise<string | null> => {
    const run = await runs.get(accountId, runId as RunId)
    return Object.values(FILE_FOR).find(name => run && rootFile(run, name)) ?? null
  }

  const outcome: AgentWork['outcome'] = async (accountId, runId) => {
    const rows = await givenRows(db, accountId, runId)
    if (!rows.length) return resultOutcome(accountId, runId, [])
    const told = await store.remembered<{ line: string | null }>(db, accountId, givenDone(runId))
    const run = told && (await runs.get(accountId, runId as RunId))
    const found = run && (await resultOutcome(accountId, runId, await givenResults(accountId, run, rows)))
    return found && { ...found, ...(told?.line && { unchanged: told.line }) }
  }

  const resultOutcome = async (accountId: AccountId, runId: string, given: readonly AgentResult[]): Promise<AgentOutcome | null> => {
    const handed = await handedTo(accountId, runId)
    const made = handed?.creates ? FILE_FOR[handed.creates] : null
    if (!(await store.remembered(db, accountId, `run:${runId}:new`))) {
      const run = await runs.get(accountId, runId as RunId)
      const slides = run && (handed?.creates === 'deck' || rootFile(run, FILE_FOR.document)) ? await decks.draft(accountId, runId) : null
      const own = !handed || handed.document_id === `doc-${runId}` || handed.creates === 'deck'
      if (run && (notTaken(run, handed) || (made && rootFile(run, made)) || (own && slides && (slides.complete || !run.unchecked)))) return null
    }
    const taken = async (slot: Slot, key: string) =>
      (await records.get(accountId, ACTIVITY_COLLECTION, outcomeActivityId(runId, slot))) ?? (wasDropped(await store.remembered<Outcome>(db, accountId, key)) ? { data: null } : null)
    const [first, second] = await Promise.all([taken('first', `run:${runId}`), taken('second', `run:${runId}:new`)])
    if (!first) {
      if (await yetToTake(accountId, runId)) return null
      return { document: given[0]?.document ?? null, applied: given[0]?.applied ?? false, results: [...given], ...((await endedWithoutDocument(accountId, runId)) && { noDocument: true as const }) }
    }
    const resultOf = async (told: NonNullable<typeof first>, file: string | null): Promise<AgentResult> => {
      const entry: Record<string, unknown> | null = told.data
      const document = entry?.['document']
      const version = entry?.['version']
      if (typeof document !== 'string' || typeof version !== 'number') return withoutDocument(entry, file)
      const kept = (await records.get(accountId, VERSIONS_COLLECTION, versionRecordId(document, version)))?.data
      return { document, version, applied: kept?.['applied'] === true, file, checks: (kept?.['checks'] as VersionChecks | null | undefined) ?? null }
    }
    const results = await Promise.all(second && handed ? [resultOf(first, FILE_FOR[handed.kind]), resultOf(second, made ?? FILE_FOR[madeByRun(handed, runId) ? 'deck' : otherKind(handed.kind)])] 
      : [resultOf(first, given.length ? await workingFile(accountId, runId) : null)])
    const [lead] = results
    return { document: lead?.document ?? null, applied: lead?.applied ?? false, results: [...results, ...given] }
  }

  return { ask, onSettled, promptRules, outcome, handsText }
}
