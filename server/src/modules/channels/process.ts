import { createHash } from 'node:crypto'
import type { AccountId, Platform, Tx } from '../../platform/index.ts'
import type { BotHandle } from '../bot/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Channels, Descriptor, NewestItem, Placement, Standard } from './channel.ts'
import { ANSWERED_WITHIN_MS, isAllThere, type Queue, type InboundClaim } from './queue.ts'
import { createShortReplies, type Settled } from './shortReply.ts'
import { isWorking, NOT_STARTED, type Attached, type Steps } from './steps.ts'
import { recentThreadsInChat, saveThread } from './store.ts'
import { inputPaths, titleAgreed, titleFrom, whyTooLarge } from './text.ts'

export const NOTICE_TOPIC = 'channels.notice'
const CLOSED = new Set(['done', 'canceled', 'duplicate'])
export const REPEAT_WINDOW_MS: number = 10 * 60_000
const LOCK_WAIT_MS = 5000

const lockWaits = new WeakMap<Platform, number>()

export function setLockWait(platform: Platform, waitMs: number): void {
  lockWaits.set(platform, waitMs)
}

export type Joined = 'reply' | 'newest'

export type Notice = { again?: string; accountId: AccountId; inboundId: string; workItemId: string; runId: string | null; busy: boolean; blockedBy?: string | null; created: boolean; joined?: Joined | null; instead?: string | null; repeat?: boolean; bare?: boolean; tooLarge?: true; quiet?: boolean; late?: boolean; isPrivate?: boolean; refused?: true; came?: Array<'thread' | 'file'> }

type Deps = { platform: Platform; conversation: Pick<BotHandle, 'agreedTitle' | 'isOn' | 'shortReply'>; records: WorkspaceHandle; stored: FilesHandle; work: RunsHandle; queue: Pick<Queue, 'finishInbound'>; channels: Channels; steps: Steps }

type Message = Standard<unknown>

const TO_EARLIER = 'To add it to an earlier issue, reply to a message about that issue.'
const READABLE = /\.(?:pdf|docx?|odt|rtf|txt|md|csv|xlsx?|ods|pptx?|odp)$/i

const cameAs = (m: Message): NonNullable<Notice['came']> => [
  ...(m.subject !== null && m.text.trim() ? ['thread' as const] : []),
  ...(m.attachments.some(file => READABLE.test(file.name)) ? ['file' as const] : []),
]

const sha256 = (body: Uint8Array): string => createHash('sha256').update(body).digest('hex')

const fingerprintOf = (m: Message, addressed: string | null, answered: string | undefined): string =>
  sha256(Buffer.from(JSON.stringify([addressed, m.subject ?? '', (m.asSent ?? m.text).trim(), m.attachments.map(a => [a.name, 'fileId' in a ? a.fileId : sha256(a.body)]), ...(answered ? [answered] : [])])))

async function startedByStep(claim: InboundClaim, first: string | undefined, tx: Tx): Promise<boolean> {
  if (first === claim.id || !claim.after || !first) return first === claim.id
  return (await tx.query('select 1 from channels_inbound own join channels_inbound first on first.account_id = own.account_id and first.album = own.album where own.id = $1 and first.id = $2', [claim.id, first])).rowCount > 0
}

export function newestInChat({ db, clock }: Pick<Platform, 'db' | 'clock'>, records: Pick<WorkspaceHandle, 'issue' | 'get' | 'leganMayRead'>, work: Pick<RunsHandle, 'latestForIssue'>) {
  return async function newest(accountId: AccountId, channel: string, chatId: number | null, tx?: Tx): Promise<NewestItem | null> {
    const q = tx ?? db
    if (chatId === null) return null
    for (const id of await recentThreadsInChat(q, accountId, channel, chatId)) {
      const issue = await records.issue(accountId, id, { tx })
      if (!issue) continue
      if (CLOSED.has(String(issue.status))) return { id, working: false, asked: false }
      const working = isWorking((await work.latestForIssue(accountId, id, { tx }))?.state)
        || isWorking((await work.latestForIssue(accountId, id, { tx, startedBy: accountId, ownOnly: true }))?.state)
      const record = (await records.get(accountId, 'issues', id, { tx }))?.data
      const { rowCount } = await q.query("select 1 from channels_inbound where account_id = $1 and waits_for = $2 and wordless and channel = $3 and (received_at > $4 or ($5 and coalesce(outcome->>'bare', 'false') <> 'true')) limit 1", [accountId, id, channel, new Date(clock.now().getTime() - ANSWERED_WITHIN_MS), Boolean(record && records.leganMayRead(record))])
      return { id, working, asked: Boolean(rowCount) }
    }
    return null
  }
}

