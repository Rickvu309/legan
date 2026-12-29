import { setImmediate as nextTurn } from 'node:timers/promises'
import type { VersionChecks } from '../../../../shared/index.ts'
import { AGENT_IDS, listed, nameOf, namesOf as agentsWith } from '../../platform/agents/agentList.ts'
import { DatabaseTimeout, HttpError, shortened, type AccountId, type FileId, type OutboxMessage, type Platform } from '../../platform/index.ts'
import { READ_BACK_FILES, type AgentOutcome, type DocumentsHandle } from '../documents/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { RunSettled, RunsHandle, RunView } from '../runs/index.ts'
import type { ActivityEntry, WorkspaceHandle } from '../workspace/index.ts'
import type { Channels, Descriptor, Outgoing, SendResult, Thread } from './channel.ts'
import { checkList } from './checkList.ts'
import { goneKey, keyOfNotice, replyKey, waitingKey } from './keys.ts'
import { COMPUTERS_PAGE, type Links } from './links.ts'
import { asksForPdf, PDF_LINES } from './pdf.ts'
import type { Notice } from './process.ts'
import type { Sender } from './send.ts'
import { isEnded, isStep, ITEM, NEXT_TOPIC, type NextStep, type Steps } from './steps.ts'
import { askedFor, channelsAsking, howItWent, readThread, runsNotSearched, wasClosed } from './store.ts'
import { namesInSentence, namesOf, oneLine, TELEGRAM_TEXT_LIMIT } from './text.ts'

export const DOCUMENT_WAIT_ATTEMPTS = 6

const MOST_WAITS = 20
const FILE_AGAIN_MS = 30_000
const DOCUMENT_WAIT_MS = 5 * 60_000
const DOCUMENT_LOOK_MS = { least: 2_000, most: 15_000 }

type Tried = Pick<OutboxMessage, 'attempt' | 'waits'>

const askAgain = (why: string, retryAfterMs: number): Error => Object.assign(new Error(why), { retryAfterMs })

const notYet = (why: string, notDueMs: number): Error => Object.assign(new Error(why), { notDueMs })

type NotSent = { attempts: number; why: string } | { waits: number; why: string }

const NOT_SENT: ReadonlyMap<string, NotSent> = new Map([
  ['document_too_large', { attempts: 1, why: 'is too large to send' }],
  ['deck_too_large', { attempts: 2, why: 'is too large to send' }],
  ['document_too_slow', { attempts: 1, why: 'took too long to make' }],
  ['files_busy', { waits: MOST_WAITS, why: 'could not be made just now' }],
  ['file_not_made', { attempts: DOCUMENT_WAIT_ATTEMPTS, why: 'could not be made just now' }],
])

const PDF_NOT_SENT: ReadonlyMap<string, NotSent> = new Map([...NOT_SENT].map(([code, refused]): [string, NotSent] => [code, 'waits' in refused ? { ...refused, waits: refused.waits / 2 } : { ...refused, attempts: Math.ceil(refused.attempts / 2) }]))
const PDF_FAILED: NotSent = { attempts: DOCUMENT_WAIT_ATTEMPTS / 2, why: 'could not be made just now' }
const PDF_LETTERS: NotSent = { attempts: 1, why: 'pdf_letters' }
const PDF_OF_DECK_WAITS = 3
const NO_DOWNLOAD = new Set(['document_too_large', 'deck_too_large', 'document_too_slow'])

const DOCUMENTS = 'documents'

const SESSIONS = 'agentSessions'

type Began = { id: string; state: string; startedAt: string }

const WORKING_FILES = new Set(READ_BACK_FILES)

type QueuedCause = NonNullable<RunView['queuedCause']>
export type RunWaiting = { runId: RunView['id']; accountId: AccountId; cause: QueuedCause; gone?: true }

const UNTIL_IT_STARTS: Partial<Record<QueuedCause, (agent: string) => string>> = {
  no_computer: () => 'No computer is connected to Legan yet, so it starts by itself once you connect one in Router.',
  all_offline: () => 'None of your computers is online right now, so it starts by itself as soon as one is back online.',
  all_paused: () => 'Your online computers are paused, so it starts by itself once you resume one in Router.',
  agent_not_ready: agent => `${agent} is not ready on any online computer, so it starts by itself once it is ready on one.`,
}

export function untilItStarts(run: RunView | null): string | null {
  if (run?.state !== 'queued' || !run.queuedCause) return null
  if (run.queuedCause === 'agent_not_ready' && run.mode === 'outside') {
    const name = nameOf(run.agent)
    const names = listed(run.agent)?.byChoice ? agentsWith('outsideText') : name
    const step = names === name ? 'Set it up' : `Set up ${name}`
    return `${name} is not ready on any online computer. Only ${names} may do this work for now, because it includes a file or text from someone else. ${step} on a computer, and the work starts by itself.`
  }
  const reason = run.queuedReason
  if (run.queuedCause === 'agent_not_ready' && reason?.includes('”. Choose it as your default agent, then ') && AGENT_IDS.some(id => reason.startsWith(`${nameOf(id)} is ready on “`))) return reason
  return UNTIL_IT_STARTS[run.queuedCause]?.(nameOf(run.agent)) ?? run.queuedReason ?? 'It has not started yet.'
}

const SAID_GONE = ':gone'

type ReplyFile = Outgoing['files'][number]

type Delivery = NonNullable<ActivityEntry['delivery']>

