import type { VersionChecks } from '../../../../shared/index.ts'
import type { AccountId, FileId, Platform } from '../../platform/index.ts'
import { READ_BACK_FILES, type AgentOutcome, type DocumentsHandle } from '../documents/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { Agent, RunsHandle, RunView } from '../runs/index.ts'
import type { ActivityEntry, WorkspaceHandle } from '../workspace/index.ts'
import type { Channels, Descriptor, Outgoing, SendResult, Thread } from './channel.ts'
import { checkList } from './checkList.ts'
import { noticeKey, replyKey, waitingKey } from './keys.ts'
import { COMPUTERS_PAGE, type Links } from './links.ts'
import { asksForPdf, NO_PDF, pdfBeside, type WordFile } from './pdf.ts'
import type { Notice } from './process.ts'
import type { Sender } from './send.ts'
import { isEnded, isStep, NEXT_TOPIC, type NextStep, type Steps } from './steps.ts'
import { askedFor, channelsAsking, readThread } from './store.ts'
import { TELEGRAM_TEXT_LIMIT } from './text.ts'

export const DOCUMENT_WAIT_ATTEMPTS = 6

const SESSIONS = 'agentSessions'

type Began = { id: string; state: string; startedAt: string }

const WORKING_FILES = new Set(READ_BACK_FILES)

type QueuedCause = NonNullable<RunView['queuedCause']>
export type RunWaiting = { runId: RunView['id']; accountId: AccountId; cause: QueuedCause }

const AGENT_NAMES: Record<Agent, string> = { claude: 'Claude Code', codex: 'Codex' }

const UNTIL_IT_STARTS: Partial<Record<QueuedCause, (agent: string) => string>> = {
  no_computer: () => 'No computer is connected to Legan yet, so it starts by itself once you connect one in Router.',
  all_offline: () => 'None of your computers is online right now, so it starts by itself as soon as one is back online.',
  all_paused: () => 'Your online computers are paused, so it starts by itself once you resume one in Router.',
  agent_not_ready: agent => `${agent} is not ready on any online computer, so it starts by itself once it is ready on one.`,
}

export function untilItStarts(run: RunView | null): string | null {
  if (run?.state !== 'queued' || !run.queuedCause) return null
  if (run.queuedCause === 'agent_not_ready' && run.mode === 'outside') return `${AGENT_NAMES[run.agent]} is not ready on any online computer. Only ${AGENT_NAMES[run.agent]} may do this work for now, because it includes a file or text from someone else. Set it up on a computer, and the work starts by itself.`
  return UNTIL_IT_STARTS[run.queuedCause]?.(AGENT_NAMES[run.agent]) ?? run.queuedReason ?? 'It has not started yet.'
}

type ReplyFile = Outgoing['files'][number]

type Delivery = NonNullable<ActivityEntry['delivery']>

const WHAT: Record<string, Delivery['what']> = { done: 'result', waiting_input: 'question', stopped: 'stopped', failed: 'failed' }

const NAMED: Record<Delivery['what'], string> = { result: 'the result', question: 'Legan’s question', stopped: 'the notice that the work was stopped', failed: 'the notice that the work could not finish' }

export function deliveryOf(channel: string, what: Delivery['what'], result: Exclude<SendResult, 'deleted'>): Delivery {
  if (result === 'sent') return { channel, what, outcome: 'sent', reason: null }
  if (result === 'unknown') return { channel, what, outcome: 'unknown', reason: 'lost_contact' }
  return { channel, what, outcome: 'not_sent', reason: result === 'refused' ? 'refused' : 'not_connected' }
}

export function deliveryText(d: Delivery, said: Descriptor): string {
  const named = NAMED[d.what]
  if (d.outcome === 'sent') return `Sent ${named} ${said.via}.`
  if (d.outcome === 'unknown') return `Legan lost contact with ${said.label} while sending ${named}, so it may not have arrived.`
  if (d.reason === 'refused') return `Could not send ${named} ${said.via} because ${said.label} refused it.`
  return `Could not send ${named} ${said.via} because ${said.label} is not connected to Legan.`
}

