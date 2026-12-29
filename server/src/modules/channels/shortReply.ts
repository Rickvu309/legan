import type { Platform, RunId, Tx } from '../../platform/index.ts'
import type { BotHandle } from '../bot/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { Channels, Standard } from './channel.ts'
import { lookAtQuiet } from './late.ts'
import type { InboundClaim } from './queue.ts'
import { ENDED_BY } from './steps.ts'
import { ISSUE_DELETED_TOPIC, type AboutMessage } from './tell.ts'

export type Shown = { isShown?: true }

export type Settled = { is: 'thanks' | 'stop' | 'nothing_runs' } | { is: 'how_far'; run: string | null }

type Message = Standard<unknown>

const isShown = (file: Message['attachments'][number] & Shown): boolean => file.isShown === true

const UNDER_WAY = new Set(['queued', 'running', 'stopping'])

const CAME_BEFORE = (command: string): string => `exists (select 1 from channels_inbound i where i.run_id = r.run_id and i.seq < (select seq from channels_inbound where id = ${command}))`

export function createShortReplies({ platform, conversation, channels, work }: { platform: Pick<Platform, 'outbox'>; conversation: Pick<BotHandle, 'shortReply'>; channels: Channels; work: Pick<RunsHandle, 'get' | 'latestForIssue' | 'stopTogether'> }) {
  function meantBy(claim: InboundClaim, m: Message): ReturnType<BotHandle['shortReply']> {
    const { adapter } = channels.of(claim.channel)
    if (claim.kind === 'step' || claim.album.length || m.attachments.some(file => !isShown(file)) || m.tooLarge || (adapter.chats && m.origin !== 'own')) return null
    if (!conversation.shortReply(m.text.split('\n').find(line => line.trim()) ?? '')) return null
    const meant = conversation.shortReply(adapter.ownWords(claim.payload))
    return meant === 'stop' ? (adapter.chats ? null : meant) : m.attachments.length ? null : meant
  }

  async function beganBefore(tx: Tx, { id, accountId, receivedAt }: InboundClaim, runId: string): Promise<boolean> {
    const { rows: [asked] } = await tx.query<{ isBefore: boolean }>(`select ${CAME_BEFORE('$3')} as "isBefore" from channels_runs r where r.account_id = $1 and r.run_id = $2`, [accountId, runId, id])
    if (asked) return asked.isBefore
    const run = await work.get(accountId, runId as RunId, { tx })
    return run !== null && new Date(run.createdAt) < receivedAt
  }

  async function startedOn(tx: Tx, claim: InboundClaim, itemId: string): Promise<{ before: RunId[]; later: string | null }> {
    const { id, accountId } = claim
    const { rows } = await tx.query<{ run_id: RunId }>(`select r.run_id from channels_runs r where r.account_id = $1 and r.work_item_id = $2 and ${CAME_BEFORE('$3')} order by r.created_at desc`, [accountId, itemId, id])
    const newest = await work.latestForIssue(accountId, itemId, { startedBy: accountId, tx })
    const isBefore = newest?.runId ? await beganBefore(tx, claim, newest.runId) : false
    return {
      before: [...new Set([...rows.map(row => row.run_id), ...(newest?.runId && isBefore ? [newest.runId as RunId] : [])])],
      later: newest?.runId && !isBefore && UNDER_WAY.has(String(newest.state)) ? newest.runId : null,
    }
  }

  async function stop(tx: Tx, claim: InboundClaim, itemId: string): Promise<Settled> {
    const { id, accountId, channel } = claim
    const { rowCount: waited } = await tx.query(
      `update channels_inbound set waits_for = null, step = null, outcome = ${ENDED_BY('$3')} where id in (
         select id from channels_inbound where account_id = $1 and run_id is null and seq < (select seq from channels_inbound where id = $3)
           and (waits_for = $2 and not wordless or status = 'accepted' and channel = $4 and continues_item_id = $2 and waits_for is null and outcome->>'stopped' is null) order by seq for update)`,
      [accountId, itemId, id, channel],
    )
    const { before, later } = await startedOn(tx, claim, itemId)
    const together = (await work.stopTogether(tx, accountId, before, ({ asked, runs }) => beganBefore(tx, claim, runs.at(-1) ?? asked))).filter(one => one.stopped)
    if (!waited && !together.length) return later ? { is: 'how_far', run: later } : { is: 'nothing_runs' }
    await tx.query('update channels_runs set stopped_by = $3 where account_id = $1 and run_id = any($2) and stopped_by is null', [accountId, together.map(({ asked }) => asked), id])
    await tx.query("update channels_inbound set outcome = coalesce(outcome, '{}') || jsonb_build_object('stopped', id) where id = $1", [id])
    await lookAtQuiet(platform, tx, accountId)
    return { is: 'stop' }
  }

  async function stopDeleted(tx: Tx, claim: InboundClaim, m: Message, itemId: string): Promise<boolean> {
    const { rowCount: hasEnded } = await tx.query("select 1 from channels_inbound where id = $1 and outcome->>'stopped' is not null", [claim.id])
    if (hasEnded) return true
    if (meantBy(claim, m) !== 'stop') return false
    await stop(tx, claim, itemId)
    await platform.outbox.add(tx, ISSUE_DELETED_TOPIC, claim.id, { accountId: claim.accountId, inboundId: claim.id } satisfies AboutMessage)
    return true
  }

  async function settle(tx: Tx, claim: InboundClaim, m: Message, itemId: string): Promise<Settled | null> {
    const meant = meantBy(claim, m)
    if (!meant) return null
    const { rows: [own] } = await tx.query<{ begun: boolean; hasStopped: boolean }>(`select run_id is not null or waits_for is not null as begun, coalesce(outcome->>'stopped' = id, false) as "hasStopped" from channels_inbound where id = $1`, [claim.id])
    if (own?.hasStopped) return { is: 'stop' }
    if (own?.begun) return null
    const latest = await work.latestForIssue(claim.accountId, itemId, { tx })
    if (latest?.state === 'waiting_input' && (meant !== 'stop' || !latest.runId || (await beganBefore(tx, claim, latest.runId)))) return null
    if (meant === 'stop') return stop(tx, claim, itemId)
    if (meant === 'thanks') return { is: 'thanks' }
    if (UNDER_WAY.has(String(latest?.state))) return { is: 'how_far', run: latest?.runId ?? null }
    const { rowCount } = await tx.query("select 1 from channels_inbound where account_id = $1 and waits_for = $2 and not wordless and status <> 'failed' limit 1", [claim.accountId, itemId])
    return rowCount ? { is: 'how_far', run: null } : null
  }

  const isNoRepeat = (claim: InboundClaim, m: Message): boolean => ['thanks', 'stop'].includes(String(meantBy(claim, m)))

  return { settle, stopDeleted, isNoRepeat }
}
