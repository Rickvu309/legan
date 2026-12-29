import type { RichBlock } from './drawing.ts'

export const TELEGRAM_DOWNLOAD_LIMIT = 20 * 1024 * 1024
export const TELEGRAM_UPLOAD_LIMIT = 50 * 1024 * 1024

export class TelegramError extends Error {
  readonly definite: boolean
  readonly status: number | null
  readonly retryAfterMs: number | null
  readonly why: string | null
  constructor(message: string, definite: boolean, status: number | null, retryAfterMs: number | null = null, why: string | null = null) {
    super(message)
    this.name = 'TelegramError'
    this.definite = definite
    this.status = status
    this.retryAfterMs = retryAfterMs
    this.why = why
  }
}

export type MessageButton = { label: string } & ({ data: string } | { url: string })

export type TelegramApi = {
  sendMessage(chatId: number, text: string, replyTo: number | null, buttons?: readonly MessageButton[]): Promise<number>
  sendBlocks(chatId: number, blocks: readonly RichBlock[], replyTo: number | null, buttons?: readonly MessageButton[]): Promise<number>
  editMessage(chatId: number, messageId: number, text: string | null, buttons?: readonly MessageButton[]): Promise<void>
  answerPress(pressId: string, text: string): Promise<void>
  sendTyping(chatId: number): Promise<void>
  sendDocument(chatId: number, file: { name: string; bytes: Uint8Array }, caption: string, replyTo: number | null): Promise<number>
  getFile(fileId: string): Promise<{ path: string; size: number | null }>
  download(path: string): Promise<Uint8Array>
  getMe(): Promise<{ id: number; username: string }>
  setWebhook(url: string, secret: string, waiting: 'drop' | 'keep'): Promise<void>
  webhookUrl(): Promise<string>
  deleteWebhook(): Promise<void>
  setMyCommands(commands: ReadonlyArray<{ command: string; description: string }>): Promise<void>
}

export const ALLOWED_UPDATES: readonly string[] = ['message', 'edited_message', 'callback_query']

type Answer = { ok: boolean; result?: unknown; description?: string; error_code?: number; parameters?: { retry_after?: unknown } }

const retryAfterMs = (answer: Answer | null): number | null => {
  const seconds = answer?.parameters?.retry_after
  return typeof seconds === 'number' && seconds > 0 ? seconds * 1000 : null
}

const whyOf = (answer: Answer | null): string | null => answer?.description?.replace(/["“][^]*["”]/, '“…”').slice(0, 200) ?? null

const reply = (replyTo: number | null) => (replyTo === null ? {} : { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } })

const keyboard = (buttons: readonly MessageButton[]) => (buttons.length ? { reply_markup: { inline_keyboard: [buttons.map(one => ({ text: one.label, ...('url' in one ? { url: one.url } : { callback_data: one.data }) }))] } } : {})

const messageId = (result: unknown) => {
  const id = (result as { message_id?: unknown } | null)?.message_id
  if (typeof id !== 'number') throw new TelegramError('Telegram answered without a message id', false, 200)
  return id
}