const short = (text: string, max: number) => (text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text)

const fileOf = (f: RunView['files'][number]): ReplyFile => ({ fileId: f.fileId as FileId, name: f.path.split('/').at(-1) ?? f.path })

type Result = { files: ReplyFile[]; note: string; renamed: Array<[string, string]>; checks?: VersionChecks | null; word?: WordFile | null }

const wordFile = (document: string, version: number | null, { fileName, outside }: { fileName: string; outside: boolean }): WordFile | null => (fileName.endsWith('.docx') ? { document, version, outside } : null)

const replaced = (results: AgentOutcome['results'], working: RunView['files']): string[] => {
  const named = results.flatMap(r => (r.file ? [r.file] : []))
  return named.length ? named : working.length === 1 && working[0] ? [working[0].path] : []
}

const renamedIn = (text: string, renamed: Result['renamed']) => renamed.reduce((out, [from, to]) => out.split(from).join(to), text)

const UNCHECKED = 'Legan did not finish checking the report against your files, so look it over before you use it.'

const NOTICE_ROOM = 300

const notApplied = (attached: boolean) =>
  `\n\nThe document was edited while Legan worked, so Legan’s version was not applied. ${attached ? 'Its working file is attached, and the work item has both versions.' : 'The work item has both versions.'}`

const attached = (files: readonly ReplyFile[]) => (files.length ? `\n\nAttached: ${files.map(f => f.name).join(', ')}.` : '')

function compose(run: RunView, item: string, waiting: number, result: Result | null, open: string, again: string): Outgoing {
  const sent = waiting === 1 ? 'the message you sent' : `the ${waiting} messages you sent`
  const later = waiting ? `\n\nLegan now starts on ${sent} in the meantime.` : ''
  if (run.state === 'done') {
    const files = result?.files ?? run.files.map(fileOf)
    const unchecked = run.unchecked ? `\n\n${UNCHECKED}` : ''
    const said = renamedIn(run.text?.trim() || `Done: ${item}.`, result?.renamed ?? [])
    const before = said + (result?.note ?? '') + unchecked
    const after = later + attached(files) + open
    const checks = checkList(result?.checks ?? null, { unchecked: run.unchecked, room: TELEGRAM_TEXT_LIMIT - NOTICE_ROOM - before.length - after.length })
    return { text: before + checks + after, files }
  }
  if (run.state === 'waiting_input') return { text: `Legan has a question about ${item}:\n\n${run.question?.trim() || 'It needs more detail from you to continue.'}\n\n${again} with your answer.${waiting ? ` Legan reads ${sent} in the meantime together with it.` : ''}${open}`, files: [] }
  if (run.unchecked && result?.files.length) {
    const ended = run.state === 'stopped' ? `The work on ${item} was stopped` : `Legan could not finish ${item}`
    return { text: `${ended}, but the file was already written. ${UNCHECKED}${result.note}${later}${attached(result.files)}${open}`, files: result.files }
  }
  if (run.state === 'stopped') return { text: `The work on ${item} was stopped. ${again} to start it again.${later}${open}`, files: [] }
  const why = run.error?.trim() ? `: ${short(run.error.trim(), 300)}` : '.'
  return { text: `Legan could not finish ${item}${atLimit(run)}${why}\n\n${again} to try again, or open ${item} in Legan.${later}${open}`, files: [] }
}

const LIMITS: Partial<Record<string, string>> = { five_hour: 'five-hour ', seven_day: 'weekly ', seven_day_opus: 'weekly Opus ', seven_day_sonnet: 'weekly Sonnet ' }

