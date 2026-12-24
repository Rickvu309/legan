import type { Heard } from '../channel.ts'
import { emailRef } from '../refs.ts'
import type { ParsedEmail } from './email.ts'

export function emailHeard(payload: { parsed?: Partial<ParsedEmail> | null }): Heard | null {
  const mail = payload.parsed
  if (!mail?.from) return null
  return {
    kind: 'card',
    subkind: 'mail',
    content: { subject: mail.subject || null, from: { address: mail.from.address, name: mail.from.name || null }, files: (mail.attachments ?? []).map((file, index) => file.filename ?? `attachment-${index + 1}`) },
    refs: mail.messageId ? [emailRef(mail.messageId)] : [],
    repliesTo: [...(mail.inReplyTo ?? []), ...(mail.references ?? [])].map(emailRef),
  }
}
