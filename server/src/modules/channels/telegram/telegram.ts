import { z } from 'zod'
import { whole } from '../../../platform/index.ts'
import { newIn } from '../new.ts'

export const MAX_UPDATE_BYTES: number = 256 * 1024
export const LINK_CODE_PATTERN: RegExp = /^[A-Za-z0-9_-]{22}$/

const user = z.object({ id: z.number().int().positive(), is_bot: z.boolean().optional(), username: z.string().max(64).optional() })
const chat = z.object({ id: z.number().int(), type: z.string().max(32) })
const document = z.object({
  file_id: z.string().max(512),
  file_unique_id: z.string().max(128),
  file_name: z.string().max(512).optional(),
  mime_type: z.string().max(255).optional(),
  file_size: z.number().int().nonnegative().optional(),
})
const photo = z.object({ file_id: z.string().max(512), file_unique_id: z.string().max(128), file_size: z.number().int().nonnegative().optional() })

const message = z.object({
  message_id: z.number().int(),
  media_group_id: z.string().max(128).optional(),
  from: user.optional(),
  chat,
  date: z.number().int().optional(),
  text: z.string().max(20_000).optional(),
  caption: z.string().max(4096).optional(),
  document: document.optional(),
  photo: z.array(photo).max(20).optional(),
  reply_to_message: z.object({ message_id: z.number().int(), from: user.optional() }).optional(),
})

const press = z.object({
  id: z.string().max(128),
  from: user,
  message: z.object({ message_id: z.number().int(), chat }).optional(),
  data: z.string().max(64).optional(),
})

const update = z.object({ update_id: z.number().int().nonnegative(), message: message.optional(), edited_message: message.optional().catch(undefined), callback_query: press.optional() })

type Raw = Readonly<Record<string, unknown>>

export type TelegramMessage = z.infer<typeof message> & { raw: Raw }
export type TelegramPress = z.infer<typeof press>
export type TelegramUpdate = { update_id: number; message?: TelegramMessage; edited?: TelegramMessage; press?: TelegramPress }

export function parseUpdate(value: unknown): TelegramUpdate | null {
  const parsed = update.safeParse(whole(value))
  if (!parsed.success) return null
  const { update_id, message: read, edited_message: edited, callback_query: pressed } = parsed.data
  if (pressed) return { update_id, press: pressed }
  if (edited) return { update_id, edited: { ...edited, raw: (value as { edited_message: Raw }).edited_message } }
  return read ? { update_id, message: { ...read, raw: (value as { message: Raw }).message } } : { update_id }
}

export type TelegramFile = { fileId: string; fileUniqueId: string; name: string | null; mimeType: string | null; size: number | null }

const CANNOT_USE = {
  voice: 'voice messages',
  audio: 'audio files',
  video: 'videos',
  video_note: 'video messages',
  sticker: 'stickers',
  location: 'locations',
  venue: 'locations',
  contact: 'contacts',
  poll: 'polls',
  dice: 'animated emoji',
  story: 'stories',
  checklist: 'checklists',
} as const

export type Unsupported = keyof typeof CANNOT_USE

const UNSUPPORTED = Object.keys(CANNOT_USE) as Unsupported[]

export const cannotUse = (what: Unsupported): string => `I can’t use ${CANNOT_USE[what]} yet. Please write it as text.`

export type Classified =
  | { kind: 'start'; code: string | null }
  | { kind: 'new'; text: string }
  | { kind: 'reply'; text: string; repliedMessageId: number }
  | { kind: 'text'; text: string }
  | { kind: 'document'; text: string; file: TelegramFile; repliedMessageId: number | null; isNew?: true }
  | { kind: 'unsupported'; what: Unsupported; text: string }
  | { kind: 'other' }

export function classify(m: TelegramMessage, botName: string | null): Classified {
  const command = /^\/([a-z]+)(?:@([A-Za-z0-9_]+))?(?:\s+([\s\S]*))?$/i.exec((m.text ?? '').trim())
  const forUs = !command?.[2] || !botName || command[2].toLowerCase() === botName.toLowerCase()
  if (command && forUs && command[1]?.toLowerCase() === 'start') {
    const payload = (command[3] ?? '').trim()
    return { kind: 'start', code: LINK_CODE_PATTERN.test(payload) ? payload : null }
  }
  const asked = newIn(m.text ?? m.caption ?? '', botName)
  const replied = asked === null ? m.reply_to_message?.message_id ?? null : null
  const largestPhoto = m.photo?.at(-1)
  const file: TelegramFile | null = m.document
    ? { fileId: m.document.file_id, fileUniqueId: m.document.file_unique_id, name: m.document.file_name ?? null, mimeType: m.document.mime_type ?? null, size: m.document.file_size ?? null }
    : largestPhoto
      ? { fileId: largestPhoto.file_id, fileUniqueId: largestPhoto.file_unique_id, name: null, mimeType: 'image/jpeg', size: largestPhoto.file_size ?? null }
      : null
  if (file) return { kind: 'document', text: asked ?? (m.caption ?? '').trim(), file, repliedMessageId: replied, ...(asked !== null && { isNew: true as const }) }
  if (asked !== null && m.text) return { kind: 'new', text: asked }
  const text = (m.text ?? '').trim()
  if (!text) {
    const what = UNSUPPORTED.find(field => m.raw[field] !== undefined)
    return what ? { kind: 'unsupported', what, text: (m.caption ?? '').trim() } : { kind: 'other' }
  }
  if (replied !== null) return { kind: 'reply', text, repliedMessageId: replied }
  return { kind: 'text', text }
}
