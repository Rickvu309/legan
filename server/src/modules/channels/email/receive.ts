import { HttpError, newId, whole, type AccountId, type InboundId, type Platform, type Tx } from '../../../platform/index.ts'
import { seedSigninAddress, type AccountLookup } from '../accounts.ts'
import { sha256 } from '../crypto.ts'
import { cloudflareDmarc, headerFields, MAX_EMAIL_BYTES, namesRecipient, recipient, type Envelope, type HeaderField, type ParsedEmail } from './email.ts'
import { STRANGER_TOPIC, type Stranger } from './stranger.ts'
import { NOT_TAKEN_TOPIC, TELL_TOPIC, type AboutMessage, type Tell } from '../tell.ts'
import type { BotHandle } from '../../bot/index.ts'
import { emailHeard } from './heard.ts'
import { readMail } from './large.ts'
import { knownIssueOf } from './ownMail.ts'
import { isHeard, lockRawFile, RAW_MAIL_FOLDER, storeInbound, type Decision, type Stored } from '../store.ts'

export type EmailPayload = {
  envelope: { to: string; rawSize: number }
  parsed: ParsedEmail | null
}

const held = (reason: Decision['reason'], accountId: AccountId | null = null): Decision => ({ status: 'held', reason, accountId, kind: 'email', continuesItemId: null })

function headerMessageId(fields: readonly HeaderField[]): string | null {
  const value = fields.find(field => field.name === 'message-id')?.value ?? ''
  return /<[^<>\s]{1,500}>/.exec(whole(value))?.[0] ?? null
}

type Effect = (tx: Tx, inboundId: InboundId) => Promise<void>

const STRANGER_EVERY_MS = 24 * 60 * 60_000

const STRANGERS_A_DAY = 5

function mayAnswer(fields: readonly HeaderField[], parsed: ParsedEmail, to: string, domain: string): boolean {
  if (parsed.automatic.length || !namesRecipient(fields, to)) return false
  if (fields.some(field => field.name.startsWith('list-'))) return false
  const returnPath = fields.find(field => field.name === 'return-path')?.value.trim()
  if (returnPath === '<>' || returnPath === '') return false
  const address = parsed.from?.address ?? ''
  return !address.endsWith(`@${domain}`) && !address.endsWith(`.${domain}`)
}

async function ownerOf(tx: Tx, lookup: AccountLookup, address: string): Promise<AccountId | null> {
  const allowed = await tx.query<{ account_id: AccountId }>('select account_id from channels_email_senders where address = $1 and verified_at is not null', [address])
  return allowed.rows[0]?.account_id ?? (await lookup.accountByEmail(address, tx))?.id ?? null
}

async function isFirstToday(tx: Tx, address: string, now: Date): Promise<boolean> {
  const { rowCount } = await tx.query(
    `insert into channels_stranger_replies (address, replied_at) values ($1, $2)
     on conflict (address) do update set replied_at = excluded.replied_at where channels_stranger_replies.replied_at <= $3`,
    [address, now, new Date(now.getTime() - STRANGER_EVERY_MS)],
  )
  return rowCount > 0
}

function tellOwner(platform: Platform, conversation: BotHandle, accountId: AccountId, address: string): Effect {
  return async (tx, inboundId) => {
    await tx.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`channels:strangers:${accountId}`])
    const { rows } = await tx.query<{ address: string }>(
      `select distinct payload#>>'{parsed,from,address}' as address from channels_inbound
       where account_id = $1 and channel = 'email' and status = 'held' and reason = 'unknown_sender' and received_at >= $2 and id <> $3
         and payload#>>'{parsed,from,address}' is not null and jsonb_array_length(coalesce(payload#>'{parsed,automatic}', '[]')) = 0`,
      [accountId, await conversation.dayBegan(tx, accountId), inboundId],
    )
    if (rows.length < STRANGERS_A_DAY && !rows.some(row => row.address === address)) await platform.outbox.add(tx, NOT_TAKEN_TOPIC, `${inboundId}:not_taken`, { accountId, inboundId } satisfies AboutMessage)
  }
}

function answerStranger(platform: Platform, address: string, now: Date): Effect {
  return async tx => {
    if (await isFirstToday(tx, address, now)) await platform.outbox.add(tx, STRANGER_TOPIC, newId('stranger', now.getTime()), { address } satisfies Stranger)
  }
}