function creationTime(value: unknown): number {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return -Infinity
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : -Infinity
}

export function createProcessor({ platform, conversation, records, stored, work, queue, channels, steps }: Deps) {
  const { db, log } = platform
  const origin = 'server:channels'
  const shortReplies = createShortReplies({ platform, conversation, channels, work })

  async function liveIssue(accountId: AccountId, id: string, tx?: Tx): Promise<boolean> {
    return (await records.issue(accountId, id, { tx })) !== null
  }

  async function storeAttachments(claim: InboundClaim, m: Message): Promise<Attached[]> {
    const paths = inputPaths(m.attachments.map(f => f.name))
    const out: Attached[] = []
    for (const [index, file] of m.attachments.entries()) {
      const { id: fileId, name } = 'fileId' in file ? { id: file.fileId, name: file.name } : await stored.put(claim.accountId, { name: file.name, body: file.body, source: 'channel', idempotencyKey: file.key })
      out.push({ fileId, name, path: paths[index] ?? `inputs/${name}` })
    }
    return out
  }

  async function allocate(accountId: AccountId, tx: Tx): Promise<{ id: string; team: string | null }> {
    const teams = await records.list(accountId, 'teams', { tx })
    const issueIds = await records.everyId(accountId, 'issues', { tx })
    let team: typeof teams[number] | null = null
    let oldest = Infinity
    for (const candidate of teams) {
      const { data, deleted } = candidate
      if (!data || deleted || data['archived'] || data['joined'] === false) continue
      const time = creationTime(data['created'])
      if (!team || time < oldest || (time === oldest && candidate.id < team.id)) {
        team = candidate
        oldest = time
      }
    }
    const key = typeof team?.data?.['key'] === 'string' && team.data['key'] ? team.data['key'] : 'ISS'
    let last = 0
    for (const id of issueIds) {
      const match = /^(.+)-(\d+)$/.exec(id)
      if (match?.[1] === key && Number.isSafeInteger(Number(match[2]) + 1)) last = Math.max(last, Number(match[2]))
    }
    return { id: `${key}-${last + 1}`, team: team?.id ?? null }
  }

  async function plannedItem(claim: InboundClaim, tx: Tx): Promise<{ id: string; team: string | null }> {
    const { rows } = await tx.query<{ planned_item_id: string | null }>('select planned_item_id from channels_inbound where id = $1', [claim.id])
    const planned = rows[0]?.planned_item_id
    if (planned) {
      const issue = await records.issue(claim.accountId, planned, { tx })
      return { id: planned, team: issue?.team ?? (await allocate(claim.accountId, tx)).team }
    }
    const next = await allocate(claim.accountId, tx)
    const { rows: now } = await tx.query<{ planned_item_id: string }>('update channels_inbound set planned_item_id = coalesce(planned_item_id, $2) where id = $1 returning planned_item_id', [claim.id, next.id])
    return { ...next, id: now[0]?.planned_item_id ?? next.id }
  }

  async function titleOf(claim: InboundClaim, m: Message, tx: Tx): Promise<string> {
    const fallback = `Request from ${channels.of(claim.channel).descriptor.label}`
    const agreed = claim.kind === 'step' && m.origin === 'own' ? await conversation.agreedTitle(tx, claim.accountId, claim.id, m.text) : null
    return agreed ? titleAgreed(agreed, fallback) : titleFrom(m.subject, m.text, fallback)
  }

  async function createItem(claim: InboundClaim, m: Message, said: Descriptor, attached: Attached[], tx: Tx): Promise<string> {
    const at = claim.receivedAt.toISOString()
    const title = await titleOf(claim, m, tx)
    for (let tries = 0; tries < 5; tries++) {
      const { id, team } = await plannedItem(claim, tx)
      const made = await records.createIssue(claim.accountId, origin, {
        mutationId: `${claim.mutationId}:issue:${id}`,
        id,
        issue: {
          team, title, description: m.text, status: 'triage', priority: 'none',
          assignee: null, creator: null, labels: [], project: null, due: null, dueFull: null, dueSort: null, dueDate: null,
          parent: null, subscribed: true, createdAt: at,
          source: { kind: m.channel, from: m.from, name: m.name, message: claim.id, at }, outside: m.origin !== 'own',
        },
      }, { tx })
      const first = made.status === 'duplicate' ? made.first : made
      if (first.status === 'applied' && (await liveIssue(claim.accountId, id, tx))) {
        await records.addActivity(claim.accountId, origin, {
          mutationId: `${claim.mutationId}:activity:${id}`,
          id: `act-${claim.id}`,
          replaces: true,
          entry: { issue: id, kind: 'event', who: null, text: `created the issue from ${said.noun}`, at, attach: attached.map(a => ({ fileId: a.fileId, path: a.path, name: a.name })), source: { kind: m.channel, from: m.from, name: m.name } },
        }, { tx })
        return id
      }
      await tx.query('update channels_inbound set planned_item_id = null where id = $1 and planned_item_id = $2', [claim.id, id])
      log.warn('channels.item_id_taken', { inboundId: claim.id, status: first.status })
    }
    throw new Error('Could not find a free work item id.')
  }

  async function ownWords(claim: InboundClaim, m: Message, itemId: string, tx: Tx): Promise<void> {
    const issue = await records.get<string>(claim.accountId, 'issues', itemId, { tx })
    const source = issue?.data?.['source'] as { message?: string } | null | undefined
    if (!issue || issue.data?.['description'] === m.text || !(await startedByStep(claim, source?.message, tx))) return
    const changed = await records.changedByOthers(claim.accountId, origin, 'issues', itemId, ['title', 'description'], { tx })
    const words = { ...(!changed.has('title') && { title: await titleOf(claim, m, tx) }), ...(!changed.has('description') && { description: m.text }) }
    if (!Object.keys(words).length) return
    const { status } = await records.setIssueWords(claim.accountId, origin, { mutationId: `${claim.mutationId}:words:${itemId}:${issue.rev}`, id: itemId, baseRev: issue.rev, words }, { tx })
    if (status === 'conflict') throw new Error('The issue changed while its words were being replaced.')
  }

  async function addMessage(claim: InboundClaim, m: Message, itemId: string, attached: Attached[], isAgain: boolean, tx: Tx) {
    const attach = attached.map(a => ({ fileId: a.fileId, path: a.path, name: a.name }))
    const outside = m.origin !== 'own'
    const id = `act-${claim.id}`
    const before = isAgain ? await records.get<string>(claim.accountId, 'activity', id, { tx }) : null
    if (before?.data?.['issue'] === itemId && before.data['kind'] === 'comment') {
      if (before.data['text'] === m.text) return
      const changed = await records.changedByOthers(claim.accountId, origin, 'activity', id, ['text'], { tx })
      if (changed.has('text')) return
      const { status } = await records.setActivityWords(claim.accountId, origin, { mutationId: `${claim.mutationId}:activity:${itemId}:${before.rev}`, id, baseRev: before.rev, words: { text: m.text, attach, outside } }, { tx })
      if (status === 'conflict') throw new Error('The comment changed while its words were being replaced.')
      return
    }
    await records.addActivity(claim.accountId, origin, {
      mutationId: `${claim.mutationId}:activity:${itemId}`,
      id,
      replaces: true,
      entry: { issue: itemId, kind: 'comment', who: null, text: m.text, at: claim.receivedAt.toISOString(), replies: [], attach, ...(!m.bare && { unsent: true as const }), outside, source: { kind: m.channel, from: m.from, name: m.name } },
    }, { tx })
  }

  async function repeatOf(claim: InboundClaim, m: Message, addressed: string | null, onlyRetry: boolean): Promise<string | null> {
    const fingerprint = fingerprintOf(m, addressed, channels.of(claim.channel).adapter.heard(claim.payload)?.repliesTo[0])
    await db.query('update channels_inbound set sender = $2, fingerprint = $3 where id = $1 and text_deleted_at is null', [claim.id, m.from, fingerprint])
    const { rows } = await db.query<{ work_item_id: string }>(
      `select work_item_id from channels_inbound
       where account_id = $1 and channel = $2 and sender = $3 and fingerprint = $4 and status = 'processed' and id <> $5 and coalesce(outcome->>'repeat', 'false') <> 'true' and outcome->>'why' is null and outcome->>'stopped' is null and outcome->>'tooLarge' is null
         and received_at >= $6 and received_at <= $7 and (not $8 or outcome ? 'again')
       order by received_at desc limit 1`,
      [claim.accountId, claim.channel, m.from, fingerprint, claim.id, new Date(claim.receivedAt.getTime() - REPEAT_WINDOW_MS), claim.receivedAt, onlyRetry],
    )
    const first = rows[0]?.work_item_id
    if (!first || !(await liveIssue(claim.accountId, first))) return null
    const own = await work.latestForIssue(claim.accountId, first, { startedBy: claim.accountId, ownOnly: true })
    if (!onlyRetry) return own?.state === 'waiting_input' ? null : first
    if (own?.state === 'running' || own?.state === 'queued') return first
    const latest = await work.latestForIssue(claim.accountId, first)
    return latest?.state === 'running' || latest?.state === 'queued' ? first : null
  }

  async function finish(claim: InboundClaim, notice: Notice, notes: string[]): Promise<void> {
    await db.tx(async tx => {
      const { rows } = await tx.query<{ held: boolean | null; refused: boolean; stopped: boolean }>("select wordless and outcome->>'quiet' = 'true' as held, outcome->>'why' is not null as refused, outcome->>'stopped' is not null as stopped from channels_inbound where id = $1 for update", [claim.id])
      if (rows[0]?.stopped) return
      const said: Notice = rows[0]?.refused ? { ...notice, busy: false, refused: true } : rows[0]?.held && !notice.bare ? { ...notice, bare: true, quiet: true } : notice
      await tx.query("update channels_inbound set outcome = $2::jsonb || case when text_deleted_at is null then jsonb_strip_nulls(jsonb_build_object('notes', $3::jsonb, 'why', outcome->'why')) else '{}' end where id = $1", [claim.id, JSON.stringify(said), JSON.stringify(notes)])
      await platform.outbox.add(tx, NOTICE_TOPIC, claim.id, said)
    })
    if (!(await queue.finishInbound(claim, notice.workItemId))) log.warn('channels.claim_lost', { inboundId: claim.id })
  }

  async function finishRepeat(claim: InboundClaim, itemId: string) {
    const notice: Notice = { accountId: claim.accountId, inboundId: claim.id, workItemId: itemId, runId: null, busy: false, created: false, repeat: true }
    await finish(claim, notice, [])
    log.info('channels.repeat', { inboundId: claim.id, workItemId: itemId, accountId: claim.accountId })
  }

  type Placed = { itemId: string; joined: Joined | null; instead: string | null; created: boolean; bare: boolean; quiet: boolean; hasWordsBeside: boolean; settled: Settled | null }

  async function place(claim: InboundClaim, message: Message, continued: string | null, attached: Attached[], tx: Tx): Promise<Placed | 'stopped' | null> {
    const { adapter, descriptor } = channels.of(claim.channel)
    let m = message
    let itemId = continued
    let joined: Joined | null = itemId ? 'reply' : null
    let instead: string | null = null
    let beside: Placement['beside']
    let answered = claim.continuesItemId
    if (!itemId) {
      const placed = await adapter.continues(claim, m, tx)
      itemId = placed.continues && (await liveIssue(claim.accountId, placed.continues, tx)) ? placed.continues : null
      instead = placed.instead
      answered ??= placed.continues
      if (itemId) joined = adapter.chats ? 'newest' : 'reply'
      beside = placed.beside
      if (beside === 'work') m = { ...m, bare: false }
    }
    if (m.tooLarge) m = { ...m, bare: true }
    const there = await isAllThere(platform, tx, claim, beside === 'question' ? itemId : null)
    if (!there) return null
    await tx.query('set local lock_timeout to default')
    if (!itemId && answered && (await shortReplies.stopDeleted(tx, claim, m, answered))) return 'stopped'
    const retry = claim.attempt > 1 || claim.after !== undefined
    if (retry) await tx.query(
      `select 1 from channels_threads where account_id = $1
       and work_item_id = coalesce($2::text, (select planned_item_id from channels_inbound where id = $3)) for update`,
      [claim.accountId, itemId, claim.id],
    )
    const isAgain = !there.begun && retry
    const created = !itemId
    const settled = itemId ? await shortReplies.settle(tx, claim, m, itemId) : null
    if (!itemId) itemId = await createItem(claim, m, descriptor, attached, tx)
    if (isAgain) await ownWords(claim, m, itemId, tx)
    await saveThread(tx, claim.accountId, itemId, m.channel, adapter.columns(m.thread), claim.receivedAt)
    if (!created && m.origin !== 'own') await records.markOutside(claim.accountId, origin, { mutationId: `${claim.mutationId}:outside:${itemId}`, id: itemId }, { tx })
    if (!created) await addMessage(claim, m, itemId, attached, isAgain, tx)
    if (!settled) await steps.wait(claim.id, itemId, Boolean(m.bare), tx)
    const quiet = beside === 'words' || (beside === 'question' && (await steps.isAskedAbout(claim.accountId, itemId, claim.id, tx)))
    return { itemId, joined, instead, created, bare: Boolean(m.bare), quiet, hasWordsBeside: beside === 'words' || beside === 'work', settled }
  }

  const oneAtATime = <T>(chat: string | null, act: (tx: Tx) => Promise<T>): Promise<T> => db.tx(async tx => {
    if (chat !== null) await tx.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`channels:chat:${chat}`])
    return act(tx)
  }, { work: 'placing a message', lockMs: lockWaits.get(platform) ?? LOCK_WAIT_MS })

  async function answersMail(claim: InboundClaim, { asSent = '', attachments }: Message, since: string): Promise<boolean> {
    const { rows } = await db.query<{ key: string }>(
      `select s.key from channels_inbound i join channels_sends s on s.account_id = i.account_id and s.channel = i.channel and s.work_item_id = i.continues_item_id
       where i.id = $1 and s.created_at >= $2 and i.payload#>'{parsed,inReplyTo}' ? (s.payload->>'messageId') order by s.created_at desc, s.key limit 1`, [claim.id, since])
    const length = rows.length && !attachments.length ? await channels.of(claim.channel).adapter.answers?.({ accountId: claim.accountId, inboundId: claim.id, keys: rows.map(row => row.key), text: asSent }) : 0
    return !!length && length === asSent.length
  }

  async function couldJoinEarlier(claim: InboundClaim, m: Message, { itemId, created, bare, quiet, instead }: Placed): Promise<boolean> {
    const { adapter } = channels.of(claim.channel)
    const { chatId } = adapter.columns(m.thread)
    if (!created || (bare && quiet) || instead || claim.kind === 'step' || !m.attachments.length || chatId === null || !adapter.repliesByMessage || !conversation.isOn(claim.accountId)) return false
    return (await recentThreadsInChat(db, claim.accountId, claim.channel, chatId)).some(id => id !== itemId)
  }

  return async function processClaim(claim: InboundClaim): Promise<void> {
    const { adapter } = channels.of(claim.channel)
    const prior = adapter.answers && claim.kind === 'reply' && claim.continuesItemId ? await work.newestOn(claim.accountId, claim.continuesItemId, claim.accountId) : null
    const retry = prior?.state === 'stopped' && prior.chosen.length > 0 && new Date(prior.endedAt ?? prior.createdAt) <= claim.receivedAt
    const { message, notes } = await adapter.read(claim)
    const m = retry && (await answersMail(claim, message, prior.createdAt)) ? { ...message, origin: 'own' as const } : message
    const { chatId } = adapter.columns(m.thread)
    const continued = claim.continuesItemId && (await liveIssue(claim.accountId, claim.continuesItemId)) ? claim.continuesItemId : null
    if (claim.after && claim.continuesItemId && !continued) {
      await queue.finishInbound(claim, null)
      return
    }
    const { tooLarge } = m
    const regular = adapter.repeats === 'always' || m.attachments.length > 0
    const repeat = !tooLarge && (regular || (continued && adapter.repliesByMessage)) ? await repeatOf(claim, m, continued, !regular) : null
    if (repeat && !shortReplies.isNoRepeat(claim, m)) return finishRepeat(claim, repeat)
    const attached = await storeAttachments(claim, m)
    const placed = await oneAtATime(chatId === null ? null : `${claim.accountId}:${chatId}`, tx => place(claim, m, continued, attached, tx))
    if (placed === 'stopped') {
      await queue.finishInbound(claim, null)
      return
    }
    if (!placed || (!placed.bare && !(await db.tx(tx => isAllThere(platform, tx, claim))))) {
      log.info('channels.taken_up_again', { inboundId: claim.id, accountId: claim.accountId })
      return
    }
    const { itemId, joined, instead, created, bare, quiet, settled } = placed
    if (settled) {
      if (settled.is === 'how_far') await finish(claim, { accountId: claim.accountId, inboundId: claim.id, workItemId: itemId, runId: null, busy: true, blockedBy: settled.run, created, quiet: true }, notes)
      else if (settled.is === 'nothing_runs') await finish(claim, { accountId: claim.accountId, inboundId: claim.id, workItemId: itemId, runId: null, busy: false, created, quiet: true }, [])
      else {
        if (settled.is === 'stop') await db.tx(tx => platform.outbox.add(tx, NOTICE_TOPIC, claim.id, { accountId: claim.accountId, inboundId: claim.id, workItemId: itemId, runId: null, busy: false, created } satisfies Notice))
        await queue.finishInbound(claim, itemId)
      }
      log.info('channels.short_reply', { inboundId: claim.id, workItemId: itemId, is: settled.is, accountId: claim.accountId })
      return
    }
    const { run, busy, blockedBy, isPrivate, alone, again } = bare ? NOT_STARTED : await steps.startWith(claim.accountId, itemId, claim.id, claim.attempt)
    const notice: Notice = { accountId: claim.accountId, inboundId: claim.id, workItemId: itemId, runId: run?.id ?? null, ...(again && { again }), busy, blockedBy, created, joined, instead, came: cameAs(m), ...((bare || alone) && { bare: true, quiet: !tooLarge && (quiet || alone === true) }), ...(tooLarge && { tooLarge: true }), ...(isPrivate && { isPrivate }) }
    const isGoingOn = tooLarge && !created && ['queued', 'running'].includes(String((await work.latestForIssue(claim.accountId, itemId))?.state))
    await finish(claim, notice, tooLarge ? [...notes, whyTooLarge(tooLarge, placed.hasWordsBeside ? '' : isGoingOn ? 'Nothing new has started.' : 'Nothing has started.')] : (await couldJoinEarlier(claim, m, placed)) ? [...notes, TO_EARLIER] : notes)
    log.info('channels.processed', { inboundId: claim.id, workItemId: itemId, created, busy, runId: run?.id ?? null, accountId: claim.accountId })
  }
}