const WHAT: Record<string, Delivery['what']> = { done: 'result', waiting_input: 'question', stopped: 'stopped', failed: 'failed' }

const NAMED: Record<Delivery['what'], string> = { result: 'the result', question: 'Legan’s question', stopped: 'the notice that the work was stopped', failed: 'the notice that the work could not finish' }

type Went = Exclude<SendResult, 'deleted' | 'cut'> | 'part'

export function deliveryOf(channel: string, what: Delivery['what'], result: Went): Delivery {
  if (result === 'part') return { channel, what, outcome: 'part', reason: 'held_back' }
  if (result === 'sent') return { channel, what, outcome: 'sent', reason: null }
  if (result === 'unknown') return { channel, what, outcome: 'unknown', reason: 'lost_contact' }
  return { channel, what, outcome: 'not_sent', reason: result === 'refused' ? 'refused' : 'not_connected' }
}

export function deliveryText(d: Delivery, said: Descriptor): string {
  const named = NAMED[d.what]
  if (d.outcome === 'sent') return `Sent ${named} ${said.via}.`
  if (d.outcome === 'part') return `Sent part of ${named} ${said.via}. Legan held back the rest because it can no longer be shared.`
  if (d.outcome === 'unknown') return `Legan lost contact with ${said.label} while sending ${named}, so it may not have arrived.`
  if (d.reason === 'refused') return `Could not send ${named} ${said.via} because ${said.label} refused it.`
  return `Could not send ${named} ${said.via} because ${said.label} is not connected to Legan.`
}

const fileOf = (f: RunView['files'][number]): ReplyFile => ({ fileId: f.fileId as FileId, name: f.path.split('/').at(-1) ?? f.path })

type Result = { files: ReplyFile[]; note: string; renamed: Array<[string, string]>; checks?: VersionChecks | null; made?: MadeFile | null; further?: MadeFile[]; changedNothing?: boolean; onlyWith?: Outgoing['onlyWith'] }

type PdfSource = { document: string; version: number | null; outside: boolean } & ({ kind: 'word' | 'deck'; fileId: FileId } | { kind: 'unchanged' })

type MadeFile = Extract<PdfSource, { fileId: FileId }> & { title: string }

type Made = { file: ReplyFile; made: MadeFile }

const isPdf = ({ path }: RunView['files'][number]) => path.toLowerCase().endsWith('.pdf')

const replaced = (results: AgentOutcome['results'], working: RunView['files']): string[] => {
  const named = results.flatMap(r => (r.file ? [r.file] : []))
  return named.length ? named : working.length === 1 && working[0] ? [working[0].path] : []
}

const othersOf = (run: RunView, results: AgentOutcome['results']): ReplyFile[] =>
  run.files.filter(f => !WORKING_FILES.has(f.path) && !results.some(r => r.file === f.path)).map(fileOf)

const renamedIn = (text: string, renamed: Result['renamed']) => renamed.reduce((out, [from, to]) => out.split(from).join(to), text)

const UNCHECKED = 'Legan did not finish checking the report against your files, so look it over before you use it.'

const NO_DOCUMENT = 'Legan didn’t change or add a document.'

const NOTICE_ROOM = 300

const notApplied = (attached: boolean) =>
  `\n\nThe document was edited while Legan worked, so Legan’s version was not applied. ${attached ? 'Its working file is attached, and the issue has both versions.' : 'The issue has both versions.'}`

const attached = (files: readonly ReplyFile[]) => (files.length ? `\n\nAttached: ${namesOf(files.map(f => f.name))}.` : '')

const LEAST_ABOVE = 200

function questionText(question: string, above: string, item: string, room: number): string {
  if (!above) return question
  const whole = `${above}\n\n${question}`
  if (whole.length <= room) return whole
  const note = `Legan wrote more above this question. Open ${item} in Legan to read it.`
  const left = room - question.length - note.length - 5
  if (note.length + 2 + question.length > room) return question
  return left < LEAST_ABOVE ? `${note}\n\n${question}` : `${note}\n\n…${above.slice(-left).replace(/^[\uDC00-\uDFFF]/, '')}\n\n${question}`
}

function compose(run: RunView, item: string, waiting: number, result: Result | null, open: string, again: string, above: string, limit: number): Outgoing {
  const sent = waiting === 1 ? 'the message you sent' : `the ${waiting} messages you sent`
  const later = waiting ? `\n\nLegan now starts on ${sent} in the meantime.` : ''
  if (run.state === 'done') {
    const files = result?.files ?? run.files.map(fileOf)
    const unchecked = run.unchecked ? `\n\n${UNCHECKED}` : ''
    const said = renamedIn(run.text?.trim() || `Done: ${item}.`, result?.renamed ?? [])
    const before = said + (result?.note ?? '') + unchecked
    const after = later + attached(files) + open
    const checks = checkList(result?.checks ?? null, { unchecked: run.unchecked, room: TELEGRAM_TEXT_LIMIT - NOTICE_ROOM - before.length - after.length })
    return { text: before + checks + after, files, ...(result?.onlyWith && { onlyWith: result.onlyWith }) }
  }
  if (run.state === 'waiting_input') {
    const before = `Legan has a question about ${item}:\n\n`
    const after = `\n\n${again} with your answer.${waiting ? ` Legan reads ${sent} in the meantime together with it.` : ''}${open}`
    const question = run.question?.trim() || 'It needs more detail from you to continue.'
    return { text: before + questionText(question, above, item, limit - before.length - after.length) + after, files: [], asks: true }
  }
  if (run.unchecked && result?.files.length) {
    const ended = run.state === 'stopped' ? `The work on ${item} was stopped` : `Legan could not finish ${item}`
    return { text: `${ended}, but the file was already written. ${UNCHECKED}${result.note}${later}${attached(result.files)}${open}`, files: result.files }
  }
  if (run.state === 'stopped') return { text: `The work on ${item} was stopped. ${again} to start it again.${result?.note ?? ''}${later}${open}`, files: [] }
  const why = run.error?.trim() ? `: ${shortened(run.error.trim(), 300)}` : '.'
  return { text: `Legan could not finish ${item}${atLimit(run)}${why}\n\n${again} to try again, or open ${item} in Legan.${result?.note ?? ''}${later}${open}`, files: [] }
}

