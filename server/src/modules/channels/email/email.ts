import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import PostalMime, { addressParser } from 'postal-mime'
import { cut, whole } from '../../../platform/index.ts'
import { base32Token } from '../crypto.ts'
import { longHtmlToText } from './html.ts'

export const MAX_EMAIL_BYTES: number = 20 * 1024 * 1024
export const MAX_SIGNED_BYTES: number = MAX_EMAIL_BYTES + 1024
export const MAX_SKEW_SECONDS: number = 300
const MAX_HEADER_BYTES = 256 * 1024
const MAX_TEXT_CHARS = 200_000
const MAX_SUBJECT_CHARS = 1000
const MAX_ATTACHMENTS = 50
const MAX_IDS = 50
const HOW = { attachmentEncoding: 'arraybuffer', maxPartCount: 500, maxNestingDepth: 50 } as const

export type Envelope = { from: string; to: string; rawSize: number }

export type SignatureCheck = { ok: true; envelope: Envelope } | { ok: false; reason: 'missing' | 'stale' | 'bad_signature' }

export function signedString(timestamp: string, envelope: Envelope, bodySha256: string): string {
  return `v1\n${timestamp}\n${envelope.from}\n${envelope.to}\n${envelope.rawSize}\n${bodySha256}`
}

export function checkSignature(secret: string, headers: (name: string) => string | undefined, body: Uint8Array, nowMs: number): SignatureCheck {
  const timestamp = headers('x-legan-timestamp') ?? ''
  const signature = headers('x-legan-signature') ?? ''
  const from = headers('x-legan-envelope-from') ?? ''
  const to = headers('x-legan-envelope-to') ?? ''
  const sizeHeader = headers('x-legan-raw-size') ?? ''
  if (!/^\d{1,12}$/.test(timestamp) || !/^v1=[0-9a-f]{64}$/.test(signature) || !/^\d{1,12}$/.test(sizeHeader)) return { ok: false, reason: 'missing' }
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > MAX_SKEW_SECONDS) return { ok: false, reason: 'stale' }
  const envelope: Envelope = { from, to, rawSize: Number(sizeHeader) }
  const bodySha256 = createHash('sha256').update(body).digest('hex')
  const want = createHmac('sha256', secret).update(signedString(timestamp, envelope, bodySha256)).digest()
  const got = Buffer.from(signature.slice(3), 'hex')
  if (!timingSafeEqual(got, want)) return { ok: false, reason: 'bad_signature' }
  return { ok: true, envelope }
}

export type HeaderField = { name: string; value: string }

export function headerFields(raw: Uint8Array): HeaderField[] {
  const head = Buffer.from(raw.subarray(0, MAX_HEADER_BYTES)).toString('latin1')
  const end = head.search(/\r?\n\r?\n/)
  const block = end === -1 ? head : head.slice(0, end)
  const fields: HeaderField[] = []
  for (const line of block.split(/\r?\n/)) {
    const last = fields.at(-1)
    if (/^[ \t]/.test(line)) {
      if (last) last.value += ' ' + line.trim()
      continue
    }
    const colon = line.indexOf(':')
    if (colon > 0) fields.push({ name: line.slice(0, colon).trim().toLowerCase(), value: line.slice(colon + 1).trim() })
  }
  return fields
}

function stripComments(value: string): string {
  let out = ''
  let depth = 0
  let quoted = false
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch === '\\' && i + 1 < value.length) {
      if (depth === 0) out += ch + value[i + 1]
      i++
    } else if (quoted) {
      out += ch
      if (ch === '"') quoted = false
    } else if (ch === '(') {
      depth++
    } else if (ch === ')' && depth > 0) {
      depth--
      if (depth === 0) out += ' '
    } else if (depth === 0) {
      if (ch === '"') quoted = true
      out += ch
    }
  }
  return out
}

export type DmarcVerdict = { pass: true } | { pass: false; why: 'no_results' | 'not_cloudflare' | 'no_dmarc' | 'not_pass' | 'not_aligned' }

export const CLOUDFLARE_AUTHSERV_ID: string = 'mx.cloudflare.net'

export function cloudflareDmarc(fields: readonly HeaderField[], fromDomain: string): DmarcVerdict {
  const first = fields.find(field => field.name === 'authentication-results')
  if (!first) return { pass: false, why: 'no_results' }
  const parts = stripComments(first.value).split('=').map(side => side.trim()).join('=').split(';').map(part => part.trim()).filter(Boolean)
  const [authserv, ...results] = parts
  if ((authserv ?? '').split(/\s+/)[0]?.toLowerCase() !== CLOUDFLARE_AUTHSERV_ID) return { pass: false, why: 'not_cloudflare' }
  const dmarc = results
    .map(result => result.split(/\s+/))
    .filter(tokens => (tokens[0] ?? '').toLowerCase().startsWith('dmarc='))
  if (!dmarc.length) return { pass: false, why: 'no_dmarc' }
  for (const [method = '', ...props] of dmarc) {
    if (method.toLowerCase() !== 'dmarc=pass') return { pass: false, why: 'not_pass' }
    const headerFrom = props.find(prop => prop.toLowerCase().startsWith('header.from='))?.slice('header.from='.length).replace(/^"|"$/g, '').toLowerCase()
    if (headerFrom !== fromDomain) return { pass: false, why: 'not_aligned' }
  }
  return { pass: true }
}

const AUTO_PRECEDENCE = new Set(['bulk', 'junk', 'list', 'auto_reply'])

