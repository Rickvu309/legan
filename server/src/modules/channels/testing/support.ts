import { createHash, createHmac } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { TestContext } from 'node:test'
import { newId, Secret, type AccountId, type FileId, type MachineId, type Module } from '../../../platform/index.ts'
import { NO_MIGRATIONS, testApp, type TestPlatform } from '../../../platform/testing/index.ts'
import { bot as conversation, type BotHandle } from '../../bot/index.ts'
import { needs } from '../../needs/index.ts'
import { decks } from '../../decks/index.ts'
import { documents } from '../../documents/index.ts'
import { factory } from '../../factory/index.ts'
import { files, type FilesHandle } from '../../files/index.ts'
import { identity, testSignIn } from '../../identity/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunSpec } from '../../machines/index.ts'
import { runs, type RunsHandle } from '../../runs/index.ts'
import { workspace, type WorkspaceHandle } from '../../workspace/index.ts'
import { startChannels } from '../channel.ts'
import { createCopy } from '../copy.ts'
import type { EmailPayload } from '../email/receive.ts'
import { channelsWith, type ChannelsHandle, type InboundClaim } from '../index.ts'
import { createQueue } from '../queue.ts'
import { CHANNELS } from '../registry.ts'
import { createSendKit, createSender, type Sender } from '../send.ts'
import { createBots } from '../telegram/bots.ts'
import type { TelegramPayload } from '../telegram/receive.ts'

export const EMAIL_SECRET = 'email-secret-0123456789-abcdefghijklmnop'
export const BOT_TOKEN = '7000123456:AAH-test_token-abcdefghijklmnopqrstuv'
export const OTHER_TOKEN = '7000999999:AAH-other_token-abcdefghijklmnopqrstu'
export const TOKEN_KEY = Buffer.alloc(32, 9)
export const botName = (token: string) => `Bot${token.slice(0, token.indexOf(':'))}`
export const BOT_NAME = botName(BOT_TOKEN)

export const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'latin1')

export type TelegramCall = { token: string; method: string; body: Record<string, unknown>; raw: Buffer }

type StandInAnswer = { status: number; body: unknown } | { status: number; text: string; length: number } | 'hang' | null

export const UNREADABLE = {
  'breaks off': { status: 200, text: '{"ok":true,"result":{"mess', length: 100 },
  'is not JSON': { status: 200, text: '<p>OK</p>', length: 9 },
}

export type Webhook = { path: string; secret: string }

export type Setup = {
  app: Awaited<ReturnType<typeof testApp>>['app']
  platform: TestPlatform
  handle: ChannelsHandle
  records: WorkspaceHandle
  runs: RunsHandle
  files: FilesHandle
  machines: MachinesHandle
  sender: Sender
  conversation: BotHandle
  copy: () => Promise<void>
  telegramCalls: TelegramCall[]
  telegramAnswer: { next: ((call: TelegramCall) => StandInAnswer | Promise<StandInAnswer>) | null }
  webhooks: Map<string, Webhook>
  rejected: Set<string>
  renewNext(): Promise<boolean>
}

const channels = channelsWith(CHANNELS)
export const MODULES: readonly Module[] = [identity, workspace, files, machines, runs, decks, documents, factory, needs, conversation, channels]

export type SetupOptions = { email?: boolean; telegram?: boolean; taskEmailFrom?: string | null; worker?: boolean; thread?: 'on'; talksWith?: ReadonlySet<string>; database?: string; taskOrigin?: string; perHour?: { work: number; chat: number }; router?: boolean; grokBuild?: 'open'; codexOutside?: 'open'; hubs?: true; start?: Date }

export const emailOf = (claim: InboundClaim | null | undefined): EmailPayload | null => (claim?.channel === 'email' ? (claim.payload as EmailPayload) : null)
export const telegramOf = (claim: InboundClaim | null | undefined): TelegramPayload | null => (claim?.channel === 'telegram' ? (claim.payload as TelegramPayload) : null)

