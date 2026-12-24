import { HttpError, type AccountId, type Platform } from '../../../platform/index.ts'
import { randomSecret, seal, sha256, startCode, TOKEN_KEY_VERSION, unseal } from '../crypto.ts'
import { TelegramError, telegramApi, type TelegramApi } from './telegram-api.ts'

export const TOKEN_SHAPE: RegExp = /^\d{3,20}:[A-Za-z0-9_-]{20,100}$/
export const HOOK_PATTERN: RegExp = /^[A-Za-z0-9_-]{32}$/
const CONNECT_TIMEOUT_MS = 10_000
export const COMMANDS: ReadonlyArray<{ command: string; description: string }> = [
  { command: 'new', description: 'Start a new task' },
  { command: 'now', description: 'See what is going on' },
  { command: 'stop', description: 'Stop what you started here' },
  { command: 'pause', description: 'Stop notices for a while' },
]

export type TelegramBot = {
  username: string
  connectedAt: string
  linked: { username: string | null; linkedAt: string } | null
  startUrl: string | null
}

export type TelegramState = { available: false } | { available: true; bot: TelegramBot | null }

export type Hook = { accountId: AccountId; botId: number; username: string; chatId: number | null; startCode: string | null; secretHash: string; connectedAt: Date }

export type OwnBot = { api: TelegramApi; botId: number; chatId: number | null }

type BotRow = {
  account_id: AccountId
  bot_id: string
  username: string
  hook_id: string
  secret_hash: string
  token_sealed: Buffer
  token_key_version: number
  chat_id: string | null
  telegram_user_id: string | null
  chat_username: string | null
  new_armed_at: Date | null
  linked_at: Date | null
  connected_at: Date
}

export type Bots = {
  state(accountId: AccountId): Promise<TelegramState>
  connect(accountId: AccountId, token: string): Promise<TelegramBot>
  disconnect(accountId: AccountId): Promise<'told' | 'not_told' | null>
  byHook(hookId: string): Promise<Hook | null>
  own(accountId: AccountId): Promise<OwnBot | null>
}

const context = (accountId: AccountId) => `channels.telegram.token:${accountId}`

export const unavailable = (): HttpError => new HttpError(404, 'channel_unavailable', 'Telegram isn’t available yet.')

function fromTelegram(error: unknown): HttpError {
  if (error instanceof TelegramError && (error.status === 401 || error.status === 404)) {
    return new HttpError(400, 'token_rejected', 'Telegram did not accept this token. Copy it again from BotFather, or send /token to BotFather for a new one.')
  }
  return new HttpError(503, 'telegram_unreachable', 'Legan could not reach Telegram. Try again in a minute.')
}

async function asking<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call()
  } catch (error) {
    throw fromTelegram(error)
  }
}

function tokenOf(k: Uint8Array, row: BotRow): string | null {
  if (row.token_key_version !== TOKEN_KEY_VERSION) return null
  try {
    return unseal(k, row.token_sealed, context(row.account_id))
  } catch {
    return null
  }
}

function view(k: Uint8Array, row: BotRow): TelegramBot {
  return {
    username: row.username,
    connectedAt: row.connected_at.toISOString(),
    linked: row.linked_at ? { username: row.chat_username, linkedAt: row.linked_at.toISOString() } : null,
    startUrl: row.chat_id === null ? `https://t.me/${row.username}?start=${startCode(k, row.hook_id)}` : null,
  }
}

const lockAccount = (accountId: AccountId) => `channels.telegram.account.${accountId}`

