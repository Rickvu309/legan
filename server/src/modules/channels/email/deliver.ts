import { MailError, type MailMessage, type Platform } from '../../../platform/index.ts'

export async function deliverMail({ mail, log }: Pick<Platform, 'mail' | 'log'>, message: MailMessage, about: Record<string, unknown>): Promise<MailError | null> {
  try {
    await mail.send(message)
    return null
  } catch (error) {
    if (!(error instanceof MailError) || !error.lasting) throw error
    log.warn('channels.email_send_refused', { ...about, status: error.status, reason: error.reason })
    return error
  }
}