export function telegramApi(base: string, token: string, timeoutMs = 20_000): TelegramApi {
  const call = async (method: string, body: string | FormData, headers: Record<string, string> = {}): Promise<unknown> => {
    let response: Response
    try {
      response = await fetch(`${base}/bot${token}/${method}`, { method: 'POST', body, headers, signal: AbortSignal.timeout(timeoutMs) })
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError'
      throw new TelegramError(`Telegram ${method} ${timedOut ? 'did not answer' : 'could not be reached'}`, !timedOut && isRefused(error), null)
    }
    const answer = (await response.json().catch(() => null)) as Answer | null
    if (!answer?.ok) throw new TelegramError(`Telegram ${method} refused with ${response.status}`, response.status < 500 && !(response.ok && answer === null), response.status, retryAfterMs(answer), whyOf(answer))
    return answer.result
  }
  return {
    async sendMessage(chatId, text, replyTo, buttons = []) {
      return messageId(await call('sendMessage', JSON.stringify({ chat_id: chatId, text, link_preview_options: { is_disabled: true }, ...reply(replyTo), ...keyboard(buttons) }), { 'content-type': 'application/json' }))
    },
    async sendBlocks(chatId, blocks, replyTo, buttons = []) {
      return messageId(await call('sendRichMessage', JSON.stringify({ chat_id: chatId, rich_message: { blocks, skip_entity_detection: true }, ...reply(replyTo), ...keyboard(buttons) }), { 'content-type': 'application/json' }))
    },
    async editMessage(chatId, sentId, text, buttons = []) {
      const where = { chat_id: chatId, message_id: sentId, ...keyboard(buttons) }
      if (text === null) await call('editMessageReplyMarkup', JSON.stringify(where), { 'content-type': 'application/json' })
      else await call('editMessageText', JSON.stringify({ ...where, text, link_preview_options: { is_disabled: true } }), { 'content-type': 'application/json' })
    },
    async answerPress(pressId, text) {
      await call('answerCallbackQuery', JSON.stringify({ callback_query_id: pressId, text }), { 'content-type': 'application/json' })
    },
    async sendTyping(chatId) {
      await call('sendChatAction', JSON.stringify({ chat_id: chatId, action: 'typing' }), { 'content-type': 'application/json' })
    },
    async sendDocument(chatId, file, caption, replyTo) {
      const form = new FormData()
      form.set('chat_id', String(chatId))
      form.set('document', new Blob([file.bytes]), file.name)
      if (caption) form.set('caption', caption)
      if (replyTo !== null) form.set('reply_parameters', JSON.stringify(reply(replyTo).reply_parameters))
      return messageId(await call('sendDocument', form))
    },
    async getFile(fileId) {
      const result = (await call('getFile', JSON.stringify({ file_id: fileId }), { 'content-type': 'application/json' })) as { file_path?: unknown; file_size?: unknown } | null
      if (typeof result?.file_path !== 'string') throw new TelegramError('Telegram gave no file path', true, 200)
      return { path: result.file_path, size: typeof result.file_size === 'number' ? result.file_size : null }
    },
    async getMe() {
      const result = (await call('getMe', '{}', { 'content-type': 'application/json' })) as { id?: unknown; username?: unknown; is_bot?: unknown } | null
      if (typeof result?.id !== 'number' || typeof result.username !== 'string' || result.is_bot !== true) throw new TelegramError('Telegram getMe answered without a bot', true, 200)
      return { id: result.id, username: result.username }
    },
    async setWebhook(url, secret, waiting) {
      await call('setWebhook', JSON.stringify({ url, secret_token: secret, allowed_updates: ALLOWED_UPDATES, drop_pending_updates: waiting === 'drop' }), { 'content-type': 'application/json' })
    },
    async webhookUrl() {
      const result = (await call('getWebhookInfo', '{}', { 'content-type': 'application/json' })) as { url?: unknown } | null
      if (typeof result?.url !== 'string') throw new TelegramError('Telegram getWebhookInfo answered without an address', true, 200)
      return result.url
    },
    async deleteWebhook() {
      await call('deleteWebhook', JSON.stringify({ drop_pending_updates: true }), { 'content-type': 'application/json' })
    },
    async setMyCommands(commands) {
      await call('setMyCommands', JSON.stringify({ commands }), { 'content-type': 'application/json' })
    },
    async download(path) {
      let response: Response
      try {
        response = await fetch(`${base}/file/bot${token}/${path}`, { signal: AbortSignal.timeout(timeoutMs * 3) })
      } catch {
        throw new TelegramError('Telegram file download failed', true, null)
      }
      if (!response.ok) throw new TelegramError(`Telegram file download refused with ${response.status}`, true, response.status)
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (bytes.byteLength > TELEGRAM_DOWNLOAD_LIMIT) throw new TelegramError('Telegram file is over 20 MB', true, 200)
      return bytes
    },
  }
}

function isRefused(error: unknown): boolean {
  const code = (error as { cause?: { code?: unknown } } | null)?.cause?.code
  return code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'EAI_AGAIN'
}
