import { senderDomain, type Config, type Secret } from './config.ts'

export type MailAttachment = { filename: string; content: Uint8Array; contentType?: string; contentId?: string }

export type MailMessage = {
  to: string
  subject: string
  text: string
  html?: string
  from?: string
  replyTo?: string
  headers?: Record<string, string>
  attachments?: MailAttachment[]
  idempotencyKey?: string
}

export const MAX_MAIL_ATTACHMENT_BYTES: number = 40 * 1024 * 1024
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

export type ResendMailOptions = { apiKey: Secret<string>; from: string; domainKeys?: Record<string, Secret<string>>; url?: string; timeoutMs?: number }

const NEVER_TAKEN: Readonly<Record<string, readonly number[]>> = {
  validation_error: [400, 422],
  missing_required_field: [422],
  invalid_attachment: [422],
  invalid_idempotent_request: [409],
}
const FIELD_OF_ONE_MAIL = /([`'"])(?:to|cc|bcc|subject|html|text|attachments)\1/
const NAMES_ITS_FIELD: ReadonlySet<string> = new Set(['validation_error', 'missing_required_field'])

export class MailError extends Error {
  readonly status: number | null
  readonly reason: string
  readonly definite: boolean
  readonly lasting: boolean
  constructor(status: number | null, reason: string, definite: boolean = status !== null && status >= 400 && status < 500 && status !== 408 && status !== 409, lasting: boolean = false) {
    super(status === null ? `Resend did not answer: ${reason}.` : `Resend refused the email with ${status} ${reason}.`)
    this.name = 'MailError'
    this.status = status
    this.reason = reason
    this.definite = definite
    this.lasting = lasting
  }
}

export function configuredMail(config: Config, url?: string): Mail {
  if (!config.resendApiKey || !config.mailFrom) return unconfiguredMail
  const domainKeys = config.taskResendApiKey ? { [config.channels.taskEmailDomain]: config.taskResendApiKey } : {}
  return resendMail({ apiKey: config.resendApiKey, from: config.mailFrom, domainKeys, ...(url === undefined ? {} : { url }) })
}

export function resendMail({ apiKey, from, domainKeys = {}, url = 'https://api.resend.com/emails', timeoutMs = 10_000 }: ResendMailOptions): Mail {
  return {
    async send(message) {
      const sender = message.from ?? from
      const key = Object.entries(domainKeys).find(([domain]) => domain === senderDomain(sender))?.[1] ?? apiKey
      const headers: Record<string, string> = { authorization: `Bearer ${key.reveal()}`, 'content-type': 'application/json' }
      if (message.idempotencyKey) headers['idempotency-key'] = message.idempotencyKey
      const attachmentBytes = (message.attachments ?? []).reduce((sum, a) => sum + Math.ceil(a.content.byteLength / 3) * 4, 0)
      if (attachmentBytes > MAX_MAIL_ATTACHMENT_BYTES) throw new MailError(null, 'the attachments are over 40 MB after encoding', true, true)
      const payload = {
        from: sender,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        ...(message.html === undefined ? {} : { html: message.html }),
        ...(message.replyTo === undefined ? {} : { reply_to: message.replyTo }),
        ...(message.headers === undefined ? {} : { headers: message.headers }),
        ...(message.attachments === undefined
          ? {}
          : {
              attachments: message.attachments.map(a => ({
                filename: a.filename,
                content: Buffer.from(a.content).toString('base64'),
                ...(a.contentType === undefined ? {} : { content_type: a.contentType }),
                ...(a.contentId === undefined ? {} : { content_id: a.contentId }),
              })),
            }),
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
      const answer = (await response.json().catch(() => null)) as { name?: unknown; message?: unknown } | null
      const reason = typeof answer?.name === 'string' ? answer.name : 'unknown_error'
      const isLasting = Object.hasOwn(NEVER_TAKEN, reason) && NEVER_TAKEN[reason]?.includes(response.status) === true && (!NAMES_ITS_FIELD.has(reason) || FIELD_OF_ONE_MAIL.test(String(answer?.message)))
      throw new MailError(response.status, reason, undefined, isLasting)
    },
  }
}
