import { createHash, createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { TestContext } from 'node:test'
import { newId, Secret, type AccountId } from '../../../platform/index.ts'
import { testApp, type TestPlatform } from '../../../platform/testing/index.ts'
import { identity, testSignIn } from '../../identity/index.ts'
import { channels, type ChannelsHandle } from '../index.ts'

export const EMAIL_SECRET = 'email-secret-0123456789-abcdefghijklmnop'
export const BOT_TOKEN = '7000123456:AAH-test_token-abcdefghijklmnopqrstuv'
export const WEBHOOK_SECRET = 'tg-webhook-secret-0123456789-abcdefghij'
export const BOT_NAME = 'LeganTestBot'

export const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'latin1')

export type Setup = { app: Awaited<ReturnType<typeof testApp>>['app']; platform: TestPlatform; handle: ChannelsHandle }

export async function setup(t: TestContext, options: { email?: boolean; telegram?: boolean } = {}): Promise<Setup> {
  const { email = true, telegram = true } = options
  const { app, platform } = await testApp([identity, channels], {
    start: new Date('2026-12-16T10:00:00.000Z'),
    channels: {
      emailSecret: email ? new Secret(EMAIL_SECRET) : null,
      telegramBotToken: telegram ? new Secret(BOT_TOKEN) : null,
      telegramWebhookSecret: telegram ? new Secret(WEBHOOK_SECRET) : null,
      telegramBotName: telegram ? BOT_NAME : null,
    },
  })
  t.after(() => platform.close())
  const signedIn = identity.start(platform, () => {
    throw new Error('identity uses no module')
  })
  const handle = channels.start(platform, <H extends object>() => signedIn as unknown as H)
  return { app, platform, handle }
}

export const account = (): AccountId => newId('acct')

export function signIn(s: Setup, address: string): Promise<{ accountId: AccountId; headers: Record<string, string> }> {
  return testSignIn(s.app, s.platform, address)
}

export type SendOptions = { to?: string; from?: string; secret?: string; timestamp?: number; rawSize?: number; tamper?: boolean }

export function sendEmail(s: Setup, raw: string | Uint8Array, options: SendOptions = {}) {
  const body = typeof raw === 'string' ? Buffer.from(raw, 'latin1') : Buffer.from(raw)
  const to = options.to ?? 'task@in.legan.app'
  const from = options.from ?? 'an@khachhang.vn'
  const rawSize = options.rawSize ?? body.byteLength
  const timestamp = String(options.timestamp ?? Math.floor(s.platform.clock.now().getTime() / 1000))
  const bodyHash = createHash('sha256').update(body).digest('hex')
  const signature = createHmac('sha256', options.secret ?? EMAIL_SECRET).update(`v1\n${timestamp}\n${from}\n${to}\n${rawSize}\n${bodyHash}`).digest('hex')
  const sent = options.tamper ? Buffer.concat([body, Buffer.from(' ')]) : body
  return s.app.request('/api/channels/email/inbound', {
    method: 'POST',
    headers: {
      'content-type': 'message/rfc822',
      'x-legan-envelope-from': from,
      'x-legan-envelope-to': to,
      'x-legan-raw-size': String(rawSize),
      'x-legan-timestamp': timestamp,
      'x-legan-signature': `v1=${signature}`,
    },
    body: sent,
  })
}

export type TelegramUser = { id: number; username?: string }

let nextUpdate = 1000

export function update(message: Record<string, unknown>, updateId: number = nextUpdate++) {
  return { update_id: updateId, message: { message_id: updateId, date: 1797400000, ...message } }
}

export function privateMessage(user: TelegramUser, fields: Record<string, unknown>, updateId?: number) {
  return update({ from: { is_bot: false, first_name: 'An', ...user }, chat: { id: user.id, type: 'private' }, ...fields }, updateId)
}

export function postUpdate(s: Setup, body: unknown, secret: string = WEBHOOK_SECRET) {
  return s.app.request('/api/channels/telegram/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
    body: JSON.stringify(body),
  })
}
