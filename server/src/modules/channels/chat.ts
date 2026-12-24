import type { AccountId, Platform, RunId } from '../../platform/index.ts'
import type { BotHandle } from '../bot/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Channels } from './channel.ts'
import type { Sender } from './send.ts'
import type { Steps } from './steps.ts'

type Item = { id: string; title: string }

const ACTIVE = new Set(['queued', 'running', 'stopping', 'lost'])

export function joinConversation({ platform: { db, log }, conversation, channels, sender, steps, work, records }: { platform: Platform; conversation: BotHandle; channels: Channels; sender: Sender; steps: Pick<Steps, 'letGo'>; work: RunsHandle; records: WorkspaceHandle }): void {
  const chats = channels.all().flatMap(([id, { adapter }]) => (adapter.chats ? [id] : []))

  const named = async (accountId: AccountId, id: string) => ({ id, title: (await records.issue(accountId, id))?.title ?? '' })

  async function stopWork(accountId: AccountId): Promise<{ stopped: Item[]; letGo: Item[] }> {
    const { rows } = await db.query<{ run_id: RunId; work_item_id: string }>(
      `select r.run_id, r.work_item_id from channels_runs r
       where r.account_id = $1 and r.work_item_id is not null
         and exists (select 1 from channels_inbound i where i.run_id = r.run_id and i.channel = any($2))
         and not exists (select 1 from channels_sends s where s.key in ('channels:reply:' || r.run_id, 'channels:reply:' || r.run_id || ':0'))
       order by r.created_at desc`,
      [accountId, chats],
    )
    const active: typeof rows = []
    for (const row of rows) {
      const run = await work.get(accountId, row.run_id)
      if (run && ACTIVE.has(run.state)) active.push(row)
    }
    const items = [...new Set(active.map(row => row.work_item_id))]
    const released = await steps.letGo(accountId, { items, channels: chats })
    for (const { run_id } of active) await work.stop(accountId, run_id)
    return {
      stopped: await Promise.all(items.map(id => named(accountId, id))),
      letGo: await Promise.all(released.filter(id => !items.includes(id)).map(id => named(accountId, id))),
    }
  }

  conversation.connect({
    stopWork,
    async speak({ accountId, key, channel, text, origin, replyTo }) {
      const address = await channels.of(channel).adapter.chatAddress(accountId, replyTo)
      if (!address) return
      const result = await sender.send(key, { accountId, workItemId: null, channel, address }, { text, files: [] }, origin)
      log.info('channels.said', { key, result, accountId })
    },
  })
}
