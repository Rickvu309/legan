import type { AccountId, FileId, Platform } from '../../platform/index.ts'
import { FILE_FOR, VERSIONS_COLLECTION, type DocumentsHandle } from '../documents/index.ts'
import type { FilesHandle } from '../files/index.ts'
import { ACTIVITY_COLLECTION, type RunsHandle, type RunView } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Notice } from './process.ts'
import type { Outgoing, Sender, Thread } from './send.ts'

type ThreadRow = {
  channel: 'email' | 'telegram'
  chat_id: string | null
  person_message_id: string | null
  email_to: string | null
  email_subject: string | null
  email_last_message_id: string | null
  email_references: string[]
  busy_inbound: string[]
}

export const DOCUMENT_WAIT_ATTEMPTS = 6

const WORKING_FILES = new Set(Object.values(FILE_FOR))

type ReplyFile = Outgoing['files'][number]

const short = (text: string, max: number) => (text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text)

const fileOf = (f: RunView['files'][number]): ReplyFile => ({ fileId: f.fileId as FileId, name: f.path.split('/').at(-1) ?? f.path })

function compose(run: RunView, item: string, busy: boolean, result: { files: ReplyFile[]; note: string } | null): Outgoing {
  const later = busy ? '\n\nA message you sent while Legan was working is saved on the work item. Reply again if you want Legan to act on it.' : ''
  if (run.state === 'done') {
    const files = result?.files ?? run.files.map(fileOf)
    return { text: (run.text?.trim() || `Done: ${item}.`) + (result?.note ?? '') + later, files }
  }
  if (run.state === 'waiting_input') return { text: `Legan has a question about ${item}:\n\n${run.question?.trim() || 'It needs more detail from you to continue.'}\n\nReply to this message with your answer.${later}`, files: [] }
  if (run.state === 'stopped') return { text: `The work on ${item} was stopped. Reply to this message to start it again.${later}`, files: [] }
  const why = run.error?.trim() ? `: ${short(run.error.trim(), 300)}` : '.'
  return { text: `Legan could not finish ${item}${why}\n\nReply to this message to try again, or open ${item} in Legan.${later}`, files: [] }
}

export type ReplyDeps = { platform: Platform; records: WorkspaceHandle; work: RunsHandle; sender: Sender; docs: DocumentsHandle; stored: FilesHandle }