async function decide(tx: Tx, platform: Platform, conversation: BotHandle, lookup: AccountLookup, envelope: Envelope, fields: readonly HeaderField[], parsed: ParsedEmail | null, tooLarge: boolean): Promise<{ decision: Decision; effect?: Effect }> {
  const domain = platform.config.channels.taskEmailDomain
  const to = recipient(envelope.to, domain)
  const tokenOwner = to.kind === 'reply' ? ((await tx.query<{ account_id: AccountId }>('select account_id from channels_reply_tokens where token = $1', [to.token])).rows[0]?.account_id ?? null) : null
  if (tooLarge) return { decision: held('too_large', tokenOwner) }
  if (!parsed?.from || parsed.fromCount !== 1) return { decision: held('malformed', tokenOwner) }
  if (to.kind === 'other') return { decision: held('no_account') }
  const fromAddress = parsed.from.address
  const dmarc = cloudflareDmarc(fields, fromAddress.slice(fromAddress.lastIndexOf('@') + 1))
  if (!dmarc.pass) return { decision: held('dmarc', (await ownerOf(tx, lookup, fromAddress)) ?? tokenOwner) }
  const now = platform.clock.now()

  if (to.kind === 'verify') {
    const { rows } = await tx.query<{ account_id: AccountId }>(
      `select s.account_id from channels_email_senders s
       where s.verify_hash = $1 and s.address = $2 and s.verify_expires_at > $3 and s.verified_at is null
         and not exists (select 1 from channels_email_senders o where o.address = s.address and o.verified_at is not null)
       for update`,
      [sha256(to.code), fromAddress, now],
    )
    const accountId = rows[0]?.account_id
    if (!accountId) return { decision: held('unknown_sender') }
    return {
      decision: { status: 'ignored', reason: 'sender_verified', accountId, kind: 'verify', continuesItemId: null },
      effect: async t => {
        await t.query(
          'update channels_email_senders set verified_at = $3, verify_hash = null, verify_expires_at = null where account_id = $1 and address = $2',
          [accountId, fromAddress, now],
        )
      },
    }
  }

  const sender = await tx.query<{ account_id: AccountId }>('select account_id from channels_email_senders where address = $1 and verified_at is not null', [fromAddress])
  let accountId = sender.rows[0]?.account_id
  if (!accountId) {
    const owner = await lookup.accountByEmail(fromAddress, tx)
    if (owner && (await seedSigninAddress(tx, owner.id, owner.email, now))) accountId = owner.id
  }
  if (!accountId) {
    const isAnswered = (to.kind === 'task' || tokenOwner !== null) && mayAnswer(fields, parsed, to.kind === 'task' ? `task@${domain}` : envelope.to.trim().toLowerCase(), domain)
    return { decision: held('unknown_sender', tokenOwner), ...(isAnswered ? { effect: tokenOwner ? tellOwner(platform, conversation, tokenOwner, fromAddress) : answerStranger(platform, fromAddress, now) } : {}) }
  }
  if (parsed.automatic.length) return { decision: { status: 'ignored', reason: 'automatic', accountId, kind: 'automatic', continuesItemId: null } }

  const answers = parsed.inReplyTo.length ? parsed.inReplyTo : parsed.references
  const startsNothing = (told: (inboundId: InboundId) => string): { decision: Decision; effect: Effect } => ({
    decision: { status: 'ignored', reason: 'answers_notice', accountId, kind: 'reply', continuesItemId: null },
    effect: (t, inboundId) => platform.outbox.add(t, TELL_TOPIC, `answers_notice:${told(inboundId)}`, { accountId, inboundId, what: 'answers_notice' } satisfies Tell),
  })
  const ownNotice = async () => (await tx.query<{ id: string }>(
    "select email_message_id as id from channels_outbound where account_id = $1 and channel = 'email' and work_item_id is null and email_message_id = any($2) order by created_at desc limit 1",
    [accountId, answers],
  )).rows[0]?.id
  if (to.kind === 'notice') {
    const known = await ownNotice()
    const answered = answers.at(-1)
    return startsNothing(inboundId => known ?? `${accountId}:${answered ? sha256(answered) : inboundId}`)
  }

  let continuesItemId: string | null = null
  if (to.kind === 'reply') {
    const token = await tx.query<{ work_item_id: string }>('select work_item_id from channels_reply_tokens where token = $1 and account_id = $2', [to.token, accountId])
    continuesItemId = token.rows[0]?.work_item_id ?? null
  }
  const threadIds = [...parsed.inReplyTo, ...parsed.references]
  if (!continuesItemId && threadIds.length) {
    const sent = await tx.query<{ work_item_id: string }>(
      `select work_item_id from channels_outbound where account_id = $1 and channel = 'email' and work_item_id is not null and email_message_id = any($2)
       order by created_at desc limit 1`,
      [accountId, threadIds],
    )
    continuesItemId = sent.rows[0]?.work_item_id ?? (await knownIssueOf(tx, accountId, parsed))
    const notice = continuesItemId === null ? await ownNotice() : undefined
    if (notice) return startsNothing(() => notice)
  }
  const text = parsed.text.trim()
  const content = Boolean(text) || parsed.attachmentCount > 0 || (continuesItemId === null && Boolean(parsed.subject.trim()))
  if (!content) return { decision: { status: 'ignored', reason: 'empty', accountId, kind: continuesItemId ? 'reply' : 'new', continuesItemId: null } }
  return { decision: { status: 'accepted', reason: null, accountId, kind: continuesItemId ? 'reply' : 'new', continuesItemId } }
}

export async function receiveEmail(platform: Platform, conversation: BotHandle, lookup: AccountLookup, envelope: Envelope, body: Uint8Array): Promise<Stored> {
  const tooLarge = envelope.rawSize > MAX_EMAIL_BYTES || body.byteLength !== envelope.rawSize
  const bodyHash = sha256(body)
  const rawFileKey = `${RAW_MAIL_FOLDER}/${bodyHash}.eml`
  const fields = headerFields(body)
  let parsed: ParsedEmail | null = null
  if (!tooLarge) {
    try {
      parsed = await readMail(body, fields)
    } catch (error) {
      if (error instanceof HttpError) throw error
      parsed = null
    }
  }
  const sourceId = parsed?.messageId ?? headerMessageId(fields) ?? `sha256:${bodyHash}`
  const payload: EmailPayload = { envelope: { to: envelope.to.toLowerCase().slice(0, 320), rawSize: envelope.rawSize }, parsed }
  const heard = emailHeard(payload)
  return platform.db.tx(async tx => {
    const { decision, effect } = await decide(tx, platform, conversation, lookup, envelope, fields, parsed, tooLarge)
    if (decision.accountId && isHeard(decision)) await conversation.lock(tx, decision.accountId)
    const result = await storeInbound(tx, conversation, { channel: 'email', sourceId, rawFileKey, payload, receivedAt: platform.clock.now() }, decision, heard && { ...heard, origin: 'outside' })
    if (!result.stored) return result
    await lockRawFile(tx, rawFileKey)
    await platform.files.put(rawFileKey, body)
    if (effect) await effect(tx, result.id)
    return result
  })
}