const LIMITS: Partial<Record<string, string>> = { five_hour: 'five-hour ', seven_day: 'weekly ', seven_day_opus: 'weekly Opus ', seven_day_sonnet: 'weekly Sonnet ' }

const atLimit = ({ reason, limit }: RunView) => (reason === 'plan_limit' ? `. It stopped at your plan’s ${LIMITS[limit?.window ?? ''] ?? ''}limit` : '')

const DELETED = 'You deleted the issue Legan was working on, so nothing from it is sent.'
const ENDED_AS: Record<string, string> = { done: 'is done', stopped: 'was stopped', failed: 'could not finish' }

const askWhatToDo = (item: string, created: boolean): string =>
  `${created ? `Legan saved this as ${item}` : `Legan added this to ${item}`} and has not started work, because your message does not say what to do. What should Legan do with it? Reply with what you want, for example “Summarise it” or “Draft an answer”.`

const either = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0])

const orUseATool = (names: string[]): string => (names.length ? `\n\nOr open it in Legan and choose “Use a tool”: ${either(names.map(name => `“${name}”`))}.` : '')

export type Replies = ReturnType<typeof createReplies>

export type ReplyDeps = { platform: Platform; records: WorkspaceHandle; work: RunsHandle; sender: Sender; steps: Steps; channels: Channels; docs: DocumentsHandle; stored: FilesHandle; links: Links }

