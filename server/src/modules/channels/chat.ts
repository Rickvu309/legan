import type { AccountId, Platform, RunId } from '../../platform/index.ts'
import type { BotHandle } from '../bot/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Channels } from './channel.ts'
import type { Sender } from './send.ts'

const ACTIVE = new Set(['queued', 'running', 'stopping', 'lost'])

export function joinConversation({ platform: { db, log }, conversation, channels, sender, work, records }: { platform: Platform; conversation: BotHandle; channels: Channels; sender: Sender; work: RunsHandle; records: WorkspaceHandle }): void {
  const chats = channels.all().flatMap(([id, { adapter }]) => (adapter.chats ? [id] : []))

  async function stopWork(accountId: AccountId): Promise<Array<{ id: string; title: string }>> {
    const { rows } = await db.query<{ run_id: RunId; work_item_id: string }>(
      `select r.run_id, r.work_item_id from channels_runs r join channels_inbound i on i.id = r.inbound_id
       where r.account_id = $1 and r.work_item_id is not null and i.channel = any($2)
         and not exists (select 1 from channels_sends s where s.key in ('channels:reply:' || r.run_id, 'channels:reply:' || r.run_id || ':0'))
       order by r.created_at desc`,
      [accountId, chats],
    )
    const stopped: Array<{ id: string; title: string }> = []
    for (const { run_id, work_item_id } of rows) {
      const run = await work.get(accountId, run_id)
      if (!run || !ACTIVE.has(run.state)) continue
      await work.stop(accountId, run_id)
      stopped.push({ id: work_item_id, title: (await records.issue(accountId, work_item_id))?.title ?? '' })
    }
    return stopped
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
