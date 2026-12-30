import { HttpError, type AccountId, type ModuleHandle, type Platform, type Tx } from '../../../platform/index.ts'
import { hookSecret, isStartCode, randomSecret, seal, sha256, startCode, TOKEN_KEY_VERSION, unseal } from '../crypto.ts'
import { TelegramError, telegramApi, type TelegramApi } from './telegram-api.ts'

export const TOKEN_SHAPE: RegExp = /^\d{3,20}:[A-Za-z0-9_-]{20,100}$/
export const HOOK_PATTERN: RegExp = /^[A-Za-z0-9_-]{32}$/
const CONNECT_TIMEOUT_MS = 10_000
const LOOK_TIMEOUT_MS = 3000
const LOOK_KEPT_MS = 60_000
const BOT_LIMITS = { work: 'changing a Telegram bot', lockMs: 2 * CONNECT_TIMEOUT_MS + 5000 }
const TAKES_PRESSES = 2
const HEARS_EDITS = 3
const HOUR_MS = 60 * 60_000
const DAY_MS = 24 * HOUR_MS
const LOOK_AFTER_MS = 60_000
const DUE = `(look_at <= $1 or ($2 and look_at is null and updates < ${TAKES_PRESSES}))`
export const COMMANDS: ReadonlyArray<{ command: string; description: string }> = [
  { command: 'new', description: 'Start a new task' },
  { command: 'now', description: 'See what is going on' },
  { command: 'stop', description: 'Stop what you started here' },
  { command: 'pause', description: 'Stop notices for a while' },
  { command: 'help', description: 'See what you can write and send' },
]

export type TelegramBot = {
  username: string
  connectedAt: string
  linked: { username: string | null; linkedAt: string } | null
  startUrl: string | null
}

export type TelegramState = { available: false } | { available: true; bot: TelegramBot | null }

export type Points = 'here' | 'elsewhere' | 'unknown'

export type Hook = { accountId: AccountId; botId: number; username: string; chatId: number | null; userId: number | null; hookId: string; links(code: string): boolean; secretHashes: string[]; connectedAt: Date }

export type OwnBot = { api: TelegramApi; botId: number; chatId: number | null; takesPresses: boolean }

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
  linked_at: Date | null
  connected_at: Date
  look_at: Date | null
  updates: number
  old_secret_hash: string | null
}

export type Closing = NonNullable<Parameters<NonNullable<NonNullable<ModuleHandle['erase']>['close']>>[2]>

export type Bots = {
  state(accountId: AccountId): Promise<TelegramState>
  points(accountId: AccountId): Promise<Points>
  connect(accountId: AccountId, token: string, account?: (id: AccountId) => Promise<unknown>): Promise<TelegramBot>
  disconnect(accountId: AccountId, expected?: string, closing?: Closing): Promise<'told' | 'not_told' | null>
  silence(accountId: AccountId, closing: Closing): Promise<boolean>
  byHook(hookId: string): Promise<Hook | null>
  own(accountId: AccountId): Promise<OwnBot | null>
  renewNext(): Promise<boolean>
}

const context = (accountId: AccountId) => `channels.telegram.token:${accountId}`

export const unavailable = (): HttpError => new HttpError(404, 'channel_unavailable', 'Telegram isn’t available yet.')

const notConnected = () => new HttpError(503, 'not_connected', 'Connecting the bot didn’t work. Try again in a minute.')

const tokenRejected = (error: unknown) => error instanceof TelegramError && (error.status === 401 || error.status === 404)