export function createBots(platform: Platform): Bots {
  const { db, clock, log } = platform
  const c = platform.config.channels
  const key = () => c.tokenKey?.reveal() ?? null
  const api = (token: string, timeoutMs?: number) => telegramApi(c.telegramApiUrl, token, timeoutMs)
  const hookUrl = (hookId: string) => `${platform.config.siteOrigin}/api/channels/telegram/hook/${hookId}`

  async function retire(k: Uint8Array, row: BotRow, why: string): Promise<boolean> {
    const token = tokenOf(k, row)
    if (!token) {
      log.warn('channels.telegram_retire_skipped', { botId: row.bot_id, why, reason: 'token_unreadable' })
      return false
    }
    try {
      await api(token, CONNECT_TIMEOUT_MS).deleteWebhook()
      return true
    } catch (error) {
      log.warn('channels.telegram_retire_failed', { botId: row.bot_id, why, status: error instanceof TelegramError ? error.status : null })
      return false
    }
  }

  return {
    async state(accountId) {
      const k = key()
      if (!k) return { available: false }
      const { rows } = await db.query<BotRow>('select * from channels_telegram_bots where account_id = $1', [accountId])
      const row = rows[0]
      return { available: true, bot: row ? view(k, row) : null }
    },

    async connect(accountId, given) {
      const k = key()
      if (!k) throw unavailable()
      const token = given.trim()
      if (!TOKEN_SHAPE.test(token)) throw new HttpError(400, 'token_invalid', 'That does not look like a bot token. Copy the whole token BotFather sent you, like 123456789:AAH…')
      const bot = api(token, CONNECT_TIMEOUT_MS)
      const me = await asking(() => bot.getMe())
      let pointed = false
      let previous: BotRow | undefined
      let saved: BotRow
      try {
        saved = await db.tx(async tx => {
          await tx.query('select pg_advisory_xact_lock(hashtext($1))', [lockAccount(accountId)])
          await tx.query('select pg_advisory_xact_lock(hashtext($1))', [`channels.telegram.bot.${me.id}`])
          const taken = await tx.query('select 1 from channels_telegram_bots where bot_id = $1 and account_id <> $2', [me.id, accountId])
          if (taken.rowCount) throw new HttpError(409, 'bot_taken', 'This bot is connected to another Legan account. Disconnect it there, or create a new bot with BotFather.')
          previous = (await tx.query<BotRow>('select * from channels_telegram_bots where account_id = $1', [accountId])).rows[0]
          const same = previous !== undefined && Number(previous.bot_id) === me.id
          const hookId = randomSecret(24)
          const secret = randomSecret(32)
          await asking(() => bot.setWebhook(hookUrl(hookId), secret))
          pointed = true
          const { rows } = await tx.query<BotRow>(
            `insert into channels_telegram_bots (account_id, bot_id, username, hook_id, secret_hash, token_sealed, token_key_version, chat_id, telegram_user_id, chat_username, linked_at, connected_at)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
             on conflict (account_id) do update set
               bot_id = excluded.bot_id, username = excluded.username, hook_id = excluded.hook_id, secret_hash = excluded.secret_hash,
               token_sealed = excluded.token_sealed, token_key_version = excluded.token_key_version, chat_id = excluded.chat_id,
               telegram_user_id = excluded.telegram_user_id, chat_username = excluded.chat_username, linked_at = excluded.linked_at,
               connected_at = excluded.connected_at, new_armed_at = null
             returning *`,
            [
              accountId, me.id, me.username, hookId, sha256(secret), seal(k, token, context(accountId)), TOKEN_KEY_VERSION,
              same ? previous?.chat_id : null,
              same ? previous?.telegram_user_id : null,
              same ? previous?.chat_username : null,
              same ? previous?.linked_at : null,
              clock.now(),
            ],
          )
          const row = rows[0]
          if (!row) throw new Error('The bot row was not written.')
          return row
        })
      } catch (error) {
        if (pointed && (!previous || Number(previous.bot_id) !== me.id)) {
          await bot.deleteWebhook().catch(() => log.warn('channels.telegram_unpoint_failed', { botId: me.id }))
        }
        throw error
      }
      if (previous && Number(previous.bot_id) !== me.id) await retire(k, previous, 'replaced')
      try {
        await bot.setMyCommands(COMMANDS)
      } catch (error) {
        log.warn('channels.telegram_commands_failed', { botId: me.id, status: error instanceof TelegramError ? error.status : null })
      }
      log.info('channels.telegram_connected', { accountId, botId: me.id, replaced: previous ? Number(previous.bot_id) !== me.id : false })
      return view(k, saved)
    },

    async disconnect(accountId) {
      const k = key()
      return db.tx(async tx => {
        await tx.query('select pg_advisory_xact_lock(hashtext($1))', [lockAccount(accountId)])
        const row = (await tx.query<BotRow>('select * from channels_telegram_bots where account_id = $1', [accountId])).rows[0]
        if (!row) return null
        const told = k !== null && (await retire(k, row, 'disconnected'))
        if (!k) log.warn('channels.telegram_retire_skipped', { botId: row.bot_id, why: 'disconnected', reason: 'no_key' })
        await tx.query('delete from channels_telegram_bots where account_id = $1', [accountId])
        log.info('channels.telegram_disconnected', { accountId, botId: row.bot_id })
        return told ? 'told' : 'not_told'
      })
    },

    async byHook(hookId) {
      const k = key()
      if (!k || !HOOK_PATTERN.test(hookId)) return null
      const row = (await db.query<BotRow>('select * from channels_telegram_bots where hook_id = $1', [hookId])).rows[0]
      if (!row) return null
      return {
        accountId: row.account_id,
        botId: Number(row.bot_id),
        username: row.username,
        chatId: row.chat_id === null ? null : Number(row.chat_id),
        startCode: row.chat_id === null ? startCode(k, row.hook_id) : null,
        secretHash: row.secret_hash,
        connectedAt: row.connected_at,
      }
    },

    async own(accountId) {
      const k = key()
      if (!k) return null
      const row = (await db.query<BotRow>('select * from channels_telegram_bots where account_id = $1', [accountId])).rows[0]
      if (!row) return null
      const token = tokenOf(k, row)
      if (!token) {
        log.warn('channels.telegram_token_unreadable', { accountId, botId: row.bot_id })
        return null
      }
      return { api: api(token), botId: Number(row.bot_id), chatId: row.chat_id === null ? null : Number(row.chat_id) }
    },
  }
}
