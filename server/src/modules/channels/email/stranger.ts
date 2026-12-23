import type { Platform } from '../../../platform/index.ts'
import { sha256 } from '../crypto.ts'

export const STRANGER_TOPIC = 'channels.email.stranger'

export type Stranger = { address: string }

export const EMAIL_SETTINGS_PAGE = '/app/settings/connections/email'

export function answerStrangers(platform: Platform): void {
  const from = platform.config.channels.taskEmailFrom
  platform.outbox.on<Stranger>(STRANGER_TOPIC, async message => {
    if (!from) {
      platform.log.warn('channels.stranger_reply_unconfigured', {})
      return
    }
    await platform.mail.send({
      to: message.payload.address,
      from,
      subject: 'Legan did not take your request',
      text: `Legan takes requests only from addresses you have added. Add this address in Legan under Settings, Email, then send your request again.\n\nOpen Settings, Email: ${platform.config.taskOrigin}${EMAIL_SETTINGS_PAGE}`,
      idempotencyKey: `channels:stranger:${sha256(message.key)}`,
    })
    platform.log.info('channels.stranger_replied', {})
  })
}
