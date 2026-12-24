import { createHash } from 'node:crypto'
import { HttpError, type AccountId, type Platform, type Tx } from '../../platform/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { Agent, RunsHandle, RunView } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Channels, Descriptor, NewestItem, Standard } from './channel.ts'
import type { Queue, InboundClaim } from './queue.ts'
import { recentThreadsInChat, saveThread } from './store.ts'
import { inputPaths, titleFrom } from './text.ts'

export const NOTICE_TOPIC = 'channels.notice'
export const SETTINGS_COLLECTION = 'settings'
export const SETTINGS_ID = 'computer'
const CLOSED = new Set(['done', 'canceled', 'duplicate'])
const SETTLED = new Set(['done', 'failed', 'stopped', 'waiting_input'])
const WORKING = new Set(['queued', 'running', 'stopping', 'waiting_input'])
export const REPEAT_WINDOW_MS: number = 10 * 60_000
const AGENTS: readonly Agent[] = ['claude', 'codex']

export type Joined = 'reply' | 'newest'

export type Notice = { accountId: AccountId; inboundId: string; workItemId: string; runId: string | null; busy: boolean; blockedBy?: string | null; created: boolean; joined?: Joined | null; instead?: string | null; repeat?: boolean; bare?: boolean; notes: string[] }

type Deps = { platform: Platform; records: WorkspaceHandle; stored: FilesHandle; work: RunsHandle; queue: Pick<Queue, 'finishInbound'>; channels: Channels; onSettledLate: (accountId: AccountId, runId: string) => Promise<void> }

type Message = Standard<unknown>

type Started = { run: RunView | null; busy: boolean; blockedBy: string | null }

const NOT_STARTED: Started = { run: null, busy: false, blockedBy: null }

type Attached = { fileId: string; name: string; path: string }

type Kept = { id: string; comment: boolean; text: string; files: Attached[] }

const sha256 = (body: Uint8Array): string => createHash('sha256').update(body).digest('hex')

const fingerprintOf = (m: Message, addressed: string | null): string =>
  sha256(Buffer.from(JSON.stringify([addressed, m.subject ?? '', m.text.trim(), m.attachments.map(a => [a.name, sha256(a.body)])])))

export function newestInChat(db: Platform['db'], records: Pick<WorkspaceHandle, 'issue'>, work: Pick<RunsHandle, 'latestForIssue'>) {
  return async function newest(accountId: AccountId, channel: string, chatId: number | null): Promise<NewestItem | null> {
    if (chatId === null) return null
    for (const id of await recentThreadsInChat(db, accountId, channel, chatId)) {
      const issue = await records.issue(accountId, id)
      if (!issue) continue
      if (CLOSED.has(String(issue.status))) return { id, working: false }
      const latest = await work.latestForIssue(accountId, id)
      return { id, working: WORKING.has(String(latest?.state)) }
    }
    return null
  }
}

