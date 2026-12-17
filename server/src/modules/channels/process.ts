import PostalMime from 'postal-mime'
import { HttpError, type AccountId, type Platform, type Tx } from '../../platform/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { Agent, RunsHandle, RunView } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Queue, InboundClaim } from './queue.ts'
import type { Bots } from './bots.ts'
import { inputPaths, stripQuoted, titleFrom } from './text.ts'

export const NOTICE_TOPIC = 'channels.notice'
export const SETTINGS_COLLECTION = 'settings'
export const SETTINGS_ID = 'computer'
const CLOSED = new Set(['done', 'canceled', 'duplicate'])
const SETTLED = new Set(['done', 'failed', 'stopped', 'waiting_input'])
const AGENTS: readonly Agent[] = ['claude', 'codex']
const MAX_ATTACHMENTS = 20

export type Notice = { accountId: AccountId; inboundId: string; workItemId: string; runId: string | null; busy: boolean; created: boolean; notes: string[] }

type Deps = { platform: Platform; records: WorkspaceHandle; stored: FilesHandle; work: RunsHandle; queue: Queue; bots: Pick<Bots, 'own'>; onSettledLate: (accountId: AccountId, runId: string) => Promise<void> }

type Message = {
  channel: 'email' | 'telegram'
  text: string
  subject: string | null
  from: string
  name: string | null
  chatId: number | null
  personMessageId: number | null
  emailMessageId: string | null
  emailReferences: string[]
}

type Attached = { fileId: string; name: string; path: string }

function describe(claim: InboundClaim): Message {
  if (claim.email) {
    const parsed = claim.email.parsed
    const raw = parsed?.text ?? ''
    const quoted = claim.kind === 'reply' || (parsed?.inReplyTo.length ?? 0) > 0
    return {
      channel: 'email',
      text: quoted ? stripQuoted(raw) : raw.trim(),
      subject: parsed?.subject ?? null,
      from: parsed?.from?.address ?? '',
      name: parsed?.from?.name || null,
      chatId: null,
      personMessageId: null,
      emailMessageId: parsed?.messageId ?? null,
      emailReferences: [...(parsed?.references ?? []), ...(parsed?.messageId ? [parsed.messageId] : [])],
    }
  }
  const t = claim.telegram
  const m = t?.message
  const text = m && (m.kind === 'new' || m.kind === 'text' || m.kind === 'reply' || m.kind === 'document') ? m.text : ''
  return {
    channel: 'telegram',
    text,
    subject: null,
    from: t?.username ? `@${t.username}` : `telegram:${t?.userId ?? ''}`,
    name: t?.username ?? null,
    chatId: t?.chatId ?? null,
    personMessageId: t?.messageId ?? null,
    emailMessageId: null,
    emailReferences: [],
  }
}

async function saveThread(tx: Tx, claim: InboundClaim, m: Message, itemId: string, busy: boolean) {
  await tx.query(
    `insert into channels_threads (account_id, work_item_id, channel, chat_id, person_message_id, email_to, email_subject, email_last_message_id, email_references, busy_inbound, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     on conflict (account_id, work_item_id) do update set
       channel = excluded.channel,
       chat_id = coalesce(excluded.chat_id, channels_threads.chat_id),
       person_message_id = coalesce(excluded.person_message_id, channels_threads.person_message_id),
       email_to = coalesce(excluded.email_to, channels_threads.email_to),
       email_subject = coalesce(channels_threads.email_subject, excluded.email_subject),
       email_last_message_id = coalesce(excluded.email_last_message_id, channels_threads.email_last_message_id),
       email_references = (select coalesce(jsonb_agg(v order by o), '[]') from (select v, min(o) o from jsonb_array_elements_text(channels_threads.email_references || excluded.email_references) with ordinality as e(v, o) group by v) d),
       busy_inbound = case when excluded.busy_inbound = '[]' or channels_threads.busy_inbound @> excluded.busy_inbound then channels_threads.busy_inbound else channels_threads.busy_inbound || excluded.busy_inbound end,
       updated_at = excluded.updated_at`,
    [claim.accountId, itemId, m.channel, m.chatId, m.personMessageId, m.channel === 'email' ? m.from : null, m.subject, m.emailMessageId,
      JSON.stringify(m.emailReferences), JSON.stringify(busy ? [claim.id] : []), claim.receivedAt],
  )
}

