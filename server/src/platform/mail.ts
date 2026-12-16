import type { Secret } from './config.ts'

export type MailMessage = { to: string; subject: string; text: string; html?: string; replyTo?: string; idempotencyKey?: string }
export type Mail = { send(message: MailMessage): Promise<void> }

export type MemoryMail = Mail & { sent: MailMessage[] }

export function memoryMail(): MemoryMail {
  const sent: MailMessage[] = []
  return {
    sent,
    send: async message => {
      sent.push(message)
    },
  }
}

export const unconfiguredMail: Mail = {
  send: async () => {
    throw new Error('Mail is not configured.')
  },
}

export type ResendMailOptions = { apiKey: Secret<string>; from: string; url?: string; timeoutMs?: number }

export class MailError extends Error {
  readonly status: number | null
  readonly reason: string
  constructor(status: number | null, reason: string) {
    super(status === null ? `Resend did not answer: ${reason}.` : `Resend refused the email with ${status} ${reason}.`)
    this.name = 'MailError'
    this.status = status
    this.reason = reason
  }
}

export function resendMail({ apiKey, from, url = 'https://api.resend.com/emails', timeoutMs = 10_000 }: ResendMailOptions): Mail {
  return {
    async send(message) {
      const headers: Record<string, string> = { authorization: `Bearer ${apiKey.reveal()}`, 'content-type': 'application/json' }
      if (message.idempotencyKey) headers['idempotency-key'] = message.idempotencyKey
      const payload = {
        from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        ...(message.html === undefined ? {} : { html: message.html }),
        ...(message.replyTo === undefined ? {} : { reply_to: message.replyTo }),
      }
      let response: Response
      try {
        response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(timeoutMs) })
      } catch (error) {
        throw new MailError(null, error instanceof Error && error.name === 'TimeoutError' ? `no answer in ${timeoutMs} ms` : 'the connection failed')
      }
      if (response.ok) {
        await response.body?.cancel()
        return
      }
      const answer = (await response.json().catch(() => null)) as { name?: unknown } | null
      throw new MailError(response.status, typeof answer?.name === 'string' ? answer.name : 'unknown_error')
    },
  }
}