export function automaticReasons(fields: readonly HeaderField[]): string[] {
  const get = (name: string) => (fields.find(field => field.name === name)?.value ?? '').toLowerCase().trim()
  const reasons: string[] = []
  const submitted = get('auto-submitted')
  if (submitted && submitted !== 'no') reasons.push('auto-submitted')
  if (AUTO_PRECEDENCE.has(get('precedence'))) reasons.push('precedence')
  if (get('x-autoreply') || get('x-autorespond')) reasons.push('x-autoreply')
  if (get('list-id')) reasons.push('list-id')
  if (get('content-type').split(';')[0]?.trim() === 'multipart/report') reasons.push('report')
  if (get('return-path') === '<>') reasons.push('return-path')
  return reasons
}

const messageIds = (value: string | undefined) => (value ?? '').match(/<[^<>\s]{1,500}>/g)?.slice(0, MAX_IDS) ?? []

export type Recipient = { kind: 'task' } | { kind: 'notice' } | { kind: 'reply'; token: string } | { kind: 'verify'; code: string } | { kind: 'other' }

export const NOTICE_MAILBOX = 'task+n'

const QUESTION_BYTES = 20

export const TOKEN_PATTERN: RegExp = /^[a-z2-7]{16}$/

export function recipient(address: string, domain: string): Recipient {
  const lower = address.trim().toLowerCase()
  const at = lower.lastIndexOf('@')
  if (at < 0 || lower.slice(at + 1) !== domain) return { kind: 'other' }
  const local = lower.slice(0, at)
  if (local === 'task') return { kind: 'task' }
  if (local === NOTICE_MAILBOX) return { kind: 'notice' }
  const sub = /^task\+(?:(w)-([a-z2-7]+)(?:-.*)?|(v)-([a-z2-7]+))$/.exec(local)
  const token = sub?.[2] ?? sub?.[4]
  if (!token || !TOKEN_PATTERN.test(token)) return { kind: 'other' }
  return sub?.[1] ? { kind: 'reply', token } : { kind: 'verify', code: token }
}

export type ParsedAttachment = { index: number; filename: string | null; mimeType: string; size: number; sha256: string }

export type ParsedEmail = {
  messageId: string | null
  from: { address: string; name: string } | null
  fromCount: number
  subject: string
  date: string | null
  inReplyTo: string[]
  references: string[]
  text: string
  textTruncated: boolean
  attachments: ParsedAttachment[]
  attachmentCount: number
  automatic: string[]
}

export const questionAddress = (address: string): string => address.replace(/^(task\+w-[a-z2-7]{16})@/, (_, work: string) => `${work}-${base32Token(QUESTION_BYTES)}@`)

export const withoutQuestionPart = (text: string, domain: string): string =>
  text.replace(/(task\+w-[a-z2-7]{16})-[a-z2-7]+@([a-z0-9.-]+)/gi, (found, address: string, at: string) => (at.toLowerCase().startsWith(domain) ? `${address}@${at}` : found))

export function namesRecipient(fields: readonly HeaderField[], address: string): boolean {
  return fields
    .filter(field => field.name === 'to' || field.name === 'cc')
    .flatMap(field => addressParser(field.value))
    .flatMap(entry => entry.group ?? [entry])
    .some(mailbox => normalizeAddress(mailbox.address ?? '') === address)
}

const ADDRESS = /^[^\s\0@<>()",;:]+@[a-z0-9.-]+\.[a-z0-9-]+$/

export function normalizeAddress(value: string): string | null {
  const address = value.trim().toLowerCase()
  return address.length <= 254 && ADDRESS.test(address) ? address : null
}

export async function parseEmail(raw: Uint8Array, fields: readonly HeaderField[]): Promise<ParsedEmail> {
  const email = await PostalMime.parse(raw, HOW)
  const mailbox = email.from && !email.from.group ? email.from : null
  const address = mailbox ? normalizeAddress(mailbox.address) : null
  const text = email.text?.trim() ? email.text : await longHtmlToText(email.html ?? '', MAX_TEXT_CHARS)
  const messageId = messageIds(email.messageId)[0] ?? null
  return whole({
    messageId,
    from: address ? { address, name: cut(mailbox?.name ?? '', 200) } : null,
    fromCount: fields.filter(field => field.name === 'from').length,
    subject: cut(email.subject ?? '', MAX_SUBJECT_CHARS),
    date: email.date ?? null,
    inReplyTo: messageIds(email.inReplyTo),
    references: messageIds(email.references),
    text: cut(text, MAX_TEXT_CHARS),
    textTruncated: text.length > MAX_TEXT_CHARS,
    attachments: email.attachments.slice(0, MAX_ATTACHMENTS).map((attachment, index) => {
      const bytes = typeof attachment.content === 'string' ? Buffer.from(attachment.content) : new Uint8Array(attachment.content)
      return {
        index,
        filename: attachment.filename ? cut(attachment.filename, 255) : null,
        mimeType: attachment.mimeType.slice(0, 255),
        size: bytes.byteLength,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      }
    }),
    attachmentCount: email.attachments.length,
    automatic: automaticReasons(fields),
  })
}

export type MailFiles = { files: { filename: string | null; body: Uint8Array; isShown?: true }[]; total: number }

const MAX_FILES = 20

export async function mailFiles(raw: Uint8Array): Promise<MailFiles> {
  const mail = await PostalMime.parse(raw, HOW)
  const kept = mail.attachments.filter(a => !(a.disposition === 'inline' && a.contentId && !a.filename))
  return {
    files: kept.slice(0, MAX_FILES).map(({ filename, content, contentId, disposition, mimeType }) => ({ filename, body: typeof content === 'string' ? Buffer.from(content) : new Uint8Array(content), ...(disposition === 'inline' && contentId && mimeType.startsWith('image/') && { isShown: true as const }) })),
    total: kept.length,
  }
}
