import type { AccountId, Platform, RunId } from '../../platform/index.ts'
import type { BotHandle } from '../bot/index.ts'
import type { DocumentsHandle } from '../documents/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Accounts } from './accounts.ts'
import { retryLine, withLink } from './text.ts'
import type { Channels, Outgoing } from './channel.ts'
import { createSent } from './forget.ts'
import { lookAtQuiet } from './late.ts'
import type { Replies } from './reply.ts'
import type { Sender } from './send.ts'
import { ENDED_BY, isStep, startedBy, type Steps } from './steps.ts'
import { dropRest } from './firstCut.ts'
import { howItWent, INBOUND_NOTIFY, partOf, wasClosed } from './store.ts'
import { createUndo } from './undo.ts'

type Spoken = Parameters<NonNullable<Parameters<BotHandle['connect']>[0]['speak']>>[0]

type TakeWork = NonNullable<Parameters<BotHandle['connect']>[0]['takeWork']>

const IS_LEAVING = "status = 'processed' and claimed_until is not null and run_id is null"
const LAST_SEQ = '9223372036854775807'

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
      "select channel from channels_inbound where account_id = $1 and id = any($2) and status = 'processed' and work_item_id is null and text_deleted_at is null and channel = any($3) order by seq for update",
      [accountId, keys, chats],
    )
    if (rows.length !== keys.length || new Set(rows.map(row => row.channel)).size !== 1) return false
    await tx.query("update channels_inbound set status = 'accepted', kind = 'step', album = case when cardinality($2) > 1 then $3 end, continues_item_id = $4, processed_at = null where account_id = $1 and id = any($2)", [accountId, keys, id, item])
    await tx.query('select pg_notify($1, $2)', [INBOUND_NOTIFY, id])
    return true
  }

  async function goingBefore(accountId: AccountId, before: string, command: string): Promise<{ runs: RunId[]; items: string[] }> {
    const { rows } = await db.query<{ run_id: RunId; work_item_id: string; isStopped: boolean }>(
      `select r.run_id, r.work_item_id, r.stopped_by is not distinct from $4 as "isStopped" from channels_runs r
       where r.account_id = $1 and r.work_item_id is not null
         and exists (select 1 from channels_inbound i where i.run_id = r.run_id and i.channel = any($2) and i.seq < $3)
       order by r.created_at desc`,
      [accountId, chats, before, command],
    )
    const active = new Set(await work.going(accountId, rows.map(row => row.run_id)))
    return { runs: [...active], items: [...new Set(rows.flatMap(row => (active.has(row.run_id) || row.isStopped ? [row.work_item_id] : [])))] }
  }

  async function endWaiting(accountId: AccountId, before: string, command: string): Promise<void> {
    await db.query(
      `with ended as (
         update channels_inbound set outcome = ${ENDED_BY('$5')}, waits_for = null, step = null,
           status = case when claimed_until > $2 then status else 'processed' end, processed_at = case when claimed_until > $2 then processed_at else $2 end
         where account_id = $1 and channel = any($3) and run_id is null and seq < $4
           and (status = 'accepted' and (joined_to is null or joined_to in (select id from channels_inbound where account_id = $1 and ${IS_LEAVING}))
             or ${IS_LEAVING} and claimed_until > $2)
         returning id, coalesce(claimed_until > $2, false) as "isTaken")
       update channels_inbound set status = 'processed', processed_at = $2
       where account_id = $1 and status = 'accepted' and joined_to in (select id from ended where not "isTaken")`,
      [accountId, clock.now(), chats, before, command],
    )
  }

  async function endedBy(accountId: AccountId, command: string): Promise<Array<{ key: string; item: string | null; title: string }>> {
    const { rows } = await db.query<{ id: string; album: string | null; item: string | null; payload: unknown; channel: string }>(
      `select id, case when kind <> 'step' then album end as album, coalesce(work_item_id, continues_item_id, outcome->>'waitedFor') as item, payload, channel
       from channels_inbound where account_id = $1 and outcome->>'stopped' = $2 and text_deleted_at is null order by seq`,
      [accountId, command],
    )
    return [...Map.groupBy(rows, row => row.album ?? row.id).values()].flatMap(([first, ...rest]) => {
      if (!first) return []
      const { adapter, descriptor } = channels.of(first.channel)
      const title = [first, ...rest].map(row => adapter.about(row.payload)).find(Boolean) ?? `Request from ${descriptor.label}`
      return [{ key: first.id, item: first.item, title }]
    })
  }

  async function stopWork(accountId: AccountId, command: string): Promise<{ stopped: Item[]; letGo: Item[] }> {
    const { rows } = await db.query<{ seq: string }>('select seq from channels_inbound where account_id = $1 and id = $2', [accountId, command])
    const before = rows[0]?.seq ?? LAST_SEQ
    await endWaiting(accountId, before, command)
    await steps.letGo(accountId, { items: (await goingBefore(accountId, before, command)).items, channels: chats, before, command })
    const { runs, items } = await goingBefore(accountId, before, command)
    await db.tx(tx => lookAtQuiet(platform, tx, accountId))
    await db.tx(async tx => {
      const together = await work.stopTogether(tx, accountId, runs, () => true)
      await tx.query('update channels_runs set stopped_by = $3 where account_id = $1 and run_id = any($2) and stopped_by is null', [accountId, together.map(({ asked }) => asked), command])
    })
    const ended = await endedBy(accountId, command)
    return {
      stopped: await Promise.all(items.map(id => named(accountId, id))),
      letGo: [
        ...ended.flatMap(({ key, item, title }) => (item === null ? [{ id: null, title, key }] : [])),
        ...(await Promise.all([...new Set(ended.toReversed().flatMap(({ item }) => item ?? []))].filter(id => !items.includes(id)).map(id => named(accountId, id)))),
      ],
    }
  }

  work.material(async (tx, { accountId, runId, requestId }) => {
    if (!isStep(requestId)) return null
    const { rows } = await tx.query<{ id: string }>('select id from channels_inbound where account_id = $1 and (run_id = $2 or step = $3)', [accountId, runId, requestId])
    return rows.length ? conversation.proposed(tx, accountId, rows.map(row => row.id)) : null
  })
  work.deletedMessages(async (tx, accountId, runs) => {
    const { rows } = await tx.query<{ run_id: RunId }>(
      `select distinct head.run_id from channels_inbound head
       where head.account_id = $1 and head.run_id = any($2)
         and (head.text_deleted_at is not null or exists (
           select 1 from channels_inbound part where part.account_id = $1 and part.joined_to = head.id and part.text_deleted_at is not null
         ))`,
      [accountId, runs],
    )
    return new Set(rows.map(row => row.run_id))
  })
  work.standing(async (tx, accountId, runs) => {
    const { rows } = await tx.query<{ id: string; run_id: string }>('select id, run_id from channels_inbound where account_id = $1 and run_id = any($2)', [accountId, runs.map(run => run.id)])
    return conversation.standing(tx, accountId, runs.map(({ id, agreed }) => ({ agreed, keys: rows.flatMap(row => (row.run_id === id ? [row.id] : [])) })))
  })

  work.startedIn(async (tx, { accountId, requestId }) => {
    const { rows } = await tx.query<{ channel: string }>('select channel from channels_inbound where account_id = $1 and id = $2 and channel = any($3)', [accountId, startedBy(requestId), chats])
    return rows[0]?.channel ?? null
  })

  const sent = createSent(platform, channels, records)

  const begun = async (accountId: AccountId, key: string): Promise<boolean> =>
    (await db.query(`select 1 from channels_sends where account_id = $1 and (key = $2 or ${partOf('$2')}) limit 1`, [accountId, key])).rowCount > 0

  async function outgoingOf({ accountId, channel, text, titled, answer, notice, buttons, again, open, closed, isClosed }: Spoken): Promise<Outgoing> {
    const { adapter } = channels.of(channel)
    const read = answer && await docs.blocks(accountId, keepingLines(answer.markdown), [], docs.messageDeadline())
    return { text: (open && !adapter.chats ? withLink(text, open) : text) + (again && !adapter.chats ? retryLine(await again()) : ''), files: [], ...(titled && { titled }), ...(closed && { closed }), ...(isClosed && { isClosed }), ...(open && adapter.chats && { open }), ...(read?.ok && { drawn: { quoted: answer?.quoted ?? [], blocks: read.body } }), ...(notice && !adapter.chats && { notice: { subject: notice.subject, stop: await notice.stop() } }), ...(buttons && { buttons }) }
  }

  conversation.connect({
    stopWork,
    takeWork,
    undoWork: createUndo({ clock, outbox: platform.outbox, conversation, channels, records, work }),
    over: (tx, accountId) => lookAtQuiet(platform, tx, accountId),
    sent: {
      lock: sent.lock,
      about: sent.about,
      async forget(tx, accountId, keys, unsent) {
        await sent.forget(tx, accountId, keys, unsent)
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
    async partly({ accountId, key, channel }) {
      return channels.of(channel).adapter.chats && (await howItWent(db, accountId, key)).how === 'part'
    },
    dropRest: (accountId, key) => dropRest(db, accountId, key),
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
      const outgoing = await outgoingOf(spoken)
      const result = await sender.sendRecorded(key, { accountId, workItemId: itemId, channel, address }, outgoing)
      log.info('channels.said', { key, result, accountId })
      if (result === 'cut' && !spoken.isClosed) await conversation.holdBack(db, accountId, key, 'not_readable')
      if (result === 'cut' || (result === 'unknown' && (await howItWent(db, accountId, key)).how === 'part')) return 'cut'
      return before && result === 'unknown' ? 'may_have_arrived' : undefined
    },
  })
}