const atLimit = ({ reason, limit }: RunView) => (reason === 'plan_limit' ? `. It stopped at your plan’s ${LIMITS[limit?.window ?? ''] ?? ''}limit` : '')

const ENDED_AS: Record<string, string> = { done: 'is done', stopped: 'was stopped', failed: 'could not finish' }

const askWhatToDo = (item: string, created: boolean): string =>
  `${created ? `Legan saved this as ${item}` : `Legan added this to ${item}`} and has not started work, because your message does not say what to do. What should Legan do with it? Reply with what you want, for example “Summarise it” or “Draft an answer”.`

const either = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0])

const orUseATool = (names: string[]): string => (names.length ? `\n\nOr open it in Legan and choose “Use a tool”: ${either(names.map(name => `“${name}”`))}.` : '')

export type Replies = ReturnType<typeof createReplies>

export type ReplyDeps = { platform: Platform; records: WorkspaceHandle; work: RunsHandle; sender: Sender; steps: Steps; channels: Channels; docs: DocumentsHandle; stored: FilesHandle; links: Links }

export function createReplies({ platform, records, work, sender, steps, channels, docs, stored, links }: ReplyDeps) {
  const { db, log } = platform

  async function waitingLine(accountId: AccountId, run: RunView | null): Promise<string | null> {
    const line = untilItStarts(run)
    if (!line || run?.queuedCause !== 'no_computer') return line
    const add = await links.page(accountId, COMPUTERS_PAGE)
    return add ? `${line}\n\nAdd a computer: ${add}` : line
  }

  async function tellWaitingOnce(accountId: AccountId, runId: string, key: string): Promise<boolean> {
    const { rowCount } = await db.query(
      'update channels_runs set waiting_told_by = $3 where run_id = $1 and account_id = $2 and (waiting_told_by is null or waiting_told_by = $3)',
      [runId, accountId, key],
    )
    return rowCount === 1
  }

  async function eachResult(accountId: AccountId, run: RunView, results: AgentOutcome['results']): Promise<Result> {
    const files = run.files.filter(f => !WORKING_FILES.has(f.path)).map(fileOf)
    const renamed: Result['renamed'] = []
    let note = ''
    let word: WordFile | null = null
    for (const [i, result] of results.entries()) {
      const working = run.files.filter(f => f.path === result.file).map(fileOf)
      if (result.document === null) {
        files.push(...working)
        continue
      }
      if (!result.applied) {
        files.push(...working)
        note = notApplied(working.length > 0)
        continue
      }
      const exported = await docs.exportFor(accountId, result.document, result.version)
      if (!exported) {
        files.push(...working)
        continue
      }
      const file = await stored.put(accountId, { name: exported.fileName, body: exported.bytes, source: 'export', outside: exported.outside, idempotencyKey: i === 0 ? `channels:export:${run.id}` : `channels:export:${run.id}:${i + 1}` })
      files.push({ fileId: file.id, name: exported.fileName })
      word ??= wordFile(result.document, result.version, exported)
      if (result.file) renamed.push([result.file, exported.fileName])
    }
    return { files, note, renamed, word }
  }

  async function resultFiles(accountId: AccountId, run: RunView, attempt: number): Promise<Result | null> {
    if (!run.issueId) return null
    const working = run.files.filter(f => WORKING_FILES.has(f.path))
    const others = run.files.filter(f => !WORKING_FILES.has(f.path)).map(fileOf)
    const plain: Result = { files: run.files.map(fileOf), note: '', renamed: [] }
    const taken = await docs.agentOutcome(accountId, run.id)
    if (!taken) {
      if (attempt < DOCUMENT_WAIT_ATTEMPTS) throw new Error(`documents has not taken run ${run.id} yet`)
      log.warn('channels.document_not_ready', { runId: run.id, accountId })
      if (!working.length) return { ...plain, note: '\n\nThe PowerPoint file was not ready. Open the work item in Legan for the deck.' }
      return { ...plain, note: '\n\nThe Word or PowerPoint file was not ready, so Legan’s working file is attached instead. Open the work item in Legan for the document.' }
    }
    const [first, ...rest] = taken.results
    if (!first) return null
    if (rest.length) return { ...(await eachResult(accountId, run, taken.results)), checks: first.checks }
    const raw: Result = { ...plain, checks: first.checks }
    const documentId = taken.document
    if (documentId === null) return raw
    if (!taken.applied) {
      return { ...raw, note: notApplied(working.length > 0) }
    }
    const exported = await docs.exportFor(accountId, documentId, first.version)
    if (!exported) return raw
    const file = await stored.put(accountId, { name: exported.fileName, body: exported.bytes, source: 'export', outside: exported.outside, idempotencyKey: `channels:export:${run.id}` })
    return { files: [...others, { fileId: file.id, name: exported.fileName }], note: '', renamed: replaced(taken.results, working).map(from => [from, exported.fileName]), checks: first.checks, word: wordFile(documentId, first.version, exported) }
  }

  async function sinceLastDone(accountId: AccountId, run: RunView): Promise<string[]> {
    const sessions = await records.list(accountId, SESSIONS, { fields: ['issue', 'runs'] })
    const all = sessions.flatMap(({ data }) => (data && data['issue'] === run.issueId && Array.isArray(data['runs']) ? (data['runs'] as Began[]) : [])).toSorted((a, b) => a.startedAt.localeCompare(b.startedAt))
    const before = all.slice(0, Math.max(0, all.findIndex(r => r.id === run.id)))
    return [...before.slice(before.findLastIndex(r => r.state === 'done') + 1).map(r => r.id), run.id]
  }

  async function withPdf(accountId: AccountId, run: RunView, result: Result | null): Promise<Result | null> {
    if (!result?.word) return result
    const said = await askedFor(db, accountId, await sinceLastDone(accountId, run))
    if (!said.some(({ channel, payload }) => asksForPdf(channels.of(channel).adapter.ownWords(payload)))) return result
    const pdf = await pdfBeside({ docs, stored, log }, accountId, run.id, result.word)
    return pdf ? { ...result, files: [...result.files, pdf] } : { ...result, note: result.note + NO_PDF }
  }

  async function threads(accountId: AccountId, workItemId: string, asking: string[]): Promise<Array<Thread<unknown> & { confirmsEveryMessage: boolean; repliesByMessage: boolean }>> {
    const row = await readThread(db, accountId, workItemId)
    if (!row) return []
    return asking.map(channel => {
      const { adapter } = channels.of(channel)
      return { accountId, workItemId, channel, address: adapter.address(row.columns), confirmsEveryMessage: adapter.confirmsEveryMessage, repliesByMessage: adapter.repliesByMessage }
    })
  }

  async function following(accountId: AccountId, workItemId: string): Promise<string[]> {
    const row = await readThread(db, accountId, workItemId)
    return row ? channels.all().filter(([, { adapter }]) => adapter.followsItem(row.columns)).map(([id]) => id) : []
  }

  async function label(accountId: AccountId, workItemId: string): Promise<string> {
    const title = (await records.issue(accountId, workItemId))?.title ?? ''
    return title ? `${workItemId} (${short(title, 60)})` : workItemId
  }

  async function isPrivate(accountId: AccountId, workItemId: string): Promise<boolean> {
    const issue = (await records.get(accountId, 'issues', workItemId))?.data
    return !!issue && !records.leganMayRead(issue)
  }

  async function opener({ accountId, repliesByMessage }: { accountId: AccountId; repliesByMessage: boolean }, workItemId: string): Promise<string> {
    const url = repliesByMessage && await links.page(accountId, `/issue/${workItemId}`)
    return url ? `\n\nOpen ${workItemId} in Legan: ${url}` : ''
  }

  async function home({ accountId, repliesByMessage }: { accountId: AccountId; repliesByMessage: boolean }): Promise<string> {
    const url = repliesByMessage && await links.page(accountId, '')
    return url ? `\n\nOpen Legan: ${url}` : ''
  }

  async function recordDelivery(accountId: AccountId, workItemId: string, runId: string, channel: string, what: Delivery['what'], result: Exclude<SendResult, 'deleted'>, files: ReplyFile[], also: string) {
    const delivery = deliveryOf(channel, what, result)
    await records.addActivity(accountId, 'server:channels', {
      mutationId: `channels:delivery:${runId}${also}`,
      id: `act-reply-${runId}${also}`,
      entry: { issue: workItemId, kind: 'event', who: null, text: deliveryText(delivery, channels.of(channel).descriptor), at: platform.clock.now().toISOString(), attach: files.map(f => ({ fileId: f.fileId, name: f.name })), delivery },
    })
  }

  async function settled(accountId: AccountId, runId: string, attempt: number): Promise<void> {
    const { rows } = await db.query<{ work_item_id: string }>('select work_item_id from channels_runs where run_id = $1 and account_id = $2', [runId, accountId])
    const run = await work.get(accountId, runId as RunView['id'])
    if (!run || !['done', 'failed', 'stopped', 'waiting_input'].includes(run.state)) return
    if (!rows[0] && isStep(run.requestId)) return
    const workItemId = rows[0]?.work_item_id ?? (run.factory ? null : run.issueId)
    if (!workItemId) return
    const left = await steps.waiting(accountId, workItemId)
    const starts = run.state !== 'waiting_input'
    const held = starts && isEnded((await records.issue(accountId, workItemId))?.status) ? 0 : left
    if (left && starts) await db.tx(tx => platform.outbox.add(tx, NEXT_TOPIC, runId, { accountId, workItemId } satisfies NextStep))
    const asking = rows[0] ? await channelsAsking(db, runId) : run.state === 'done' ? await following(accountId, workItemId) : []
    const to = await threads(accountId, workItemId, asking)
    if (!to.length) return
    const hidden = await isPrivate(accountId, workItemId)
    const made = !hidden && (run.state === 'done' || run.unchecked) ? await resultFiles(accountId, run, attempt) : null
    const files = run.state === 'done' ? await withPdf(accountId, run, made) : made
    const item = await label(accountId, workItemId)
    for (const [index, t] of to.entries()) {
      const outgoing = hidden ? { text: `Work on one of your issues ${ENDED_AS[run.state] ?? 'needs you'}. Open Legan to see it.${await home(t)}`, files: [] } : compose(run, item, held, files, await opener(t, workItemId), t.repliesByMessage ? 'Reply to this message' : 'Send a message here')
      const also = index ? `:${t.channel}` : ''
      const result = await sender.send(replyKey(runId, index ? t.channel : null), t, outgoing, 'outside')
      if (result !== 'deleted') await recordDelivery(accountId, workItemId, runId, t.channel, WHAT[run.state] ?? 'failed', result, result === 'sent' ? outgoing.files : [], also)
      log.info('channels.replied', { runId, workItemId, state: run.state, result, accountId })
    }
  }

  async function notice(n: Notice): Promise<void> {
    const from = await db.query<{ channel: string; notes: string[] }>("select channel, coalesce(outcome->'notes', '[]') as notes from channels_inbound where id = $1 and text_deleted_at is null", [n.inboundId])
    const [t] = await threads(n.accountId, n.workItemId, from.rows.map(r => r.channel))
    if (!t) return
    const key = noticeKey(n.inboundId, n.isPrivate ? 'private' : n.late ? 'late' : null)
    const asNew = n.joined === 'newest' ? ' To make this a new task instead, send /new and your request.' : ''
    if (n.isPrivate || (await isPrivate(n.accountId, n.workItemId))) {
      const saved = n.repeat ? 'You already sent this.' : 'Your message is saved, and Legan has not started on it.'
      const text = n.runId ? 'Work on one of your issues has started. Open Legan to see it.' : `${saved} Its issue is private. Share the issue with Legan first, then ${n.bare ? 'reply to this message' : 'write again'} to go on.${asNew}`
      await sender.send(key, t, { text: text + (await home(t)), files: [] }, 'legan')
      return
    }
    const run = n.runId ? await work.get(n.accountId, n.runId as RunView['id']) : null
    const item = await label(n.accountId, n.workItemId)
    const open = await opener(t, n.workItemId)
    const line = await waitingLine(n.accountId, run)
    const told = line && run && (await tellWaitingOnce(n.accountId, run.id, key)) ? line : null
    const said = from.rows.flatMap(row => row.notes)
    const notes = said.length && !n.late ? `\n\n${said.join('\n')}` : ''
    const instead = asNew || (n.instead && !(await isPrivate(n.accountId, n.instead)) ? ` To add this to ${n.instead} instead, reply to my last message about ${n.instead}.` : '')
    let text: string | null = null
    if (n.repeat) {
      text = `You already sent this. It is ${item}.`
    } else if (n.bare && n.quiet) {
      text = said.join('\n') || null
    } else if (n.bare) {
      text = askWhatToDo(item, n.created) + (open ? orUseATool(docs.toolsFor(n.came ?? [])) : '') + notes
    } else if (n.busy) {
      const blocking = n.blockedBy ? await work.get(n.accountId, n.blockedBy as RunView['id']) : null
      if (isEnded((await records.issue(n.accountId, n.workItemId))?.status)) text = `Your message is saved on ${item}, which was closed as cancelled or a duplicate. When its current work finishes, reply again and Legan will act on it.${instead}${notes}`
      else text = blocking?.state === 'queued'
        ? `Your message is saved on ${item}, which has not started yet. Legan starts on it when the current request is done.${instead}${notes}`
        : `Legan is still working on ${item}. Your message is saved on it, and Legan starts on it when the current work finishes.${instead}${notes}`
    } else if (t.confirmsEveryMessage) {
      if (line) text = `Got it. ${n.created ? `This is a new task, ${item}.` : `Added to ${item}.`}${told ? ` ${told}` : ''}${instead}${notes}`
      else text = `${n.created ? `Got it. This is a new task, ${item}, and Legan is working on it.` : `Got it. Added to ${item}.`}${instead}${notes}`
    } else if (told || notes) {
      text = `${n.created ? `Legan saved your request as work item ${item}.` : `Legan added your message to ${item}.`}${told ? ` ${told}` : ''}${notes}`
    }
    if (!text) return
    const result = await sender.send(key, t, { text: text + open, files: [] }, 'legan', n.inboundId)
    log.info('channels.noticed', { inboundId: n.inboundId, workItemId: n.workItemId, waiting: told !== null, result, accountId: n.accountId })
  }

  async function waiting(w: RunWaiting): Promise<void> {
    const { rows } = await db.query<{ work_item_id: string }>('select work_item_id from channels_runs where run_id = $1 and account_id = $2', [w.runId, w.accountId])
    const workItemId = rows[0]?.work_item_id
    if (!workItemId) return
    const run = await work.get(w.accountId, w.runId)
    const line = await waitingLine(w.accountId, run)
    if (!line) return
    const [t] = await threads(w.accountId, workItemId, await channelsAsking(db, w.runId))
    if (!t) return
    const key = waitingKey(w.runId)
    if (!(await tellWaitingOnce(w.accountId, w.runId, key))) return
    const result = await sender.send(key, t, { text: (await isPrivate(w.accountId, workItemId)) ? `Work on one of your issues has not started yet. ${line}${await home(t)}` : `${await label(w.accountId, workItemId)} has not started yet. ${line}${await opener(t, workItemId)}`, files: [] }, 'legan')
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