async function telegramStandIn(t: TestContext, calls: TelegramCall[], answer: Setup['telegramAnswer'], webhooks: Map<string, Webhook>, rejected: Set<string>) {
  let messageId = 9000
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = []
    for await (const part of req) parts.push(part as Buffer)
    const raw = Buffer.concat(parts)
    const method = (req.url ?? '').split('/').at(-1) ?? ''
    const token = /^\/(?:file\/)?bot([^/]+)\//.exec(req.url ?? '')?.[1] ?? ''
    const type = req.headers['content-type'] ?? ''
    const body = type.includes('json') ? (JSON.parse(raw.toString('utf8')) as Record<string, unknown>) : { chat_id: /name="chat_id"\r\n\r\n(-?\d+)/.exec(raw.toString('latin1'))?.[1] }
    const call = { token, method, body, raw }
    if ((req.url ?? '').startsWith('/file/')) {
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      res.end(Buffer.from('telegram file bytes'))
      return
    }
    calls.push(call)
    const custom = await answer.next?.(call)
    if (custom === 'hang') return
    if (custom) {
      answer.next = null
      if ('text' in custom) {
        res.writeHead(custom.status, { 'content-type': 'application/json', 'content-length': custom.length, connection: 'close' })
        res.end(custom.text)
        return
      }
      res.writeHead(custom.status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(custom.body))
      return
    }
    if (rejected.has(token)) {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: false, error_code: 401, description: 'Unauthorized' }))
      return
    }
    let result: unknown = { message_id: ++messageId, chat: { id: body['chat_id'] } }
    if (method === 'getFile') result = { file_id: body['file_id'], file_path: 'documents/file_1.docx', file_size: 19 }
    if (method === 'getMe') result = { id: Number(token.slice(0, token.indexOf(':'))), is_bot: true, first_name: 'Test', username: botName(token) }
    if (method === 'getWebhookInfo') result = { url: webhooks.has(token) ? `https://legan.test${webhooks.get(token)?.path}` : '' }
    if (method === 'setWebhook') {
      webhooks.set(token, { path: new URL(String(body['url'])).pathname, secret: String(body['secret_token']) })
      result = true
    }
    if (method === 'deleteWebhook') {
      webhooks.delete(token)
      result = true
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, result }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

export function neverSaves({ records }: Setup, collection: string): void {
  const { mutate } = records
  records.mutate = (async (...given: Parameters<typeof mutate>) => {
    if (given[2].some(one => one.collection === collection)) throw new Error(`No record of ${collection} can be saved.`)
    return mutate(...given)
  }) as typeof mutate
}

export async function setup(t: TestContext, options: SetupOptions & { buttons?: boolean } = {}): Promise<Setup> {
  const { email = true, telegram = true, taskEmailFrom = 'Legan <task@in.legan.app>', worker = false } = options
  const telegramCalls: TelegramCall[] = []
  const telegramAnswer: Setup['telegramAnswer'] = { next: null }
  const webhooks = new Map<string, Webhook>()
  const rejected = new Set<string>()
  const telegramApiUrl = await telegramStandIn(t, telegramCalls, telegramAnswer, webhooks, rejected)
  let handles: Omit<Setup, 'app' | 'platform' | 'telegramCalls' | 'telegramAnswer' | 'webhooks' | 'rejected' | 'renewNext'> | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(platform, use) {
      const record = use(conversation)
      const deps = { platform, lookup: use(identity), bots: createBots(platform), conversation: record, stored: use(files), records: use(workspace), newestInChat: async () => null }
      const kinds = startChannels(CHANNELS, { ...deps, kit: createSendKit(platform, deps.stored, createQueue(platform, record), record) })
      handles = { conversation: record, sender: createSender(platform, record, kinds), copy: createCopy(platform, record, kinds), handle: use(channels), records: use(workspace), runs: use(runs), files: use(files), machines: use(machines) }
      return {}
    },
  }
  const { app, platform } = await testApp([...MODULES, probe], {
    start: options.start ?? new Date('2026-12-16T10:00:00.000Z'),
    ...(options.hubs ? { hub: { mode: 'on' as const } } : {}),
    ...(options.database ? { database: options.database } : {}),
    ...(options.taskOrigin ? { taskOrigin: options.taskOrigin } : {}),
    ...(options.router === undefined ? {} : { router: options.router }),
    ...(options.codexOutside && { codexOutside: options.codexOutside }),
    ...(options.grokBuild ? { grokBuild: options.grokBuild } : {}),
    ...(options.thread ? { bot: { thread: options.thread } } : options.talksWith ? { bot: { thread: 'list', accounts: options.talksWith } } : {}),
    channels: {
      emailSecret: email ? new Secret(EMAIL_SECRET) : null,
      tokenKey: telegram ? new Secret(new Uint8Array(TOKEN_KEY)) : null,
      taskEmailFrom,
      telegramApiUrl,
      telegramButtons: options.buttons ?? true,
      worker,
      ...(options.perHour ? { perHour: options.perHour } : {}),
    },
  })
  t.after(() => platform.close())
  setPollHold(platform, 0)
  if (!handles) throw new Error('channels did not start')
  return { app, platform, ...handles, telegramCalls, telegramAnswer, webhooks, rejected, renewNext: createBots(platform).renewNext }
}

export const CLAUDE = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }

export type Runner = {
  machineId: MachineId
  token: string
  claim(running?: string[]): Promise<RunSpec[]>
  events(run: RunSpec, events: unknown[]): Promise<Response>
  upload(run: RunSpec, path: string, content: string, draft?: boolean): Promise<string>
  finish(run: RunSpec, text: string, files?: Array<{ path: string; content: string }>): Promise<void>
  ask(run: RunSpec, question: string, above?: string): Promise<void>
  fail(run: RunSpec, error: string): Promise<void>
}

