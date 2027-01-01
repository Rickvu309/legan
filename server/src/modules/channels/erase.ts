import type { ModuleHandle, Platform } from '../../platform/index.ts'
import { ERASED_ADDRESSES, HELD_EMAIL } from './email/erase.ts'
import { rememberRawFiles, removeRawFile, removeWaitingFiles } from './forget.ts'
import type { Bots } from './telegram/bots.ts'
import { closeTelegram, HELD_TELEGRAM } from './telegram/erase.ts'

export const eraseRules = (platform: Platform, bots: Pick<Bots, 'disconnect' | 'silence'>): NonNullable<ModuleHandle['erase']> => ({
  close: (accountId, tell, closing) => closeTelegram(platform.db, bots, accountId, tell, closing),
  stop: accountId => removeWaitingFiles(platform, accountId),
  addresses: 'select account_id, address from channels_email_senders where verified_at is not null',
  files: {
    table: 'channels_inbound',
    column: 'raw_file_key',
    remember: (tx, rows) => rememberRawFiles(tx, platform.outbox, rows),
    remove: key => removeRawFile(platform, { key }),
  },
  rows: {
    channels_inbound: `(${HELD_TELEGRAM}) or (${HELD_EMAIL})`,
    channels_stranger_replies: `address in ${ERASED_ADDRESSES}`,
  },
})
