import type { ModuleHandle, Platform } from '../../platform/index.ts'
import { ERASED_ADDRESSES, HELD_EMAIL } from './email/erase.ts'
import { removeWaitingFiles } from './forget.ts'
import { lockRawFile } from './store.ts'
import type { Bots } from './telegram/bots.ts'
import { closeTelegram, HELD_TELEGRAM } from './telegram/erase.ts'

export const eraseRules = (platform: Platform, bots: Pick<Bots, 'disconnect' | 'silence'>): NonNullable<ModuleHandle['erase']> => ({
  close: (accountId, tell, closing) => closeTelegram(platform.db, bots, accountId, tell, closing),
  stop: accountId => removeWaitingFiles(platform, accountId),
  addresses: 'select account_id, address from channels_email_senders where verified_at is not null',
  files: { table: 'channels_inbound', column: 'raw_file_key', lock: lockRawFile },
  rows: {
    channels_inbound: `(${HELD_TELEGRAM}) or (${HELD_EMAIL})`,
    channels_stranger_replies: `address in ${ERASED_ADDRESSES}`,
  },
})