function fromTelegram(error: unknown): HttpError {
  if (tokenRejected(error)) {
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

function view(k: Uint8Array, row: BotRow, now: Date): TelegramBot {
  return {
    username: row.username,
    connectedAt: row.connected_at.toISOString(),
    linked: row.linked_at ? { username: row.chat_username, linkedAt: row.linked_at.toISOString() } : null,
    startUrl: row.chat_id === null ? `https://t.me/${row.username}?start=${startCode(k, row.hook_id, row.connected_at, now)}` : null,
  }
}

const hookPath = (hookId: string) => `/api/channels/telegram/hook/${hookId}`

const isAt = (address: string, hookId: string): boolean => address.endsWith(hookPath(hookId))

const pointsHere = async (bot: TelegramApi, hookId: string): Promise<boolean> => isAt(await bot.webhookUrl(), hookId)

const isHook = (address: string, origins: readonly string[]): boolean => {
  const url = URL.parse(address)
  return url !== null && origins.includes(url.origin) && url.pathname.startsWith(hookPath('')) && HOOK_PATTERN.test(url.pathname.slice(hookPath('').length))
}

const lockAccount = (accountId: AccountId) => `channels.telegram.account.${accountId}`

const lockBot = (botId: number) => `channels.telegram.bot.${botId}`

const currentBot = async (tx: Tx, accountId: AccountId) =>
  (await tx.query<BotRow>('select * from channels_telegram_bots where account_id = $1', [accountId])).rows[0]

export function createBots(platform: Platform): Bots {
  const { db, clock, log } = platform
  const c = platform.config.channels
  const key = () => c.tokenKey?.reveal() ?? null
  const api = (token: string, timeoutMs?: number) => telegramApi(c.telegramApiUrl, token, timeoutMs)
  const hookUrl = (hookId: string) => `${platform.config.siteOrigin}${hookPath(hookId)}`

  const looks = new Map<string, { until: number; points: Promise<Points> }>()

  async function look(k: Uint8Array, row: BotRow): Promise<Points> {
    const token = tokenOf(k, row)
    if (!token) return 'unknown'
    try {
      return (await pointsHere(api(token, LOOK_TIMEOUT_MS), row.hook_id)) ? 'here' : 'elsewhere'
    } catch (error) {
      log.warn('channels.telegram_look_failed', { accountId: row.account_id, botId: row.bot_id, status: error instanceof TelegramError ? error.status : null })
      return tokenRejected(error) ? 'elsewhere' : 'unknown'
    }
  }

  async function retire(k: Uint8Array, row: BotRow, why: string, timeoutMs = CONNECT_TIMEOUT_MS): Promise<boolean> {
    const token = tokenOf(k, row)
    if (!token || timeoutMs < 1) {
      log.warn('channels.telegram_retire_skipped', { botId: row.bot_id, why, reason: token ? 'out_of_time' : 'token_unreadable' })
      return false
    }
    try {
      await api(token, Math.floor(timeoutMs)).deleteWebhook()
      return true
    } catch (error) {
      log.warn('channels.telegram_retire_failed', { botId: row.bot_id, why, status: error instanceof TelegramError ? error.status : null })
      return false
    }
  }

  async function showCommands(bot: TelegramApi, botId: number): Promise<void> {
    try {
      await bot.setMyCommands(COMMANDS)
    } catch (error) {
      log.warn('channels.telegram_commands_failed', { botId, status: error instanceof TelegramError ? error.status : null })
    }
  }

  function locked<T>(accountId: AccountId, botId: number | null, work: (tx: Tx) => Promise<T>, endsAt = Infinity) {
    return db.tx(async tx => {
      await tx.query('select pg_advisory_xact_lock(hashtext($1))', [lockAccount(accountId)])
      if (botId !== null) await tx.query('select pg_advisory_xact_lock(hashtext($1))', [lockBot(botId)])
      return work(tx)
    }, { ...BOT_LIMITS, endsAt })
  }

  async function followRecord(k: Uint8Array, bot: TelegramApi, accountId: AccountId, botId: number, hookId: string): Promise<BotRow | null> {
    const read = () => locked(accountId, botId, async tx => (await tx.query<BotRow>('select * from channels_telegram_bots where bot_id = $1', [botId])).rows[0])
    let row = await read()
    if (row?.hook_id === hookId) return row
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        if (row) await bot.setWebhook(hookUrl(row.hook_id), hookSecret(k, row.hook_id), 'keep')
        else await bot.deleteWebhook()
      } catch (error) {
        log.warn('channels.telegram_unpoint_failed', { botId, status: error instanceof TelegramError ? error.status : null })
      }
      const current = await read()
      if (current?.hook_id === row?.hook_id) break
      row = current
    }
    return null
  }

  async function renew(k: Uint8Array, row: BotRow): Promise<TelegramApi | null> {
    const { account_id: accountId, bot_id: botId, hook_id: hookId } = row
    const isAsked = row.updates >= TAKES_PRESSES
    const finish = (ms: number | null, secret?: string) => locked(accountId, null, async tx => {
      const saved = await tx.query(
        `update channels_telegram_bots set look_at = $4,
           old_secret_hash = case when $5::text is not null then secret_hash when updates < $6 then old_secret_hash end,
           secret_hash = coalesce($5, secret_hash), updates = case when $5 is null then updates else $7 end
         where account_id = $1 and hook_id = $2 and look_at = $3`,
        [accountId, hookId, row.look_at, ms === null ? null : new Date(clock.now().getTime() + ms), secret ? sha256(secret) : null, TAKES_PRESSES, HEARS_EDITS],
      )
      return saved.rowCount > 0
    })
    const token = tokenOf(k, row)
    if (!token) {
      if (isAsked) {
        await finish(null)
        return null
      }
      log.warn('channels.telegram_renew_skipped', { accountId, botId, reason: 'token_unreadable' })
      await finish(DAY_MS)
      return null
    }
    const bot = api(token, CONNECT_TIMEOUT_MS)
    const secret = hookSecret(k, hookId)
    let pointing = false
    try {
      const address = await bot.webhookUrl()
      const isHere = isAt(address, hookId)
      const recent = address === '' && clock.now().getTime() - row.connected_at.getTime() < 5 * LOOK_AFTER_MS
      const isOurs = recent || isHere || isHook(address, platform.config.ownOrigins)
      if (!isOurs) log.warn('channels.telegram_renew_skipped', { accountId, botId, reason: 'points_elsewhere' })
      if (isAsked ? isHere || !isOurs : !isOurs) {
        await finish(isAsked ? null : DAY_MS)
        return null
      }
      pointing = true
      await bot.setWebhook(hookUrl(hookId), secret, 'keep')
      if (!isHere) log.info('channels.telegram_pointed_back', { accountId, botId })
    } catch (error) {
      if (!(error instanceof TelegramError)) throw error
      log.warn('channels.telegram_renew_failed', { accountId, botId, status: error.status })
      const saved = await finish(error.definite && error.status !== null && error.status !== 429 ? DAY_MS : HOUR_MS)
      if (!saved && pointing) await followRecord(k, bot, accountId, Number(botId), hookId)
      return null
    }
    if (!await finish(DAY_MS, secret)) {
      await followRecord(k, bot, accountId, Number(botId), hookId)
      return null
    }
    log.info('channels.telegram_renewed', { accountId, botId })
    return bot
  }

  async function disconnect(accountId: AccountId, expected?: string, closing?: Closing): Promise<'told' | 'not_told' | null> {
    const k = key()
    for (let attempt = 0; attempt < 3; attempt++) {
      const row = await locked(accountId, null, tx => currentBot(tx, accountId))
      if (!row || (expected && row.hook_id !== expected)) return null
      const started = performance.now()
      const told = k !== null && (await retire(k, row, 'disconnected', closing?.leftMs))
      if (closing) closing.leftMs -= performance.now() - started
      if (!k) log.warn('channels.telegram_retire_skipped', { botId: row.bot_id, why: 'disconnected', reason: 'no_key' })
      const removed = await locked(accountId, null, tx => tx.query('delete from channels_telegram_bots where account_id = $1 and hook_id = $2', [accountId, row.hook_id]))
      if (!removed.rowCount) continue
      log.info('channels.telegram_disconnected', { accountId, botId: row.bot_id })
      if (!told) closing?.untold.add(row.bot_id)
      return told ? 'told' : 'not_told'
    }
    throw new HttpError(503, 'database_busy', 'Legan is taking too long to answer. Try again in a minute.')
  }

  async function silence(accountId: AccountId, closing: Closing): Promise<boolean> {
    const k = key()
    const endsAt = performance.now() + closing.leftMs
    const read = () => locked(accountId, null, tx => currentBot(tx, accountId), endsAt)
    try {
      const row = await read()
      if (!row) return true
      return k !== null && (await retire(k, row, 'erased', endsAt - performance.now())) && (await read())?.hook_id === row.hook_id
    } finally {
      closing.leftMs = endsAt - performance.now()
    }
  }

  return {
    async state(accountId) {
      const k = key()
      if (!k) return { available: false }
      const { rows } = await db.query<BotRow>('select * from channels_telegram_bots where account_id = $1', [accountId])
      const row = rows[0]
      return { available: true, bot: row ? view(k, row, clock.now()) : null }
    },

    async points(accountId) {
      const k = key()
      if (!k) return 'unknown'
      const row = (await db.query<BotRow>('select * from channels_telegram_bots where account_id = $1', [accountId])).rows[0]
      if (!row) return 'unknown'
      const now = clock.now().getTime()
      for (const [hookId, { until }] of looks) if (until <= now) looks.delete(hookId)
      const kept = looks.get(row.hook_id)
      if (kept) return kept.points
      const points = look(k, row)
      looks.set(row.hook_id, { until: now + LOOK_KEPT_MS, points })
      return points
    },

    async connect(accountId, given, account) {
      const k = key()
      if (!k) throw unavailable()
      const token = given.trim()
      if (!TOKEN_SHAPE.test(token)) throw new HttpError(400, 'token_invalid', 'That does not look like a bot token. Copy the whole token BotFather sent you, like 123456789:AAH…')
      const bot = api(token, CONNECT_TIMEOUT_MS)
      const me = await asking(() => bot.getMe())
      const available = async (tx: Tx) => {
        const taken = await tx.query('select 1 from channels_telegram_bots where bot_id = $1 and account_id <> $2', [me.id, accountId])
        if (taken.rowCount) throw new HttpError(409, 'bot_taken', 'This bot is connected to another Legan account. Disconnect it there, or create a new bot with BotFather.')
        return currentBot(tx, accountId)
      }
      const mark = await locked(accountId, me.id, async tx => {
        const row = await available(tx)
        if (row && Number(row.bot_id) === me.id) {
          const nextLook = clock.now().getTime() + LOOK_AFTER_MS
          const noted = row.look_at?.getTime() ?? 0
          const afterClaim = noted >= nextLook && noted < nextLook + LOOK_AFTER_MS ? noted + 1 : nextLook
          await tx.query('update channels_telegram_bots set look_at = $2 where account_id = $1', [accountId, new Date(afterClaim)])
        }
        return row?.hook_id
      })
      let pointed: string | null = null
      let previous: BotRow | undefined
      let saved: BotRow
      try {
        const hookId = randomSecret(24)
        const secret = hookSecret(k, hookId)
        await asking(() => bot.setWebhook(hookUrl(hookId), secret, 'drop').catch((error: unknown) => {
          if (!(error instanceof TelegramError) || !error.definite) pointed = hookId
          throw error
        }))
        pointed = hookId
        saved = await locked(accountId, me.id, async tx => {
          previous = await available(tx)
          if (previous?.hook_id !== mark) throw notConnected()
          const same = previous !== undefined && Number(previous.bot_id) === me.id
          const { rows } = await tx.query<BotRow>(
            `insert into channels_telegram_bots (account_id, bot_id, username, hook_id, secret_hash, token_sealed, token_key_version, chat_id, telegram_user_id, chat_username, linked_at, connected_at, updates, look_at)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
             on conflict (account_id) do update set
               bot_id = excluded.bot_id, username = excluded.username, hook_id = excluded.hook_id, secret_hash = excluded.secret_hash,
               token_sealed = excluded.token_sealed, token_key_version = excluded.token_key_version, chat_id = excluded.chat_id,
               telegram_user_id = excluded.telegram_user_id, chat_username = excluded.chat_username, linked_at = excluded.linked_at,
               connected_at = excluded.connected_at, updates = excluded.updates, old_secret_hash = null, look_at = excluded.look_at
             returning *`,
            [
              accountId, me.id, me.username, hookId, sha256(secret), seal(k, token, context(accountId)), TOKEN_KEY_VERSION,
              same ? previous?.chat_id : null,
              same ? previous?.telegram_user_id : null,
              same ? previous?.chat_username : null,
              same ? previous?.linked_at : null,
              clock.now(),
              HEARS_EDITS,
              new Date(clock.now().getTime() + LOOK_AFTER_MS),
            ],
          )
          const row = rows[0]
          if (!row) throw new Error('The bot row was not written.')
          return row
        })
      } catch (error) {
        if (!pointed) throw error
        log.error('channels.telegram_connect_unanswered', { accountId, botId: me.id, error })
        const stored = await followRecord(k, bot, accountId, me.id, pointed).catch((unread: unknown) => {
          log.error('channels.telegram_record_unread', { accountId, botId: me.id, error: unread })
          return null
        })
        if (!stored) throw error instanceof HttpError ? error : notConnected()
        saved = stored
      }
      if (previous && Number(previous.bot_id) !== me.id) {
        const old = tokenOf(k, previous)
        if (old) await followRecord(k, api(old, CONNECT_TIMEOUT_MS), accountId, Number(previous.bot_id), previous.hook_id)
      }
      if (account && !await account(accountId)) {
        await disconnect(accountId, saved.hook_id)
        throw notConnected()
      }
      await showCommands(bot, me.id)
      log.info('channels.telegram_connected', { accountId, botId: me.id, replaced: previous ? Number(previous.bot_id) !== me.id : false })
      return view(k, saved, clock.now())
    },

    disconnect,
    silence,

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
        userId: row.telegram_user_id === null ? null : Number(row.telegram_user_id),
        hookId: row.hook_id,
        links: code => isStartCode(k, row.hook_id, code, clock.now()),
        secretHashes: [row.secret_hash, sha256(hookSecret(k, row.hook_id)), ...(row.old_secret_hash ? [row.old_secret_hash] : [])],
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
      const isAsked = row.updates >= TAKES_PRESSES && row.secret_hash === sha256(hookSecret(k, row.hook_id))
      if (row.updates >= TAKES_PRESSES && !isAsked) await db.query('update channels_telegram_bots set updates = 1, look_at = null where account_id = $1 and secret_hash = $2', [accountId, row.secret_hash])
      return { api: api(token), botId: Number(row.bot_id), chatId: row.chat_id === null ? null : Number(row.chat_id), takesPresses: c.telegramButtons && isAsked }
    },

    async renewNext() {
      const k = key()
      if (!k) return false
      const next = (await db.query<{ account_id: AccountId }>(`select account_id from channels_telegram_bots where ${DUE} order by look_at nulls first, account_id limit 1`, [clock.now(), c.telegramButtons])).rows[0]
      if (!next) return false
      const row = await locked(next.account_id, null, async tx => (await tx.query<BotRow>(
        `update channels_telegram_bots set look_at = $4 where ${DUE} and account_id = $3 returning *`,
        [clock.now(), c.telegramButtons, next.account_id, new Date(clock.now().getTime() + LOOK_AFTER_MS)],
      )).rows[0])
      if (!row) return true
      const renewed = await renew(k, row)
      if (renewed) await showCommands(renewed, Number(row.bot_id))
      return true
    },
  }
}