export function createReplies({ platform, records, work, sender, steps, channels, docs, stored, links }: ReplyDeps) {
  const { db, log } = platform
  const { isPrivate } = steps

  async function waitingLine(accountId: AccountId, run: RunView | null): Promise<string | null> {
    const line = untilItStarts(run)
    if (!line || run?.queuedCause !== 'no_computer') return line
    const add = await links.page(accountId, COMPUTERS_PAGE)
    return add ? `${line}\n\nAdd a computer: ${add}` : line
  }

  async function tellWaitingOnce(accountId: AccountId, run: RunView, key: string): Promise<boolean> {
    const { rowCount } = await db.query(
      `update channels_runs set waiting_told_by = coalesce(waiting_told_by, $3 || $4) where run_id = $1 and account_id = $2 and (waiting_told_by is null or waiting_told_by in ($3, $3 || '${SAID_GONE}'))`,
      [run.id, accountId, key, run.queuedCause === 'source_gone' ? SAID_GONE : ''],
    )
    return rowCount === 1
  }

  async function tellGoneOnce(accountId: AccountId, run: RunView, key: string): Promise<boolean> {
    if (run.queuedCause !== 'source_gone') return false
    const { rowCount } = await db.query(
      `update channels_runs set waiting_told_by = $3 where run_id = $1 and account_id = $2 and (waiting_told_by = $3 or waiting_told_by not like '%${SAID_GONE}')`,
      [run.id, accountId, key],
    )
    return rowCount === 1
  }

  function givesUp(refused: NotSent, error: unknown, { accountId, runId, tried }: { accountId: AccountId; runId: string; tried: Tried }, event: string): string {
    if ('waits' in refused) {
      if (tried.waits + 1 < refused.waits) throw askAgain(`the file of run ${runId} waits for its turn`, FILE_AGAIN_MS)
    } else if ((error instanceof DatabaseTimeout ? tried.waits + 1 : tried.attempt) < refused.attempts) throw error
    log.warn(event, { runId, accountId, attempt: tried.attempt, waits: tried.waits, why: refused.why })
    return refused.why
  }

  async function exported(accountId: AccountId, run: RunView, { document, version }: { document: string; version: number | null }, tried: Tried, until: number, also = ''): Promise<Made | { note: string } | null> {
    try {
      const made = await docs.exportFor(accountId, document, version, until)
      if (!made) return null
      const file = await stored.put(accountId, { name: made.fileName, body: made.bytes, source: 'export', outside: made.outside, idempotencyKey: `channels:export:${run.id}${also}` })
      return { file: { fileId: file.id, name: made.fileName }, made: { kind: made.fileName.endsWith('.docx') ? 'word' : 'deck', title: made.fileName.replace(/\.docx$/, ''), fileId: file.id, document, version, outside: made.outside } }
    } catch (error) {
      const refused = error instanceof HttpError ? NOT_SENT.get(error.code) : undefined
      if (!refused) throw error
      return { note: `\n\nThe Word or PowerPoint file ${givesUp(refused, error, { accountId, runId: run.id, tried }, 'channels.file_not_sent')}. Open the issue in Legan for the document.` }
    }
  }

  async function isOlderDeck(accountId: AccountId, document: string): Promise<boolean> {
    const record = await records.get(accountId, DOCUMENTS, document)
    return !record?.deleted && record?.data?.['kind'] === 'deck' && !record.data['design']
  }

  async function pdfOf(accountId: AccountId, run: RunView, { kind, document, version, outside }: PdfSource, tried: Tried | null, until: number): Promise<{ file: ReplyFile } | { line: string; unavailable?: boolean } | null> {
    const idempotencyKey = `channels:export:${run.id}:pdf${tried ? '' : `:${document}:${version}`}`
    try {
      const kept = (await stored.kept(accountId, idempotencyKey, true)) ?? (outside ? null : await stored.kept(accountId, idempotencyKey, false))
      if (kept) return { file: { fileId: kept.id, name: kept.name } }
      if (!tried && performance.now() >= until) {
        log.warn('channels.pdf_not_sent', { runId: run.id, accountId, why: 'took too long to make' })
        return { line: PDF_LINES.notMade(PDF_FAILED.why, kind, true) }
      }
      if (kind !== 'word' && (await isOlderDeck(accountId, document))) return { line: PDF_LINES.olderDeck(kind) }
      const made = await docs.exportFor(accountId, document, version, until, 'pdf')
      if (!made) return null
      const file = await stored.put(accountId, { name: made.fileName, body: made.bytes, source: 'export', outside: outside || made.outside, idempotencyKey })
      return { file: { fileId: file.id, name: made.fileName } }
    } catch (error) {
      const code = error instanceof HttpError ? error.code : ''
      const known = code === 'pdf_letters' ? PDF_LETTERS : PDF_NOT_SENT.get(code) ?? PDF_FAILED
      const why = tried ? givesUp('waits' in known && kind === 'deck' ? { ...known, waits: PDF_OF_DECK_WAITS } : known, error, { accountId, runId: run.id, tried }, 'channels.pdf_not_sent') : known.why
      if (!tried) log.warn('channels.pdf_not_sent', { runId: run.id, accountId, why })
      return { line: known === PDF_LETTERS ? PDF_LINES.letters(kind) : PDF_LINES.notMade(why, kind, !NO_DOWNLOAD.has(code)), unavailable: known === PDF_LETTERS || NO_DOWNLOAD.has(code) }
    }
  }

  async function goesOnFrom(accountId: AccountId, run: RunView): Promise<string[]> {
    const sessions = await records.list(accountId, SESSIONS, { fields: ['issue', 'runs'] })
    const all = sessions.flatMap(({ data }) => (data && data['issue'] === run.issueId && Array.isArray(data['runs']) ? (data['runs'] as Began[]) : [])).toSorted((a, b) => a.startedAt.localeCompare(b.startedAt))
    const before = all.slice(0, Math.max(0, all.findIndex(r => r.id === run.id)))
    const open = before.slice(before.findLastIndex(r => r.state === 'done') + 1)
    const onThisIssue = await Promise.all(open.map(r => work.issueOf(accountId, { issueId: run.issueId, createdAt: r.startedAt })))
    return open.filter((_, i) => onThisIssue[i] !== null).map(r => r.id)
  }

  async function saysPdf(accountId: AccountId, run: RunView): Promise<boolean> {
    let open: ReadonlySet<string> | null = null
    const isOpen = (runs: readonly string[]) => !open || runs.some(id => open?.has(id))
    for (const { channel, payload, runs } of await askedFor(db, accountId, run)) {
      const isOwn = runs.includes(run.id)
      if (!isOwn && !isOpen(runs)) continue
      await nextTurn()
      if (!asksForPdf(channels.of(channel).adapter.ownWords(payload))) continue
      if (isOwn) return true
      open ??= new Set(await goesOnFrom(accountId, run))
      if (isOpen(runs)) return true
    }
    return false
  }

  async function leftUnread(accountId: AccountId, run: RunView): Promise<boolean> {
    const runs = await runsNotSearched(db, accountId, run)
    if (!runs.length || runs.includes(run.id)) return runs.length > 0
    const open = new Set(await goesOnFrom(accountId, run))
    return runs.some(id => open.has(id))
  }

  async function lookedUp(look: (accountId: AccountId, run: RunView) => Promise<boolean>, accountId: AccountId, run: RunView, tried: Tried): Promise<boolean> {
    try {
      return await look(accountId, run)
    } catch (error) {
      givesUp({ ...PDF_FAILED, why: 'could not be looked up' }, error, { accountId, runId: run.id, tried }, 'channels.pdf_ask_not_read')
      return false
    }
  }

  async function withPdf(accountId: AccountId, run: RunView, result: Result | null, tried: Tried, until: number): Promise<Result | null> {
    if (result?.made) return withPdfBeside(accountId, run, result, result.made, tried, until)
    if (!result?.changedNothing || run.files.some(isPdf) || !(await lookedUp(saysPdf, accountId, run, tried))) return result
    const own = await docs.ownDocument(accountId, run.id)
    const pdf = own && (await pdfOf(accountId, run, { kind: 'unchanged', ...own, version: null }, tried, until))
    if (!pdf || !(await docs.ownDocument(accountId, run.id))) return result
    return 'file' in pdf ? { ...result, files: [...result.files, pdf.file] } : { ...result, note: `${result.note}\n\n${pdf.line}` }
  }

  async function withPdfBeside(accountId: AccountId, run: RunView, result: Result, made: MadeFile, tried: Tried, until: number): Promise<Result> {
    const saying = (line: string): Result => ({ ...result, note: `${result.note}\n\n${line}`, onlyWith: { fileId: made.fileId, text: `\n\n${line}` } })
    if (!(await lookedUp(saysPdf, accountId, run, tried))) {
      const mayAsk = (await lookedUp(leftUnread, accountId, run, tried)) && !(made.kind === 'deck' && (await isOlderDeck(accountId, made.document)))
      return mayAsk ? saying(PDF_LINES.notSearched) : result
    }
    const pdf = await pdfOf(accountId, run, made, tried, until)
    if (result.further?.length) {
      const files = [...result.files]
      const later: string[] = []
      const unavailable: string[] = []
      const room = Math.floor((NOTICE_ROOM - 160) / (1 + result.further.length))
      for (const source of [made, ...result.further]) {
        const next = source === made ? pdf : await pdfOf(accountId, run, source, null, until)
        if (!next) continue
        if ('file' in next) files.push(next.file)
        else {
          const missing = next.unavailable ? unavailable : later
          missing.push(`“${shortened(source.title, room)}”`)
        }
      }
      return { ...result, files, note: result.note + PDF_LINES.missing(later, unavailable) }
    }
    if (!pdf) return made.kind === 'word' ? saying(PDF_LINES.notMade(PDF_FAILED.why, made.kind, false)) : result
    return 'file' in pdf ? { ...result, files: [...result.files, pdf.file] } : saying(pdf.line)
  }

  async function eachResult(accountId: AccountId, run: RunView, results: AgentOutcome['results'], tried: Tried, until: number): Promise<Result> {
    const files = othersOf(run, results)
    const renamed: Result['renamed'] = []
    const notes = new Set<string>()
    const made: MadeFile[] = []
    for (const [i, result] of results.entries()) {
      const working = run.files.filter(f => f.path === result.file).map(fileOf)
      if (result.document === null) {
        files.push(...working)
        if (result.why) notes.add(`\n\n${result.why}`)
        continue
      }
      if (!result.applied) {
        files.push(...working)
        notes.add(result.why ? `\n\n${result.why}${working.length ? ' Its working file is attached.' : ''}` : notApplied(working.length > 0))
        continue
      }
      const saved = await exported(accountId, run, { document: result.document, version: result.version }, tried, until, i === 0 ? '' : `:${i + 1}`)
      if (!saved || 'note' in saved) {
        files.push(...working)
        if (saved) notes.add(saved.note)
        continue
      }
      files.push(saved.file)
      made.push(saved.made)
      if (result.file) renamed.push([result.file, saved.file.name])
    }
    const [first, ...further] = made.filter(({ kind }) => kind === 'word')
    return { files, note: [...notes].join(''), renamed, made: first ?? made[0] ?? null, further }
  }

  async function outcomeOf(accountId: AccountId, run: RunView): Promise<AgentOutcome | null> {
    const taken = await docs.agentOutcome(accountId, run.id)
    if (taken) return taken
    const taking = await docs.resultTries(accountId, run.id)
    if (!taking) return docs.agentOutcome(accountId, run.id)
    const endedMs = run.endedAt ? platform.clock.now().getTime() - Date.parse(run.endedAt) : Infinity
    const leftMs = DOCUMENT_WAIT_MS - endedMs
    if (leftMs <= 0 || taking.failures >= DOCUMENT_WAIT_ATTEMPTS) return null
    throw notYet(`documents has not taken run ${run.id} yet`, Math.min(Math.max(endedMs, DOCUMENT_LOOK_MS.least), DOCUMENT_LOOK_MS.most, leftMs))
  }

  async function resultFiles(accountId: AccountId, run: RunView, tried: Tried, until: number): Promise<Result | null> {
    if (!run.issueId) return null
    const taken = await outcomeOf(accountId, run)
    const result = await filesFrom(accountId, run, taken, tried, until)
    if (run.state === 'done' && taken && !taken.results.length && !taken.noDocument) return { files: run.files.map(fileOf), renamed: [], note: taken.unchanged ? `\n\n${taken.unchanged}` : '', changedNothing: true }
    if (!taken?.unchanged) return result
    return { ...(result ?? { files: run.files.map(fileOf), renamed: [] }), note: `${result?.note ?? ''}\n\n${taken.unchanged}` }
  }

  async function filesFrom(accountId: AccountId, run: RunView, taken: AgentOutcome | null, tried: Tried, until: number): Promise<Result | null> {
    const working = run.files.filter(f => WORKING_FILES.has(f.path))
    const plain: Result = { files: run.files.map(fileOf), note: '', renamed: [] }
    if (!taken) {
      log.warn('channels.document_not_ready', { runId: run.id, accountId, attempt: tried.attempt, waits: tried.waits })
      if (!working.length) return { ...plain, note: '\n\nLegan could not make the PowerPoint file yet.' }
      return { ...plain, note: '\n\nLegan could not make the Word or PowerPoint file yet, so its working file is attached instead.' }
    }
    const [first, ...rest] = taken.results
    if (!first) return taken.noDocument ? { ...plain, note: `\n\n${NO_DOCUMENT}` } : null
    if (rest.length || (first.why && first.document !== null)) return { ...(await eachResult(accountId, run, taken.results, tried, until)), checks: first.checks }
    const raw: Result = { ...plain, checks: first.checks }
    const documentId = taken.document
    if (documentId === null) return first.why ? { ...raw, note: `\n\n${first.why}` } : raw
    if (!taken.applied) {
      return { ...raw, note: notApplied(working.length > 0) }
    }
    const made = await exported(accountId, run, { document: documentId, version: first.version }, tried, until)
    if (!made) return raw
    if ('note' in made) return { ...raw, note: made.note }
    return { files: [...othersOf(run, taken.results), made.file], note: '', renamed: replaced(taken.results, working).map(from => [from, made.file.name]), checks: first.checks, made: made.made }
  }

  async function brokenPdfs(accountId: AccountId, run: RunView, until: number): Promise<RunView['files']> {
    const limit = AbortSignal.timeout(Math.max(0, Math.ceil(until - performance.now())))
    const read = await Promise.all(run.files.filter(isPdf).map(async file => ({ file, text: (await stored.meta(accountId, file.fileId as FileId, { until: limit }))?.text })))
    return read.flatMap(({ file, text }) => (text?.status === 'failed' && text.damaged ? [file] : []))
  }

  async function ownFile(accountId: AccountId, run: RunView, result: Result, tried: Tried, until: number): Promise<Result> {
    const own = await docs.ownDocument(accountId, run.id)
    const saved = own && (await exported(accountId, run, { document: own.document, version: null }, tried, until))
    if (!saved || !(await docs.ownDocument(accountId, run.id))) return result
    return 'note' in saved ? { ...result, note: result.note + saved.note } : { ...result, files: [...result.files, saved.file], made: saved.made }
  }

  async function filesToSend(accountId: AccountId, run: RunView, tried: Tried): Promise<Result | null> {
    const until = docs.messageDeadline()
    const broken = await brokenPdfs(accountId, run, until)
    const others = broken.length ? { ...run, files: run.files.filter(file => !broken.includes(file)) } : run
    const isDone = run.state === 'done'
    let made = await resultFiles(accountId, others, tried, until)
    if (broken.length && isDone && made?.changedNothing) made = await ownFile(accountId, others, made, tried, until)
    if (isDone) made = await withPdf(accountId, others, made, tried, until)
    if (!broken.length) return made
    const result = made ?? { files: others.files.map(fileOf), note: '', renamed: [] }
    const instead = result.made && !result.further?.length && !result.onlyWith ? { fileId: result.made.fileId, text: PDF_LINES.instead[result.made.kind] } : null
    const rest = instead?.text ?? PDF_LINES.notAttached(broken.length === 1, isDone && (await work.issueOf(accountId, run)) !== null)
    return { ...result, note: `\n\n${PDF_LINES.cantOpen(namesInSentence(broken.map(file => fileOf(file).name)), rest)}${result.note}`, ...(instead && { onlyWith: instead }) }
  }

  async function threads(accountId: AccountId, workItemId: string, asking: string[]): Promise<Array<Thread<unknown> & { confirmsEveryMessage: boolean; chats: boolean; repliesByMessage: boolean }>> {
    const row = await readThread(db, accountId, workItemId)
    if (!row) return []
    return asking.map(channel => {
      const { adapter } = channels.of(channel)
      return { accountId, workItemId, channel, address: adapter.address(row.columns), confirmsEveryMessage: adapter.confirmsEveryMessage, chats: adapter.chats, repliesByMessage: adapter.repliesByMessage }
    })
  }

  async function following(accountId: AccountId, workItemId: string): Promise<string[]> {
    const row = await readThread(db, accountId, workItemId)
    return row ? channels.all().filter(([, { adapter }]) => adapter.followsItem(row.columns)).map(([id]) => id) : []
  }

  async function label(accountId: AccountId, workItemId: string): Promise<string> {
    const title = oneLine((await records.issue(accountId, workItemId))?.title ?? '')
    return title ? `${workItemId} (${shortened(title, 60)})` : workItemId
  }

  async function opener({ accountId, repliesByMessage }: { accountId: AccountId; repliesByMessage: boolean }, workItemId: string): Promise<string> {
    const url = repliesByMessage && await links.page(accountId, `/issue/${workItemId}`)
    return url ? `\n\nOpen ${workItemId} in Legan: ${url}` : ''
  }

  async function home({ accountId, repliesByMessage }: { accountId: AccountId; repliesByMessage: boolean }): Promise<string> {
    const url = repliesByMessage && await links.page(accountId, '')
    return url ? `\n\nOpen Legan: ${url}` : ''
  }

  async function recordDelivery(accountId: AccountId, workItemId: string, runId: string, channel: string, what: Delivery['what'], result: Went, files: ReplyFile[], also: string) {
    const delivery = deliveryOf(channel, what, result)
    await records.addActivity(accountId, 'server:channels', {
      mutationId: `channels:delivery:${runId}${also}`,
      id: `act-reply-${runId}${also}`,
      entry: { issue: workItemId, kind: 'event', who: null, text: deliveryText(delivery, channels.of(channel).descriptor), at: platform.clock.now().toISOString(), attach: files.map(f => ({ fileId: f.fileId, name: f.name })), delivery },
    })
  }

  async function settled({ accountId, runId, converts }: Pick<RunSettled, 'accountId' | 'runId' | 'converts'>, tried: Tried): Promise<void> {
    const { rows } = await db.query<{ work_item_id: string; stopped_by: string | null; stopped_in: string | null }>('select work_item_id, stopped_by, (select channel from channels_inbound where id = stopped_by) as stopped_in from channels_runs where run_id = $1 and account_id = $2', [runId, accountId])
    const run = await work.get(accountId, runId as RunView['id'])
    if (!run || !['done', 'failed', 'stopped', 'waiting_input'].includes(run.state)) return
    if (!rows[0] && isStep(run.requestId)) return
    const workItemId = rows[0]?.work_item_id ?? (run.factory ? null : run.issueId)
    if (!workItemId) return
    const { messages, starting } = await steps.waiting(accountId, workItemId)
    const starts = run.state !== 'waiting_input'
    const held = starts && isEnded((await records.issue(accountId, workItemId))?.status) ? 0 : starting
    if (messages && starts) {
      const next: NextStep = { accountId, workItemId, converts: converts !== false || (await docs.handsText(accountId, workItemId, run.sessionId)) }
      await db.tx(tx => platform.outbox.add(tx, NEXT_TOPIC, runId, next))
    }
    const asking = rows[0] ? await channelsAsking(db, runId) : run.state === 'done' ? await following(accountId, workItemId) : []
    const isDeleted = async () => !(await records.issue(accountId, workItemId))
    const isListed = run.state === 'stopped' && !!rows[0]?.stopped_by && ((!run.unchecked && !held) || (await isDeleted()))
    const stoppedIn = rows[0]?.stopped_in ?? null
    const isToldThere = (t: { channel: string; chats: boolean }): boolean => (stoppedIn !== null && !channels.of(stoppedIn).adapter.chats ? t.channel === stoppedIn : t.chats)
    const to = (await threads(accountId, workItemId, asking)).filter(t => !(isListed && isToldThere(t)))
    if (!to.length) return
    const isHidden = async () => (await isDeleted()) || (await isPrivate(accountId, workItemId)) || (await work.closedRuns(accountId, [runId])).size > 0
    const read = async () => ({
      files: run.state === 'done' || run.unchecked ? await filesToSend(accountId, run, tried) : null,
      above: (run.state === 'waiting_input' && await work.textAbove(accountId, run.id)) || '',
    })
    let own: Awaited<ReturnType<typeof read>> | null = null
    const item = await label(accountId, workItemId)
    for (const [index, t] of to.entries()) {
      const fixed = async (): Promise<Outgoing> => ({ text: (await isDeleted()) ? DELETED : `Work on one of your issues ${ENDED_AS[run.state] ?? 'needs you'}. Open Legan to see it.${await home(t)}`, files: [], closed: true })
      const open = await opener(t, workItemId)
      if (!own && !(await isHidden())) own = await read()
      const words = !own || (await isHidden()) ? await fixed() : compose({ ...run, text: docs.toldOutside(run.text ?? '') }, item, held, own.files, open, t.repliesByMessage ? 'Reply to this message' : 'Send a message here', own.above, t.chats ? TELEGRAM_TEXT_LIMIT : Infinity)
      const also = index ? `:${t.channel}` : ''
      const key = replyKey(runId, index ? t.channel : null)
      const first = await sender.send(key, t, { ...words, isClosed: isHidden }, 'outside')
      const outgoing = first === 'cut' ? await fixed() : words
      const result = first === 'cut' ? await sender.send(key, t, outgoing, 'outside') : first
      const went = result === 'sent' && (await howItWent(db, accountId, key)).how === 'part' ? 'part' : result
      if (went !== 'deleted' && went !== 'cut') await recordDelivery(accountId, workItemId, runId, t.channel, WHAT[run.state] ?? 'failed', went, went === 'sent' && !(await wasClosed(db, key)) ? outgoing.files : [], also)
      log.info('channels.replied', { runId, workItemId, state: run.state, result, accountId })
    }
  }

  async function notice(n: Notice): Promise<void> {
    const from = await db.query<{ channel: string; notes: string[]; why: string | null; hasStopped: boolean }>("select channel, coalesce(outcome->'notes', '[]') as notes, outcome->>'why' as why, coalesce(outcome->>'stopped' = id, false) as \"hasStopped\" from channels_inbound where id = $1 and text_deleted_at is null", [n.inboundId])
    const [t] = await threads(n.accountId, n.workItemId, from.rows.map(r => r.channel))
    if (!t) return
    const key = keyOfNotice(n)
    const asNew = n.joined === 'newest' ? ' To make this a new issue instead, send /new and your request.' : ''
    const hasStopped = from.rows.some(row => row.hasStopped)
    const isNothing = !n.busy && n.quiet === true && !n.bare
    const isHowFar = n.busy && n.quiet === true && !n.bare
    if (n.isPrivate || (await isPrivate(n.accountId, n.workItemId))) {
      const saved = n.repeat ? 'You already sent this.' : 'Your message is saved, and Legan has not started on it.'
      const text = hasStopped ? 'Stopped the work on one of your issues. Open Legan to see it.' : isNothing ? 'Nothing you started is running on one of your issues. Open Legan to see it.' : isHowFar ? 'Legan has not finished your request yet. Open Legan to see it.' : n.runId ? 'Work on one of your issues has started. Open Legan to see it.' : `${saved} Its issue is private. Share the issue with Legan first, then ${n.refused ? 'send your message again' : n.bare ? 'reply to this message' : 'write again'} to go on.${asNew}`
      await sender.send(key, t, { text: text + (await home(t)), files: [], closed: true }, 'legan')
      return
    }
    const run = n.runId ? await work.get(n.accountId, n.runId as RunView['id']) : null
    const item = await label(n.accountId, n.workItemId)
    const open = await opener(t, n.workItemId)
    const line = await waitingLine(n.accountId, run)
    const told = line && run && (await tellWaitingOnce(n.accountId, run, key)) ? line : null
    const said = from.rows.flatMap(row => row.notes)
    const notes = said.length && !n.late ? `\n\n${said.join('\n')}` : ''
    const instead = asNew || (n.instead && !(await isPrivate(n.accountId, n.instead)) ? ` To add this to ${n.instead} instead, reply to my last message about ${n.instead}.` : '')
    const again = n.again && run ? await work.get(n.accountId, n.again as RunView['id']) : null
    const lost = again?.chosen.filter(id => !run?.chosen.includes(id)).length ?? 0
    const without = lost ? ` This time I can’t change the document${lost > 1 ? 's' : ''} from before.` : ''
    let text: string | null = null
    if (hasStopped) {
      text = `Stopped ${item}. Reply with what to do next.`
    } else if (isNothing) {
      text = `Nothing you started is running on ${item}. Reply with what to do next.`
    } else if (n.repeat) {
      text = `You already sent this. It is ${item}.`
    } else if (n.refused) {
      text = (from.rows.flatMap(row => row.why ?? []).join('').replace(ITEM, () => item) + (n.busy ? '' : notes)).trim()
    } else if (n.bare && (n.quiet || n.tooLarge)) {
      text = said.join('\n') || null
    } else if (n.bare) {
      text = askWhatToDo(item, n.created) + (open ? orUseATool(docs.toolsFor(n.came ?? [])) : '') + notes
    } else if (isHowFar) {
      const current = n.blockedBy ? await work.get(n.accountId, n.blockedBy as RunView['id']) : null
      const why = await waitingLine(n.accountId, current)
      text = current && current.state !== 'queued' ? `Legan is still working on ${item}.` : `${item} has not started yet.${why ? ` ${why}` : ''}`
    } else if (n.busy) {
      const blocking = n.blockedBy ? await work.get(n.accountId, n.blockedBy as RunView['id']) : null
      if (isEnded((await records.issue(n.accountId, n.workItemId))?.status)) text = `Your message is saved on ${item}, which was closed as canceled or a duplicate. When its current work finishes, reply again and Legan will act on it.${instead}${notes}`
      else text = blocking?.state === 'queued'
        ? `Your message is saved on ${item}, which has not started yet. Legan starts on it when the current request is done.${instead}${notes}`
        : `Legan is still working on ${item}. Your message is saved on it, and Legan starts on it when the current work finishes.${instead}${notes}`
    } else if (again && run && !line && (run.state === 'queued' || run.state === 'running')) {
      text = `I’m working on ${n.workItemId} again.${without}${notes}`
    } else if (t.confirmsEveryMessage) {
      if (line) text = `Got it. ${n.created ? `This is a new issue, ${item}.` : `Added to ${item}.`}${told ? ` ${told}` : ''}${without}${instead}${notes}`
      else text = `${n.created ? `Got it. This is a new issue, ${item}, and Legan is working on it.` : `Got it. Added to ${item}.`}${instead}${notes}`
    } else if (told || without || notes) {
      text = `${n.created ? `Legan saved your request as ${item}.` : `Legan added your message to ${item}.`}${told ? ` ${told}` : ''}${without}${notes}`
    }
    if (!text) return
    const result = await sender.send(key, t, { text: text + open, files: [], ...(n.bare && !n.quiet && !n.created && !n.refused && { askingAbout: n.inboundId }) }, 'legan', n.inboundId)
    log.info('channels.noticed', { inboundId: n.inboundId, workItemId: n.workItemId, waiting: told !== null, result, accountId: n.accountId })
  }

  async function waiting(w: RunWaiting): Promise<void> {
    const { rows } = await db.query<{ work_item_id: string }>('select work_item_id from channels_runs where run_id = $1 and account_id = $2', [w.runId, w.accountId])
    const workItemId = rows[0]?.work_item_id
    if (!workItemId) return
    const run = await work.get(w.accountId, w.runId)
    const line = await waitingLine(w.accountId, run)
    if (!run || !line) return
    if (w.gone && !(await records.issue(w.accountId, workItemId))) return
    const [t] = await threads(w.accountId, workItemId, await channelsAsking(db, w.runId))
    if (!t) return
    const key = w.gone ? goneKey(w.runId) : waitingKey(w.runId)
    if (!(await (w.gone ? tellGoneOnce : tellWaitingOnce)(w.accountId, run, key))) return
    const outgoing: Outgoing = (await isPrivate(w.accountId, workItemId))
      ? { text: `Work on one of your issues has not started yet. ${line}${await home(t)}`, files: [], closed: true }
      : { text: `${await label(w.accountId, workItemId)} has not started yet. ${line}${await opener(t, workItemId)}`, files: [] }
    const about = w.gone ? (await db.query<{ id: string }>('select id from channels_inbound where run_id = $1 and account_id = $2 order by text_deleted_at is not null, seq desc limit 1', [w.runId, w.accountId])).rows[0]?.id : undefined
    const result = await sender.send(key, t, outgoing, 'legan', about)
    log.info('channels.waiting_told', { runId: w.runId, workItemId, cause: w.cause, result, accountId: w.accountId })
  }

  async function tells(accountId: AccountId, run: RunView): Promise<boolean> {
    if (run.state === 'lost') return false
    const { rows } = await db.query<{ work_item_id: string }>('select work_item_id from channels_runs where run_id = $1 and account_id = $2', [run.id, accountId])
    if (rows[0]) return (await threads(accountId, rows[0].work_item_id, await channelsAsking(db, run.id))).length > 0
    if (isStep(run.requestId)) return true
    return run.state === 'done' && !run.factory && run.issueId !== null && (await following(accountId, run.issueId)).length > 0
  }

  return { settled, notice, waiting, tells }
}