export function createReplies({ platform, records, work, sender, docs, stored }: ReplyDeps) {
  const { db, log } = platform

  async function appliedVersion(accountId: AccountId, documentId: string, n: unknown): Promise<boolean> {
    const versions = await records.list(accountId, VERSIONS_COLLECTION)
    return versions.some(v => !v.deleted && v.data?.['document'] === documentId && v.data['n'] === n && v.data['applied'] === true)
  }

  async function resultFiles(accountId: AccountId, run: RunView, attempt: number): Promise<{ files: ReplyFile[]; note: string } | null> {
    const working = run.files.filter(f => WORKING_FILES.has(f.path))
    if (!working.length || !run.issueId) return null
    const others = run.files.filter(f => !WORKING_FILES.has(f.path)).map(fileOf)
    const raw = { files: run.files.map(fileOf), note: '' }
    const taken = await records.get(accountId, ACTIVITY_COLLECTION, `act-${run.id}-document`)
    if (!taken || taken.deleted) {
      if (attempt < DOCUMENT_WAIT_ATTEMPTS) throw new Error(`documents has not taken run ${run.id} yet`)
      log.warn('channels.document_not_ready', { runId: run.id, accountId })
      return { ...raw, note: '\n\nThe Word or PowerPoint file was not ready, so Legan’s working file is attached instead. Open the work item in Legan for the document.' }
    }
    const documentId = taken.data?.['document']
    if (typeof documentId !== 'string') return raw
    if (!(await appliedVersion(accountId, documentId, taken.data?.['version']))) {
      return { ...raw, note: '\n\nThe document was edited while Legan worked, so Legan’s version was not applied. Its working file is attached, and the work item has both versions.' }
    }
    const exported = await docs.exportFor(accountId, documentId)
    if (!exported) return raw
    const file = await stored.put(accountId, { name: exported.fileName, body: exported.bytes, source: 'export', idempotencyKey: `channels:export:${run.id}` })
    return { files: [...others, { fileId: file.id, name: exported.fileName }], note: '' }
  }

  async function thread(accountId: AccountId, workItemId: string): Promise<(Thread & { busy: string[] }) | null> {
    const { rows } = await db.query<ThreadRow>(
      'select channel, chat_id, person_message_id, email_to, email_subject, email_last_message_id, email_references, busy_inbound from channels_threads where account_id = $1 and work_item_id = $2',
      [accountId, workItemId],
    )
    const row = rows[0]
    if (!row) return null
    return {
      accountId,
      workItemId,
      channel: row.channel,
      chatId: row.chat_id === null ? null : Number(row.chat_id),
      personMessageId: row.person_message_id === null ? null : Number(row.person_message_id),
      emailTo: row.email_to,
      emailSubject: row.email_subject,
      emailLastMessageId: row.email_last_message_id,
      emailReferences: row.email_references,
      busy: row.busy_inbound,
    }
  }

  async function label(accountId: AccountId, workItemId: string): Promise<string> {
    const issue = await records.get(accountId, 'issues', workItemId)
    const title = typeof issue?.data?.['title'] === 'string' ? issue.data['title'] : ''
    return title ? `${workItemId} (${short(title, 60)})` : workItemId
  }

  async function settled(accountId: AccountId, runId: string, attempt: number): Promise<void> {
    const { rows } = await db.query<{ work_item_id: string }>('select work_item_id from channels_runs where run_id = $1 and account_id = $2', [runId, accountId])
    const workItemId = rows[0]?.work_item_id
    if (!workItemId) return
    const run = await work.get(accountId, runId as RunView['id'])
    if (!run || !['done', 'failed', 'stopped', 'waiting_input'].includes(run.state)) return
    const t = await thread(accountId, workItemId)
    if (!t) return
    const files = run.state === 'done' ? await resultFiles(accountId, run, attempt) : null
    const result = await sender.send(`channels:reply:${runId}`, t, compose(run, await label(accountId, workItemId), t.busy.length > 0, files))
    if (t.busy.length) await db.query('update channels_threads set busy_inbound = busy_inbound - $3::text[] where account_id = $1 and work_item_id = $2', [accountId, workItemId, t.busy])
    log.info('channels.replied', { runId, workItemId, state: run.state, result, accountId })
  }

  async function notice(n: Notice): Promise<void> {
    const t = await thread(n.accountId, n.workItemId)
    if (!t) return
    const run = n.runId ? await work.get(n.accountId, n.runId as RunView['id']) : null
    const item = await label(n.accountId, n.workItemId)
    const waiting = run?.state === 'queued' && run.queuedReason ? `\n\nIt has not started yet: ${run.queuedReason}` : ''
    const notes = n.notes.length ? `\n\n${n.notes.join('\n')}` : ''
    let text: string | null = null
    if (n.busy) text = `Legan is still working on ${item}. Your message is saved on it. When the current work finishes, reply again and Legan will act on it.${notes}`
    else if (t.channel === 'telegram') text = `${n.created ? `Got it. Legan is working on this as ${item}.` : `Got it. Added to ${item}.`}${waiting}${notes}`
    else if (waiting || notes) text = `${n.created ? `Legan saved your request as ${item}.` : `Legan added your message to ${item}.`}${waiting}${notes}`
    if (n.busy && t.channel === 'email') text = null
    if (!text) return
    const result = await sender.send(`channels:notice:${n.inboundId}`, t, { text, files: [] })
    log.info('channels.noticed', { inboundId: n.inboundId, workItemId: n.workItemId, result, accountId: n.accountId })
  }

  return { settled, notice }
}