const filesBeingRead = async (s: Setup, accountId: AccountId): Promise<FileId[]> =>
  (await s.records.list(accountId, 'agentRuns')).flatMap(({ data }) => (data?.state === 'queued' ? data.inputs ?? [] : []))
    .flatMap(file => (file.text === 'waiting' ? [file.fileId as FileId] : []))

export async function readFiles(s: Setup, accountId: AccountId): Promise<number> {
  const reading = await filesBeingRead(s, accountId)
  for (const fileId of reading) await s.files.text(accountId, fileId)
  return reading.length
}

export async function runner(s: Setup, accountId: AccountId, agents = [CLAUDE], accounts?: Array<Record<string, unknown>>): Promise<Runner> {
  const { code } = await s.machines.createPairingCode(accountId)
  const paired = await s.app.request('/api/runner/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name: 'CI laptop', os: 'Ubuntu 24.04' }) })
  const { token, machineId } = (await paired.json()) as { token: string; machineId: MachineId }
  const auth = { authorization: `Bearer ${token}` }
  const json = { ...auth, 'content-type': 'application/json' }
  const poll = async (running: string[]): Promise<RunSpec[]> => {
    const res = await s.app.request('/api/runner/poll', { method: 'POST', headers: json, body: JSON.stringify({ agents, accounts, running, version: LATEST_RUNNER_VERSION }) })
    const { commands } = (await res.json()) as { commands: Array<{ type: string; run?: RunSpec }> }
    return commands.flatMap(c => (c.type === 'run' && c.run ? [c.run] : []))
  }
  const events = async (run: RunSpec, list: unknown[]): Promise<Response> =>
    s.app.request(`/api/runner/runs/${run.id}/events`, { method: 'POST', headers: json, body: JSON.stringify({ leaseToken: run.leaseToken, events: list }) })
  const upload = async (run: RunSpec, path: string, content: string, draft = false) => {
    const form = new FormData()
    form.set('leaseToken', run.leaseToken)
    form.set('path', path)
    if (draft) form.set('draft', '1')
    form.set('file', new Blob([content]), path)
    const res = await s.app.request(`/api/runner/runs/${run.id}/artifacts`, { method: 'POST', headers: auth, body: form })
    return ((await res.json()) as { fileId: string }).fileId
  }
  return {
    machineId,
    token,
    async claim(running = []) {
      const read = await readFiles(s, accountId)
      const taken = await poll(running)
      return taken.length || !read ? taken : poll(running)
    },
    events,
    upload,
    async finish(run, text, list = []) {
      const ids = []
      for (const file of list) ids.push(await upload(run, file.path, file.content))
      const res = await events(run, [{ seq: 1, type: 'started' }, { seq: 2, type: 'text', text }, { seq: 3, type: 'done', text, files: ids }])
      if (res.status !== 200) throw new Error(`done answered ${res.status}: ${await res.text()}`)
    },
    async ask(run, question, above) {
      const said = above === undefined ? [] : [{ type: 'text', text: `${above}\n\nLEGAN_QUESTION: ${question}` }]
      const res = await events(run, [{ type: 'started' }, ...said, { type: 'question', text: question }].map((event, i) => ({ seq: i + 1, ...event })))
      if (res.status !== 200) throw new Error(`question answered ${res.status}: ${await res.text()}`)
    },
    async fail(run, error) {
      const res = await events(run, [{ seq: 1, type: 'started' }, { seq: 2, type: 'failed', error }])
      if (res.status !== 200) throw new Error(`failed answered ${res.status}: ${await res.text()}`)
    },
  }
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

export function webhookOf(s: Setup, token: string = BOT_TOKEN): Webhook {
  const hook = s.webhooks.get(token)
  if (!hook) throw new Error('That bot has no webhook set.')
  return hook
}

export function postTo(s: Setup, hook: Webhook, body: unknown, secret: string = hook.secret) {
  return s.app.request(hook.path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
    body: JSON.stringify(body),
  })
}

export function postUpdate(s: Setup, body: unknown, token: string = BOT_TOKEN) {
  return postTo(s, webhookOf(s, token), body)
}

export const startCodeOf = (url: string | null | undefined): string => new URL(url ?? 'https://t.me/x').searchParams.get('start') ?? ''

export async function linkBot(s: Setup, accountId: AccountId, user: TelegramUser, token: string = BOT_TOKEN) {
  const bot = await s.handle.connectTelegram(accountId, token)
  const res = await postUpdate(s, privateMessage(user, { text: `/start ${startCodeOf(bot.startUrl)}` }), token)
  if (res.status !== 200) throw new Error(`/start answered ${res.status}`)
  return bot
}