export function createProcessor({ platform, records, stored, work, queue, channels, onSettledLate }: Deps) {
  const { db, clock, log } = platform
  const origin = 'server:channels'

  async function liveIssue(accountId: AccountId, id: string): Promise<boolean> {
    return (await records.issue(accountId, id)) !== null
  }

  async function storeAttachments(claim: InboundClaim, m: Message): Promise<Attached[]> {
    const paths = inputPaths(m.attachments.map(f => f.name))
    const out: Attached[] = []
    for (const [index, file] of m.attachments.entries()) {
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
      const issue = await records.issue(claim.accountId, planned)
      return { id: planned, team: issue?.team ?? (await allocate(claim.accountId)).team }
    }
    const next = await allocate(claim.accountId)
    await db.query('update channels_inbound set planned_item_id = $2 where id = $1 and planned_item_id is null', [claim.id, next.id])
    return next
  }

  async function createItem(claim: InboundClaim, m: Message, said: Descriptor, attached: Attached[]): Promise<string> {
    const at = claim.receivedAt.toISOString()
    const fallback = `Request from ${said.label}`
    for (let tries = 0; tries < 5; tries++) {
      const { id, team } = await plannedItem(claim)
      const issue = await records.createIssue(claim.accountId, origin, {
        mutationId: `${claim.mutationId}:issue:${id}`,
        id,
        issue: {
          team, title: titleFrom(m.subject, m.text, fallback), description: m.text, status: 'triage', priority: 'none',
          assignee: null, creator: null, labels: [], project: null, due: null, dueFull: null, dueSort: null, dueDate: null,
          parent: null, subscribed: true, createdAt: at,
          source: { kind: m.channel, from: m.from, name: m.name, message: claim.id, at }, outside: true,
        },
      })
      if (issue.status === 'applied' || issue.status === 'duplicate') {
        await records.addActivity(claim.accountId, origin, {
          mutationId: `${claim.mutationId}:activity`,
          id: `act-${claim.id}`,
          entry: { issue: id, kind: 'event', who: null, text: `created the issue from ${said.noun}`, at, attach: attached.map(a => ({ fileId: a.fileId, path: a.path, name: a.name })), source: { kind: m.channel, from: m.from, name: m.name } },
        })
        return id
      }
      await db.query('update channels_inbound set planned_item_id = null where id = $1 and planned_item_id = $2', [claim.id, id])
      log.warn('channels.item_id_taken', { inboundId: claim.id, status: issue.status })
    }
    throw new Error('Could not find a free work item id.')
  }

  async function addMessage(claim: InboundClaim, m: Message, itemId: string, attached: Attached[], run: RunView | null, busy: boolean) {
    const placed = run ? { session: run.sessionId, run: run.id } : busy ? { unsent: true as const } : {}
    await records.addActivity(claim.accountId, origin, {
      mutationId: `${claim.mutationId}:activity`,
      id: `act-${claim.id}`,
      entry: { issue: itemId, kind: 'comment', who: null, text: m.text, at: claim.receivedAt.toISOString(), replies: [], attach: attached.map(a => ({ fileId: a.fileId, path: a.path, name: a.name })), ...placed, source: { kind: m.channel, from: m.from, name: m.name } },
    })
  }

  async function linkMessage(accountId: AccountId, inboundId: string, run: RunView) {
    await records.linkActivity(accountId, origin, { mutationId: `channels:${inboundId}:activity-run`, id: `act-${inboundId}`, session: run.sessionId, run: run.id })
  }

  async function agentFor(accountId: AccountId): Promise<{ agent: Agent; model: string | null }> {
    const settings = (await records.get(accountId, SETTINGS_COLLECTION, SETTINGS_ID))?.data ?? null
    const wanted = settings?.['agent']
    const agent = AGENTS.find(a => a === wanted) ?? 'claude'
    const models = settings?.['models'] as Record<string, unknown> | undefined
    const model = typeof models?.[agent] === 'string' && /^[a-z0-9][a-z0-9._:-]{0,63}$/i.test(models[agent]) ? models[agent] : null
    return { agent, model }
  }

  async function keptFor(claim: InboundClaim, itemId: string): Promise<Kept[]> {
    const { rows } = await db.query<{ id: string }>(
      `select id from channels_inbound
       where account_id = $1 and work_item_id = $2 and status = 'processed' and outcome->>'bare' = 'true'
         and seq > coalesce((select max(i.seq) from channels_runs r join channels_inbound i on i.id = r.inbound_id where r.account_id = $1 and r.work_item_id = $2), 0)
         and seq < (select seq from channels_inbound where id = $3)
       order by seq`,
      [claim.accountId, itemId, claim.id],
    )
    const kept: Kept[] = []
    for (const { id } of rows) {
      const entry = (await records.get<string>(claim.accountId, 'activity', `act-${id}`))?.data
      if (!entry) continue
      const comment = entry['kind'] === 'comment'
      kept.push({ id, comment, text: comment ? String(entry['text'] ?? '') : '', files: Array.isArray(entry['attach']) ? (entry['attach'] as Attached[]) : [] })
    }
    return kept
  }

  async function startWork(claim: InboundClaim, m: Message, itemId: string, created: boolean, title: string, attached: Attached[]): Promise<Started> {
    const requestId = `channels:${claim.id}`
    const done = await db.query<{ run_id: string }>('select run_id from channels_runs where inbound_id = $1', [claim.id])
    const known = done.rows[0]?.run_id
    if (known) {
      const run = await work.get(claim.accountId, known as RunView['id'])
      if (run && SETTLED.has(run.state)) await onSettledLate(claim.accountId, run.id)
      return { run, busy: false, blockedBy: null }
    }
    const latest = await work.latestForIssue(claim.accountId, itemId)
    const { agent, model } = await agentFor(claim.accountId)
    const kept = await keptFor(claim, itemId)
    const files = [...kept.flatMap(k => k.files), ...attached]
    const paths = inputPaths(files.map(f => f.name))
    const text = [...kept.map(k => k.text), m.text].filter(Boolean).join('\n\n') || 'See the attached files.'
    let run: RunView | null = null
    try {
      if (latest?.runId && latest.state === 'waiting_input') {
        try {
          run = await work.answer(claim.accountId, latest.runId as RunView['id'], { text, requestId })
        } catch (error) {
          if (!(error instanceof HttpError) || error.status !== 409) throw error
        }
      }
      run ??= await work.start(claim.accountId, {
        sessionId: latest?.sessionId ?? `ch-${claim.id}`,
        requestId,
        issueId: itemId,
        title,
        message: created ? '' : text,
        agent,
        model,
        inputs: files.map((f, i) => ({ fileId: f.fileId as RunView['inputs'][number]['fileId'], path: paths[i] ?? f.path })),
      })
    } catch (error) {
      if (error instanceof HttpError && error.code === 'session_busy') return { run: null, busy: true, blockedBy: latest?.runId ?? null }
      throw error
    }
    for (const { id } of kept.filter(k => k.comment)) await linkMessage(claim.accountId, id, run)
    await db.query(
      'insert into channels_runs (run_id, account_id, work_item_id, inbound_id, created_at) values ($1, $2, $3, $4, $5) on conflict do nothing',
      [run.id, claim.accountId, itemId, claim.id, clock.now()],
    )
    if (SETTLED.has(run.state)) await onSettledLate(claim.accountId, run.id)
    return { run, busy: false, blockedBy: null }
  }

  async function repeatOf(claim: InboundClaim, m: Message, addressed: string | null): Promise<string | null> {
    const fingerprint = fingerprintOf(m, addressed)
    await db.query('update channels_inbound set sender = $2, fingerprint = $3 where id = $1', [claim.id, m.from, fingerprint])
    const { rows } = await db.query<{ work_item_id: string }>(
      `select work_item_id from channels_inbound
       where account_id = $1 and channel = $2 and sender = $3 and fingerprint = $4 and status = 'processed' and id <> $5 and coalesce(outcome->>'repeat', 'false') <> 'true'
         and received_at >= $6 and received_at <= $7
       order by received_at desc limit 1`,
      [claim.accountId, claim.channel, m.from, fingerprint, claim.id, new Date(claim.receivedAt.getTime() - REPEAT_WINDOW_MS), claim.receivedAt],
    )
    const first = rows[0]?.work_item_id
    if (!first || !(await liveIssue(claim.accountId, first))) return null
    const latest = await work.latestForIssue(claim.accountId, first)
    return latest?.state === 'waiting_input' ? null : first
  }

  async function finishRepeat(claim: InboundClaim, itemId: string) {
    const notice: Notice = { accountId: claim.accountId, inboundId: claim.id, workItemId: itemId, runId: null, busy: false, created: false, repeat: true, notes: [] }
    await db.tx(async tx => {
      await tx.query('update channels_inbound set outcome = $2 where id = $1', [claim.id, JSON.stringify(notice)])
      await platform.outbox.add(tx, NOTICE_TOPIC, claim.id, notice)
    })
    if (!(await queue.finishInbound(claim, itemId))) log.warn('channels.claim_lost', { inboundId: claim.id })
    log.info('channels.repeat', { inboundId: claim.id, workItemId: itemId, accountId: claim.accountId })
  }

  return async function processClaim(claim: InboundClaim): Promise<void> {
    const { adapter, descriptor } = channels.of(claim.channel)
    const { message: m, notes } = await adapter.read(claim)
    const columns = adapter.columns(m.thread)
    let itemId = claim.continuesItemId && (await liveIssue(claim.accountId, claim.continuesItemId)) ? claim.continuesItemId : null
    const repeat = adapter.repeats === 'always' || m.attachments.length ? await repeatOf(claim, m, itemId) : null
    if (repeat) return finishRepeat(claim, repeat)
    let joined: Joined | null = itemId ? 'reply' : null
    let instead: string | null = null
    if (!itemId) {
      const placed = await adapter.continues(claim, m)
      itemId = placed.continues
      instead = placed.instead
      if (itemId) joined = 'newest'
    }
    const created = !itemId
    const attached = await storeAttachments(claim, m)
    if (!itemId) itemId = await createItem(claim, m, descriptor, attached)
    const item = itemId
    const save = (tx: Tx, busy: boolean) => saveThread(tx, claim.accountId, item, m.channel, columns, busy ? [claim.id] : [], claim.receivedAt)
    const title = (await records.issue(claim.accountId, itemId))?.title ?? itemId
    await db.tx(tx => save(tx, false))
    if (!created) await records.markOutside(claim.accountId, origin, { mutationId: `${claim.mutationId}:outside`, id: itemId })
    const { run, busy, blockedBy } = m.bare ? NOT_STARTED : await startWork(claim, m, itemId, created, title, attached)
    if (!created) await addMessage(claim, m, itemId, attached, run, busy)
    if (run && !created) await linkMessage(claim.accountId, claim.id, run)
    const notice: Notice = { accountId: claim.accountId, inboundId: claim.id, workItemId: itemId, runId: run?.id ?? null, busy, blockedBy, created, joined, instead, ...(m.bare && { bare: true }), notes }
    await db.tx(async tx => {
      if (busy) await save(tx, true)
      await tx.query('update channels_inbound set outcome = $2 where id = $1', [claim.id, JSON.stringify(notice)])
      await platform.outbox.add(tx, NOTICE_TOPIC, claim.id, notice)
    })
    if (!(await queue.finishInbound(claim, itemId))) log.warn('channels.claim_lost', { inboundId: claim.id })
    log.info('channels.processed', { inboundId: claim.id, workItemId: itemId, created, busy, runId: run?.id ?? null, accountId: claim.accountId })
  }
}