export function createProcessor({ platform, records, stored, work, queue, bots, onSettledLate }: Deps) {
  const { db, clock, log } = platform
  const origin = 'server:channels'

  async function liveIssue(accountId: AccountId, id: string): Promise<boolean> {
    const record = await records.get(accountId, 'issues', id)
    return Boolean(record && !record.deleted && record.data)
  }

  async function latestOpenForChat(accountId: AccountId, chatId: number | null): Promise<string | null> {
    if (chatId === null) return null
    const { rows } = await db.query<{ work_item_id: string }>(
      `select work_item_id from channels_threads where account_id = $1 and channel = 'telegram' and chat_id = $2 order by updated_at desc limit 10`,
      [accountId, chatId],
    )
    for (const { work_item_id: id } of rows) {
      const record = await records.get(accountId, 'issues', id)
      if (record?.data && !record.deleted && !CLOSED.has(String(record.data['status']))) return id
    }
    return null
  }

  async function storeAttachments(claim: InboundClaim, notes: string[]): Promise<Attached[]> {
    const found: Array<{ name: string; body: Uint8Array; key: string }> = []
    if (claim.email?.parsed?.attachments.length) {
      const stream = await queue.openRawEmail(claim.accountId, claim.id)
      const parts: Buffer[] = []
      for await (const part of stream) parts.push(part as Buffer)
      const email = await PostalMime.parse(Buffer.concat(parts), { attachmentEncoding: 'arraybuffer' })
      const kept = email.attachments.filter(a => !(a.disposition === 'inline' && a.contentId && !a.filename))
      for (const [index, attachment] of kept.slice(0, MAX_ATTACHMENTS).entries()) {
        const body = typeof attachment.content === 'string' ? Buffer.from(attachment.content) : new Uint8Array(attachment.content)
        found.push({ name: attachment.filename || `attachment-${index + 1}`, body, key: `channels:${claim.id}:${index}` })
      }
      if (kept.length > MAX_ATTACHMENTS) notes.push(`Only the first ${MAX_ATTACHMENTS} attachments were kept.`)
    }
    const doc = claim.telegram?.message?.kind === 'document' ? claim.telegram.message.file : null
    const bot = doc ? await bots.own(claim.accountId) : null
    const telegram = bot && bot.botId === claim.telegram?.botId ? bot.api : null
    if (doc && telegram) {
      if ((doc.size ?? 0) > 20 * 1024 * 1024) notes.push(`${doc.name ?? 'The file'} is over 20 MB, which Telegram does not let bots download. Send it by email or upload it in Legan.`)
      else {
        const info = await telegram.getFile(doc.fileId)
        const body = await telegram.download(info.path)
        found.push({ name: doc.name ?? info.path.split('/').at(-1) ?? 'file', body, key: `channels:${claim.id}:file` })
      }
    }
    const paths = inputPaths(found.map(f => f.name))
    const out: Attached[] = []
    for (const [index, file] of found.entries()) {
      const ref = await stored.put(claim.accountId, { name: file.name, body: file.body, source: 'channel', idempotencyKey: file.key })
      out.push({ fileId: ref.id, name: ref.name, path: paths[index] ?? `inputs/${ref.name}` })
    }
    return out
  }

  async function allocate(accountId: AccountId): Promise<{ id: string; team: string | null }> {
    const [teams, issues] = await Promise.all([records.list(accountId, 'teams'), records.list(accountId, 'issues')])
    const team = teams.find(t => t.data && !t.deleted && !t.data['archived'] && t.data['joined'] !== false) ?? null
    const key = typeof team?.data?.['key'] === 'string' && team.data['key'] ? team.data['key'] : 'ISS'
    let last = 0
    for (const issue of issues) {
      const match = /^(.+)-(\d+)$/.exec(issue.id)
      if (match?.[1] === key) last = Math.max(last, Number(match[2]))
    }
    return { id: `${key}-${last + 1}`, team: team?.id ?? null }
  }

  async function plannedItem(claim: InboundClaim): Promise<{ id: string; team: string | null }> {
    const { rows } = await db.query<{ planned_item_id: string | null }>('select planned_item_id from channels_inbound where id = $1', [claim.id])
    const planned = rows[0]?.planned_item_id
    if (planned) {
      const record = await records.get(claim.accountId, 'issues', planned)
      return { id: planned, team: typeof record?.data?.['team'] === 'string' ? record.data['team'] : (await allocate(claim.accountId)).team }
    }
    const next = await allocate(claim.accountId)
    await db.query('update channels_inbound set planned_item_id = $2 where id = $1 and planned_item_id is null', [claim.id, next.id])
    return next
  }

  async function createItem(claim: InboundClaim, m: Message, attached: Attached[]): Promise<string> {
    const at = claim.receivedAt.toISOString()
    const fallback = `Request from ${m.channel === 'email' ? 'Email' : 'Telegram'}`
    for (let tries = 0; tries < 5; tries++) {
      const { id, team } = await plannedItem(claim)
      const [issue] = await records.mutate(claim.accountId, origin, [{
        mutationId: `${claim.mutationId}:issue:${id}`,
        collection: 'issues',
        id,
        op: 'put',
        baseRev: 0,
        data: {
          team, title: titleFrom(m.subject, m.text, fallback), description: m.text, status: 'triage', priority: 'none',
          assignee: null, creator: null, labels: [], project: null, due: null, dueFull: null, dueSort: null, dueDate: null,
          parent: null, subscribed: true, createdAt: at,
          source: { kind: m.channel, from: m.from, name: m.name, message: claim.id, at },
        },
      }])
      if (issue?.status === 'applied' || issue?.status === 'duplicate') {
        await records.mutate(claim.accountId, origin, [{
          mutationId: `${claim.mutationId}:activity`,
          collection: 'activity',
          id: `act-${claim.id}`,
          op: 'put',
          baseRev: 0,
          data: { issue: id, kind: 'event', who: null, text: `created the issue from ${m.channel === 'email' ? 'an email' : 'a Telegram message'}`, at, attach: attached.map(a => ({ fileId: a.fileId, path: a.path, name: a.name })), source: { kind: m.channel, from: m.from, name: m.name } },
        }])
        return id
      }
      await db.query('update channels_inbound set planned_item_id = null where id = $1 and planned_item_id = $2', [claim.id, id])
      log.warn('channels.item_id_taken', { inboundId: claim.id, status: issue?.status })
    }
    throw new Error('Could not find a free work item id.')
  }

  async function addMessage(claim: InboundClaim, m: Message, itemId: string, attached: Attached[]) {
    await records.mutate(claim.accountId, origin, [{
      mutationId: `${claim.mutationId}:activity`,
      collection: 'activity',
      id: `act-${claim.id}`,
      op: 'put',
      baseRev: 0,
      data: { issue: itemId, kind: 'comment', who: null, text: m.text, at: claim.receivedAt.toISOString(), replies: [], attach: attached.map(a => ({ fileId: a.fileId, path: a.path, name: a.name })), source: { kind: m.channel, from: m.from, name: m.name } },
    }])
  }

  async function linkMessage(claim: InboundClaim, run: RunView) {
    await records.mutate(claim.accountId, origin, [{
      mutationId: `${claim.mutationId}:activity-run`,
      collection: 'activity',
      id: `act-${claim.id}`,
      op: 'patch',
      data: { session: run.sessionId, run: run.id },
    }])
  }

  async function agentFor(accountId: AccountId): Promise<{ agent: Agent; model: string | null }> {
    const settings = (await records.get(accountId, SETTINGS_COLLECTION, SETTINGS_ID))?.data ?? null
    const wanted = settings?.['agent']
    const agent = AGENTS.find(a => a === wanted) ?? 'claude'
    const models = settings?.['models'] as Record<string, unknown> | undefined
    const model = typeof models?.[agent] === 'string' && /^[a-z0-9][a-z0-9._:-]{0,63}$/i.test(models[agent]) ? models[agent] : null
    return { agent, model }
  }

  async function latestRun(accountId: AccountId, itemId: string): Promise<{ sessionId: string; runId: string | null; state: string | null } | null> {
    const sessions = (await records.list(accountId, 'agentSessions')).filter(s => s.data && !s.deleted && s.data['issue'] === itemId)
    let best: { sessionId: string; runId: string | null; state: string | null; at: string } | null = null
    for (const session of sessions) {
      const runList = Array.isArray(session.data?.['runs']) ? (session.data['runs'] as Array<{ id?: string; state?: string; startedAt?: string }>) : []
      const last = runList.at(-1)
      const at = last?.startedAt ?? String(session.data?.['createdAt'] ?? '')
      if (!best || at > best.at) best = { sessionId: session.id, runId: last?.id ?? null, state: last?.state ?? null, at }
    }
    return best
  }

  async function startWork(claim: InboundClaim, m: Message, itemId: string, created: boolean, title: string, attached: Attached[]): Promise<{ run: RunView | null; busy: boolean }> {
    const requestId = `channels:${claim.id}`
    const done = await db.query<{ run_id: string }>('select run_id from channels_runs where inbound_id = $1', [claim.id])
    const known = done.rows[0]?.run_id
    if (known) {
      const run = await work.get(claim.accountId, known as RunView['id'])
      if (run && SETTLED.has(run.state)) await onSettledLate(claim.accountId, run.id)
      return { run, busy: false }
    }
    const latest = await latestRun(claim.accountId, itemId)
    const { agent, model } = await agentFor(claim.accountId)
    let run: RunView | null = null
    try {
      if (latest?.runId && latest.state === 'waiting_input') {
        try {
          run = await work.answer(claim.accountId, latest.runId as RunView['id'], { text: m.text || 'See the attached files.', requestId })
        } catch (error) {
          if (!(error instanceof HttpError) || error.status !== 409) throw error
        }
      }
      run ??= await work.start(claim.accountId, {
        sessionId: latest?.sessionId ?? `ch-${claim.id}`,
        requestId,
        issueId: itemId,
        title,
        message: created ? '' : m.text || 'See the attached files.',
        agent,
        model,
        inputs: attached.map(a => ({ fileId: a.fileId as RunView['inputs'][number]['fileId'], path: a.path })),
      })
    } catch (error) {
      if (error instanceof HttpError && error.code === 'session_busy') return { run: null, busy: true }
      throw error
    }
    await db.query(
      'insert into channels_runs (run_id, account_id, work_item_id, inbound_id, created_at) values ($1, $2, $3, $4, $5) on conflict do nothing',
      [run.id, claim.accountId, itemId, claim.id, clock.now()],
    )
    if (SETTLED.has(run.state)) await onSettledLate(claim.accountId, run.id)
    return { run, busy: false }
  }

  return async function processClaim(claim: InboundClaim): Promise<void> {
    const m = describe(claim)
    const notes: string[] = []
    let itemId = claim.continuesItemId && (await liveIssue(claim.accountId, claim.continuesItemId)) ? claim.continuesItemId : null
    if (!itemId && claim.channel === 'telegram' && claim.kind !== 'new') itemId = await latestOpenForChat(claim.accountId, m.chatId)
    const created = !itemId
    const attached = await storeAttachments(claim, notes)
    if (!itemId) itemId = await createItem(claim, m, attached)
    else await addMessage(claim, m, itemId, attached)
    const issue = await records.get(claim.accountId, 'issues', itemId)
    const title = typeof issue?.data?.['title'] === 'string' ? issue.data['title'] : itemId
    await db.tx(tx => saveThread(tx, claim, m, itemId, false))
    const { run, busy } = await startWork(claim, m, itemId, created, title, attached)
    if (run && !created) await linkMessage(claim, run)
    const notice: Notice = { accountId: claim.accountId, inboundId: claim.id, workItemId: itemId, runId: run?.id ?? null, busy, created, notes }
    await db.tx(async tx => {
      if (busy) await saveThread(tx, claim, m, itemId, true)
      await tx.query('update channels_inbound set outcome = $2 where id = $1', [claim.id, JSON.stringify(notice)])
      await platform.outbox.add(tx, NOTICE_TOPIC, claim.id, notice)
    })
    if (!(await queue.finishInbound(claim, itemId))) log.warn('channels.claim_lost', { inboundId: claim.id })
    log.info('channels.processed', { inboundId: claim.id, workItemId: itemId, created, busy, runId: run?.id ?? null, accountId: claim.accountId })
  }
}
