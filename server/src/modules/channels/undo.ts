import type { AccountId, Platform, Tx } from '../../platform/index.ts'
import type { BotHandle } from '../bot/index.ts'
import type { RunsHandle, RunView } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Channels } from './channel.ts'

type UndoWork = NonNullable<Parameters<BotHandle['connect']>[0]['undoWork']>

type Undone = NonNullable<Awaited<ReturnType<UndoWork>>>[number]

type Row = { id: string; channel: string; status: string; claimed: boolean; step: string | null; waits_for: string | null; run_id: RunView['id'] | null; work_item_id: string | null; payload: unknown }

const isStarting = (row: Row): boolean => (row.status === 'accepted' && row.claimed) || (row.status === 'processed' && row.step !== null)

export function createUndo({ clock, conversation, channels, records, work }: Pick<Platform, 'clock'> & { conversation: Pick<BotHandle, 'place'>; channels: Channels; records: Pick<WorkspaceHandle, 'get' | 'issue' | 'removeActivity'>; work: Pick<RunsHandle, 'stopTogether'> }): UndoWork {
  async function takeOff(tx: Tx, accountId: AccountId, inboundId: string, keys: string[]): Promise<Undone['message']> {
    const id = `act-${inboundId}`
    const comment = await records.get<string>(accountId, 'activity', id, { tx })
    if (!comment?.data) return null
    const { unsent, replies } = comment.data
    if (!unsent || (Array.isArray(replies) && replies.length)) return 'there'
    const result = await records.removeActivity(accountId, 'server:channels', { mutationId: `channels:${inboundId}:taken-off`, id, baseRev: comment.rev }, { tx })
    if (result.status !== 'applied') return 'there'
    await tx.query('update channels_inbound set work_item_id = null where account_id = $1 and id = any($2)', [accountId, keys])
    await conversation.place(tx, accountId, keys, null)
    return 'off'
  }

  return async (tx, accountId, steps) => {
    const keys = steps.flatMap(step => step.keys)
    const { rows } = await tx.query<Row>(
      `select id, channel, status, claim_token is not null as claimed, step, waits_for, run_id, work_item_id, payload
       from channels_inbound where account_id = $1 and id = any($2) and joined_to is null order by seq for update`,
      [accountId, keys],
    )
    if (rows.some(isStarting)) return null
    const runs = [...new Set(rows.flatMap(row => row.run_id ?? []))]
    const { rows: others } = await tx.query<{ run_id: string }>('select distinct run_id from channels_inbound where account_id = $1 and run_id = any($2) and not id = any($3)', [accountId, runs, keys])
    const shared = new Set(others.map(row => row.run_id))
    const states = new Map((await work.stopTogether(tx, accountId, runs, run => !shared.has(run))).map(({ asked, state }) => [asked, state]))
    const undone: Undone[] = []
    for (const { keys: own, item } of steps) {
      const row = rows.find(one => own.includes(one.id))
      if (!row) continue
      const id = row.work_item_id ?? item
      const named = { id, title: (id === null ? channels.of(row.channel).adapter.about(row.payload) : (await records.issue(accountId, id, { tx }))?.title) ?? '' }
      const state = row.run_id && states.get(row.run_id)
      if (row.status === 'accepted') {
        await tx.query("update channels_inbound set status = 'processed', processed_at = $3 where account_id = $1 and id = any($2)", [accountId, own, clock.now()])
        undone.push({ is: 'stopped', item: named, message: null })
      } else if (row.waits_for !== null) {
        await tx.query('update channels_inbound set waits_for = null where account_id = $1 and id = any($2)', [accountId, own])
        undone.push({ is: 'stopped', item: named, message: item === null ? null : await takeOff(tx, accountId, row.id, own) })
      } else if (!state) undone.push({ is: 'ended', item: named, message: null })
      else if (shared.has(String(row.run_id))) undone.push({ is: 'shared', item: named, message: null })
      else undone.push({ is: state === 'stopped' ? 'stopped' : 'stopping', item: named, message: item === null ? null : 'there' })
    }
    return undone
  }
}
