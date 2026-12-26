import type { AccountId, Platform, RunId } from '../../platform/index.ts'
import type { BotHandle } from '../bot/index.ts'
import type { DocumentsHandle } from '../documents/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Accounts } from './accounts.ts'
import { withLink } from './text.ts'
import type { Channels, Outgoing } from './channel.ts'
import { createSent } from './forget.ts'
import { lookAtQuiet } from './late.ts'
import type { Replies } from './reply.ts'
import type { Sender } from './send.ts'
import { isStep, type Steps } from './steps.ts'
import { INBOUND_NOTIFY, wasClosed } from './store.ts'
import { createUndo } from './undo.ts'

type Spoken = Parameters<NonNullable<Parameters<BotHandle['connect']>[0]['speak']>>[0]

type TakeWork = NonNullable<Parameters<BotHandle['connect']>[0]['takeWork']>

type Item = { id: string | null; title: string; key?: string; hidden?: true }

function keepingLines(markdown: string): string {
  let inCode = false
  return markdown.split('\n').map(line => {
    if (/^\s*(?:```|~~~)/.test(line)) inCode = !inCode
    else if (!inCode && line.trim()) return `${line}  `
    return line
  }).join('\n')
}

export function joinConversation({ platform, conversation, channels, sender, steps, work, records, docs, accounts, replies }: { platform: Platform; conversation: BotHandle; channels: Channels; sender: Sender; steps: Pick<Steps, 'letGo'>; work: RunsHandle; records: WorkspaceHandle; docs: Pick<DocumentsHandle, 'blocks' | 'messageDeadline'>; accounts: Pick<Accounts, 'state'>; replies: Pick<Replies, 'tells'> }): void {
  const { config, db, clock, log } = platform
  const chats = channels.all().flatMap(([id, { adapter }]) => (adapter.chats ? [id] : []))

  async function named(accountId: AccountId, id: string): Promise<Item> {
    if ((await records.closedIssues(accountId, [id])).has(id)) return { id: null, title: '', hidden: true }
    return { id, title: (await records.issue(accountId, id))?.title ?? '' }
  }

  const takeWork: TakeWork = async (tx, accountId, { id, keys, item }) => {
    const { rows } = await tx.query<{ channel: string }>(
      "select channel from channels_inbound where account_id = $1 and id = any($2) and status = 'processed' and work_item_id is null and text_deleted_at is null and channel = any($3) for update",
      [accountId, keys, chats],
    )
    if (rows.length !== keys.length || new Set(rows.map(row => row.channel)).size !== 1) return false
    await tx.query("update channels_inbound set status = 'accepted', kind = 'step', album = case when cardinality($2) > 1 then $3 end, continues_item_id = $4, processed_at = null where account_id = $1 and id = any($2)", [accountId, keys, id, item])
    await tx.query('select pg_notify($1, $2)', [INBOUND_NOTIFY, id])
    return true
  }

  async function stopWork(accountId: AccountId, command: string): Promise<{ stopped: Item[]; letGo: Item[] }> {
    const { rows } = await db.query<{ run_id: RunId; work_item_id: string; isStopped: boolean }>(
      `select r.run_id, r.work_item_id, r.stopped_by is not distinct from $3 as "isStopped" from channels_runs r
       where r.account_id = $1 and r.work_item_id is not null
         and exists (select 1 from channels_inbound i where i.run_id = r.run_id and i.channel = any($2))
       order by r.created_at desc`,
      [accountId, chats, command],
    )
    const active = new Set(await work.going(accountId, rows.map(row => row.run_id)))
    const items = [...new Set(rows.flatMap(row => (active.has(row.run_id) || row.isStopped ? [row.work_item_id] : [])))]
    const { rows: unstarted } = await db.query<{ id: string; item: string | null; payload: unknown; channel: string }>(
      "update channels_inbound set status = 'processed', processed_at = $2 where account_id = $1 and kind = 'step' and status = 'accepted' and claim_token is null returning id, continues_item_id as item, payload, channel",
      [accountId, clock.now()],
    )
    const released = await steps.letGo(accountId, { items, channels: chats })
    await db.tx(tx => lookAtQuiet(platform, tx, accountId))
    await db.tx(async tx => {
      const ended = await work.stopTogether(tx, accountId, [...active], () => true)
      await tx.query('update channels_runs set stopped_by = $3 where account_id = $1 and run_id = any($2) and stopped_by is null', [accountId, ended.map(({ asked }) => asked), command])
    })
    return {
      stopped: await Promise.all(items.map(id => named(accountId, id))),
      letGo: [
        ...unstarted.flatMap(({ id: key, item, payload, channel }) => (item === null ? [{ id: null, title: channels.of(channel).adapter.about(payload) ?? '', key }] : [])),
        ...(await Promise.all([...new Set([...released, ...unstarted.flatMap(({ item }) => item ?? [])])].filter(id => !items.includes(id)).map(id => named(accountId, id)))),
      ],
    }
  }

  work.material(async (tx, { accountId, runId, requestId }) => {
    if (!isStep(requestId)) return null
    const { rows } = await tx.query<{ id: string }>('select id from channels_inbound where account_id = $1 and (run_id = $2 or step = $3)', [accountId, runId, requestId])
    return rows.length ? conversation.proposed(tx, accountId, rows.map(row => row.id)) : null
  })

  const sent = createSent(platform, channels)

  const begun = async (accountId: AccountId, key: string): Promise<boolean> =>
    (await db.query("select 1 from channels_sends where account_id = $1 and (key = $2 or starts_with(key, $2 || ':')) limit 1", [accountId, key])).rowCount > 0

  async function outgoingOf({ channel, text, answer, notice, buttons, again, open, closed, isClosed }: Spoken): Promise<Outgoing> {
    const { adapter } = channels.of(channel)
    const read = answer && await docs.blocks(keepingLines(answer.markdown), [], docs.messageDeadline())
    return { text: (open && !adapter.chats ? withLink(text, open) : text) + (again && !adapter.chats ? `\n\nTry it again: ${await again()}` : ''), files: [], ...(closed && { closed }), ...(isClosed && { isClosed }), ...(open && adapter.chats && { open }), ...(read?.ok && { drawn: { quoted: answer?.quoted ?? [], blocks: read.body } }), ...(notice && !adapter.chats && { notice: { subject: notice.subject, stop: await notice.stop() } }), ...(buttons && { buttons }) }
  }

  conversation.connect({
    stopWork,
    takeWork,
    undoWork: createUndo({ clock, outbox: platform.outbox, conversation, channels, records, work }),
    over: (tx, accountId) => lookAtQuiet(platform, tx, accountId),
    sent: {
      lock: sent.lock,
      about: sent.about,
      async forget(tx, accountId, keys) {
        await sent.forget(tx, accountId, keys)
        if (keys !== 'all') await lookAtQuiet(platform, tx, accountId)
      },
    },
    async typing(accountId, channel) {
      await channels.of(channel).adapter.typing(accountId)
    },
    async showChoice({ accountId, channel, open, ...asked }) {
      await channels.of(channel).adapter.showChoice(accountId, { ...asked, ...(open && { open }) })
    },
    tells: replies.tells,
    async reach(accountId) {
      const { email, telegram } = await accounts.state(accountId)
      const linkedAt = telegram.available ? telegram.bot?.linked?.linkedAt : undefined
      return {
        telegram: { name: 'Telegram', chats: true, connected: !!linkedAt, linkedAt: linkedAt ? new Date(linkedAt) : null, carriesNotices: true },
        email: { name: 'Email', chats: false, connected: email.available && email.senders.some(one => one.status === 'allowed'), linkedAt: null, carriesNotices: config.channels.taskEmailFrom !== null },
      }
    },
    begun,
    async partly(spoken) {
      const { accountId, key, channel, replyTo } = spoken
      const { adapter } = channels.of(channel)
      if (!adapter.chats || !(await begun(accountId, key))) return false
      const address = await adapter.chatAddress(accountId, replyTo)
      if (!address) return true
      let missing = false
      const isClosed = async () => (missing = true)
      await adapter.send(key, { accountId, workItemId: null, channel, address }, await outgoingOf({ ...spoken, isClosed }))
      return missing
    },
    async speak(spoken) {
      const { accountId, key, channel, replyTo, itemId = null, notice, closed } = spoken
      const { adapter } = channels.of(channel)
      const address = notice ? await adapter.noticeAddress(accountId) : await adapter.chatAddress(accountId, replyTo)
      if (!address) {
        if (notice) await conversation.holdBack(db, accountId, key, 'not_connected')
        return
      }
      const before = closed && (await begun(accountId, key))
      if (before && adapter.chats) {
        if (await wasClosed(db, key)) return
        await conversation.holdBack(db, accountId, key, 'lost_contact')
        return 'may_have_arrived'
      }
      const { isClosed } = spoken
      let held = false
      const outgoing = await outgoingOf({ ...spoken, ...(isClosed && { isClosed: async () => (held = await isClosed()) }) })
      const result = await sender.sendRecorded(key, { accountId, workItemId: itemId, channel, address }, outgoing)
      log.info('channels.said', { key, result, accountId })
      if (result === 'cut' || (held && result === 'unknown')) return 'cut'
      return before && result === 'unknown' ? 'may_have_arrived' : undefined
    },
  })
}
