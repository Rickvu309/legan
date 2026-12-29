import type { Platform } from '../../../platform/index.ts'
import { sha256 } from '../crypto.ts'
import { deliverMail } from './deliver.ts'

export const STRANGER_TOPIC = 'channels.email.stranger'

export type Stranger = { address: string }

export const EMAIL_SETTINGS_PAGE = '/app/bot/email'

export function answerStrangers(platform: Platform): void {
  const from = platform.config.channels.taskEmailFrom
  platform.outbox.on<Stranger>(STRANGER_TOPIC, async message => {
    if (!from) {
      platform.log.warn('channels.stranger_reply_unconfigured', {})
      return
    }
    const refused = await deliverMail(platform, {
      to: message.payload.address,
      from,
      subject: 'Legan did not take your request',
      text: `Legan takes requests by mail only from addresses that a Legan account allows. If you have an account, add this address in Legan under Bot settings, Email, then send your request again.\n\nOpen Email: ${platform.config.taskOrigin}${EMAIL_SETTINGS_PAGE}`,
      idempotencyKey: `channels:stranger:${sha256(message.key)}`,
    }, { topic: STRANGER_TOPIC })
    if (!refused) platform.log.info('channels.stranger_replied', {})
  })
}
