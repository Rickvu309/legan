import type { AccountId, Db } from '../../../platform/index.ts'
import type { Bots, Closing } from './bots.ts'

const ID = '(select id from erasing)'
const BOT = "split_part(source_id, ':', 1)"
const HELD_FOR = `account_id is null and channel = 'telegram' and ${BOT}`

const NOT_TOLD = "Telegram was not told to forget the person's bot. Legan no longer answers it, but Telegram still sends its messages here. Tell the person to open BotFather, send /revoke and choose the bot."

export const HELD_TELEGRAM = `${HELD_FOR} in (
  select bot_id::text from channels_telegram_bots where account_id = ${ID}
  union select bot_id::text from channels_outbound where account_id = ${ID} and bot_id is not null
  union select ${BOT} from channels_inbound where account_id = ${ID} and channel = 'telegram'
  except select bot_id::text from channels_telegram_bots where account_id <> ${ID}
)`

export async function closeTelegram(db: Db, bots: Pick<Bots, 'disconnect' | 'silence'>, accountId: AccountId, tell: (note: string) => void, closing?: Closing): Promise<void> {
  const { rows } = await db.query<{ bot_id: string }>('select bot_id from channels_telegram_bots where account_id = $1', [accountId])
  if (closing?.again) {
    for (const { bot_id: botId } of rows) {
      if (closing.untold.has(botId) || (await bots.silence(accountId, closing).catch(() => false))) continue
      closing.untold.add(botId)
      tell(NOT_TOLD)
    }
    return
  }
  const dropHeld = async () => {
    for (const row of rows) await db.query(`delete from channels_inbound where ${HELD_FOR} = $1`, [row.bot_id])
  }
  await dropHeld()
  if ((await bots.disconnect(accountId, undefined, closing)) === 'not_told') tell(NOT_TOLD)
  await dropHeld()
}
