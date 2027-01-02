import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { parseId } from './ids.ts'
import list from './products.json' with { type: 'json' }

export const PACKAGE_VERSION: string = (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }).version

export class Secret<T> {
  readonly #value: T
  constructor(value: T) {
    this.#value = value
  }
  reveal(): T {
    return this.#value
  }
  toString(): string {
    return '[secret]'
  }
  toJSON(): string {
    return '[secret]'
  }
  [Symbol.for('nodejs.util.inspect.custom')](): string {
    return '[secret]'
  }
}

const secret = z.string().min(1).transform(value => new Secret(value))
const optionalText = z.string().trim().optional().transform(value => value || undefined)

const hostName = (like: string) => optionalText.pipe(z.string().regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/, `must be a lowercase name like ${like}, without https:// or a port`).optional())

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])

const origin = z.url({ protocol: /^https?$/, message: 'must be an address like https://legan.app' }).transform(url => new URL(url).origin)
const isLocal = (url: string) => LOCAL.has(new URL(url).hostname)

const workspaceIds = z
  .string()
  .default('')
  .transform(value => new Set(value.split(',').map(id => id.trim()).filter(Boolean)))
  .refine(ids => [...ids].every(id => parseId('acct', id)), 'must be workspace ids with commas between them')

type ProductList = { site: string; products: readonly { key: string; address: string; nextAddress?: string | undefined; open: boolean; ready?: boolean | undefined; pages: string | readonly string[]; oldAddresses: readonly string[] }[] }

const nameOf = (address: string) => new URL(address).hostname.split('.')[0] ?? ''
const settingOf = (name: string) => `${name.toUpperCase().replaceAll('-', '_')}_ORIGIN`

function readAddresses(env: Record<string, string | undefined>, site: string, { site: published, products }: ProductList) {
  const open = products.filter(product => product.open)
  const listed = products.filter(product => product.open || product.ready).flatMap(({ address, nextAddress, oldAddresses }) => [address, ...(nextAddress ? [nextAddress] : []), ...oldAddresses]).map(address => ({ app: nameOf(address), name: settingOf(nameOf(address)), address }))
  const settings = listed.map(one => ({ ...one, set: optionalText.pipe(origin.optional()).safeParse(env[one.name]) }))
  const problems = settings.flatMap(({ name, set }) => (set.success ? [] : set.error.issues.map(issue => `${name}: ${issue.message}`)))
  const named = settings.flatMap(({ app, name, set }) => (set.data ? [{ app, name, address: set.data }] : []))
  const apps: Record<string, string> = Object.fromEntries((site === published ? listed : named).filter(({ address }) => address !== site).map(({ app, address }) => [app, address]))
  const main = open.filter(product => product.pages === '*').flatMap(({ address, oldAddresses }) => [address, ...oldAddresses]).map(address => apps[nameOf(address)]).find(Boolean)
  return { problems, named, apps, main: main ?? site, own: [...new Set([site, ...Object.values(apps), ...named.map(({ address }) => address)])] }
}

const schema = z.object({
  DATABASE_URL: secret,
  PORT: z.coerce.number().int().min(0).max(65535).default(8787),
  HOST: z.string().trim().min(1).default('0.0.0.0'),
  SITE_ORIGIN: origin,
  INVITES_OPEN_FOR: z.union([z.string().trim().pipe(z.literal('all')), workspaceIds]).default(new Set<string>()),
  FACTORY_MEMBERS_FOR: z.union([z.string().trim().pipe(z.literal('all')), workspaceIds]).default(new Set<string>()),
  FACTORY_BUILDERS: z.union([z.string().trim().pipe(z.literal('all')), workspaceIds]).default(new Set<string>()),
  FACTORY_LIMIT_HOLD: workspaceIds,
  WINDOWS_TRIES: workspaceIds,
  BOT_THREAD: z.enum(['off', 'list', 'on']).default('off'),
  BOT_THREAD_ACCOUNTS: workspaceIds,
  BOT_NOTICES: z.enum(['on', 'off']).default('on'),
  FILES_DIR: z.string().min(1).default('data/files'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  EDGE_SECRET: z
    .string()
    .optional()
    .refine(value => !value || value.length >= 32, 'must be at least 32 characters')
    .transform(value => (value ? new Secret(value) : null)),
  RESEND_API_KEY: z
    .string()
    .optional()
    .transform(value => (value ? new Secret(value) : null)),
  TASK_RESEND_API_KEY: z
    .string()
    .optional()
    .transform(value => (value ? new Secret(value) : null)),
  MAIL_FROM: z
    .string()
    .optional()
    .transform(value => value?.trim() || null),
  CHANNELS_EMAIL_SECRET: z
    .string()
    .optional()
    .refine(value => !value || value.length >= 32, 'must be at least 32 characters')
    .transform(value => (value ? new Secret(value) : null)),
  CHANNELS_TOKEN_KEY: z
    .string()
    .optional()
    .transform(value => value?.trim() || null)
    .refine(value => !value || (/^[A-Za-z0-9+/]+={0,2}$/.test(value) && Buffer.from(value, 'base64').byteLength === 32), 'must be 32 random bytes in base64, from openssl rand -base64 32')
    .transform(value => (value ? new Secret(new Uint8Array(Buffer.from(value, 'base64'))) : null)),
  TELEGRAM_BUTTONS: z.enum(['off', 'on']).default('off'),
  TASK_EMAIL_DOMAIN: z
    .string()
    .regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/, 'must be a lowercase domain')
    .default('in.legan.app'),
  CHANNELS_WORK_PER_HOUR: z.coerce.number().int().min(1).max(10_000).default(20),
  CHANNELS_CHAT_TURNS_PER_HOUR: z.coerce.number().int().min(1).max(10_000).default(60),
  TASK_EMAIL_FROM: z
    .string()
    .optional()
    .transform(value => value?.trim() || null),
  S3_ENDPOINT: z
    .string()
    .optional()
    .transform(value => value?.trim() || null)
    .pipe(z.url({ protocol: /^https?$/ }).nullable()),
  S3_BUCKET: z
    .string()
    .optional()
    .transform(value => value?.trim() || null)
    .pipe(z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'must be a bucket name').nullable()),
  S3_ACCESS_KEY_ID: z
    .string()
    .optional()
    .transform(value => (value ? new Secret(value) : null)),
  S3_SECRET_ACCESS_KEY: z
    .string()
    .optional()
    .transform(value => (value ? new Secret(value) : null)),
  S3_REGION: z.string().min(1).default('auto'),
  DECK_ENGINE: z.enum(['on', 'off']).default('on'),
  ROUTER: z.enum(['on', 'off']).default('on'),
  MESSAGES_NOW: z.enum(['off', 'on']).default('off'),
  GROK_BUILD: z.enum(['off', 'list', 'on']).default('off'),
  GROK_BUILD_ACCOUNTS: workspaceIds,
  GROK_BUILD_OPENS: optionalText.pipe(z.iso.datetime({ offset: true }).refine(value => Number.isFinite(Date.parse(value)) && !/\.\d{4}/.test(value), 'must be a time with a zone and at most milliseconds').optional()),
  CODEX_OUTSIDE_TEXT: z.enum(['off', 'list', 'on']).default('off'),
  CODEX_OUTSIDE_TEXT_ACCOUNTS: workspaceIds,
  OWN_SOURCES: z.enum(['off', 'list', 'on']).default('off'),
  OWN_SOURCES_ACCOUNTS: workspaceIds,
  DECKS_WORKING: z.coerce.number().int().min(1).max(64).default(2),
  DECK_MEMORY_MB: z.coerce.number().int().min(300).max(8000).default(700),
  DECKS_TOGETHER_MB: z.coerce.number().int().max(64_000).default(1_940),
  DECKS_AWAKE: z.coerce.number().int().min(0).max(64).default(8),
  HUB: z.enum(['off', 'list', 'on']).default('off'),
  HUB_ACCOUNTS: workspaceIds,
  RUNNER_HOST: hostName('runner.legan.app'),
  RUNNER_HOST_TOLD: z.enum(['on', 'off', '']).default('off').transform(value => value === 'on'),
  MCP: z.enum(['off', 'list', 'on']).default('off'),
  MCP_ACCOUNTS: workspaceIds,
  MCP_HOST: hostName('mcp.legan.app'),
  SUBAGENTS: z.enum(['off', 'list', 'on']).default('off'),
  SUBAGENTS_ACCOUNTS: workspaceIds,
  OFFICE: z.enum(['off', 'list', 'on']).default('on'),
  OFFICE_ACCOUNTS: workspaceIds,
  BACKEND_ORIGIN: optionalText.pipe(origin.optional()),
  LEGAN_LOOPBACK_PROXIES: z.enum(['on', 'off', '']).default('off').transform(value => value === 'on'),
  RAILWAY_GIT_COMMIT_SHA: optionalText,
  LEGAN_VERSION: optionalText,
})
  .refine(e => e.GROK_BUILD !== 'on' || Boolean(e.GROK_BUILD_OPENS), { path: ['GROK_BUILD_OPENS'], message: 'required when GROK_BUILD is on' })
  .refine(e => Boolean(e.RESEND_API_KEY) === Boolean(e.MAIL_FROM), { path: ['MAIL_FROM'], message: 'set RESEND_API_KEY and MAIL_FROM together, or neither' })
  .refine(e => !e.TASK_EMAIL_FROM || Boolean(e.RESEND_API_KEY), { path: ['TASK_EMAIL_FROM'], message: 'needs RESEND_API_KEY and MAIL_FROM' })
  .refine(e => !e.TASK_EMAIL_FROM || senderDomain(e.TASK_EMAIL_FROM) === e.TASK_EMAIL_DOMAIN, { path: ['TASK_EMAIL_FROM'], message: 'must be an address on TASK_EMAIL_DOMAIN, like Legan <task@in.legan.app>' })
  .refine(e => !e.TASK_RESEND_API_KEY || Boolean(e.TASK_EMAIL_FROM), { path: ['TASK_RESEND_API_KEY'], message: 'needs TASK_EMAIL_FROM, the sender it sends replies to task email from' })

  .refine(e => e.DECKS_TOGETHER_MB >= e.DECK_MEMORY_MB, { path: ['DECKS_TOGETHER_MB'], message: 'must be at least DECK_MEMORY_MB, so that one deck call always fits' })
  .refine(e => !e.LEGAN_LOOPBACK_PROXIES || isLocal(e.SITE_ORIGIN), { path: ['LEGAN_LOOPBACK_PROXIES'], message: 'works only when SITE_ORIGIN is localhost' })
  .refine(e => !e.RUNNER_HOST_TOLD || Boolean(e.RUNNER_HOST), { path: ['RUNNER_HOST_TOLD'], message: 'needs RUNNER_HOST' })
  .refine(e => !e.RUNNER_HOST || Boolean(e.BACKEND_ORIGIN), { path: ['RUNNER_HOST'], message: 'needs BACKEND_ORIGIN, the address the site calls this server at' })
  .refine(e => e.MCP !== 'list' || e.MCP_ACCOUNTS.size > 0, { path: ['MCP_ACCOUNTS'], message: 'required when MCP is list' })
  .refine(e => e.SUBAGENTS !== 'list' || e.SUBAGENTS_ACCOUNTS.size > 0, { path: ['SUBAGENTS_ACCOUNTS'], message: 'required when SUBAGENTS is list' })
  .refine(e => e.OFFICE !== 'list' || e.OFFICE_ACCOUNTS.size > 0, { path: ['OFFICE_ACCOUNTS'], message: 'required when OFFICE is list' })
  .refine(e => !e.MCP_HOST || Boolean(e.BACKEND_ORIGIN), { path: ['MCP_HOST'], message: 'needs BACKEND_ORIGIN, the address the site calls this server at' })
  .superRefine((e, ctx) => {
    const s3 = { S3_ENDPOINT: e.S3_ENDPOINT, S3_BUCKET: e.S3_BUCKET, S3_ACCESS_KEY_ID: e.S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY: e.S3_SECRET_ACCESS_KEY }
    const missing = Object.entries(s3).filter(([, value]) => !value).map(([name]) => name)
    if (missing.length && missing.length < 4) ctx.addIssue({ code: 'custom', path: [missing[0] ?? 'S3_ENDPOINT'], message: `set all of S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY, or none; missing ${missing.join(', ')}` })
  })

export function senderDomain(from: string): string | null {
  const address = /<([^<>\s]+)>\s*$/.exec(from)?.[1] ?? from
  return /^[^\s@<>]+@([a-z0-9.-]+)$/i.exec(address)?.[1]?.toLowerCase() ?? null
}

export type ChannelsConfig = {
  emailSecret: Secret<string> | null
  tokenKey: Secret<Uint8Array> | null
  taskEmailDomain: string
  taskEmailFrom: string | null
  telegramApiUrl: string
  telegramButtons: boolean
  worker: boolean
  perHour: { work: number; chat: number }
}

export type BotConfig = { thread: 'off' | 'list' | 'on'; accounts: ReadonlySet<string>; notices: boolean }

export type DecksConfig = { on: boolean; working: number; awake: number; memoryMb: number; togetherMb: number }

export type HubConfig = { mode: 'off' | 'list' | 'on'; accounts: ReadonlySet<string> }

export type McpConfig = { mode: 'off' | 'list' | 'on'; accounts: ReadonlySet<string>; host: string | null }

export type WorkspaceSwitch = { mode: 'off' | 'list' | 'on'; accounts: ReadonlySet<string>; on(workspace: string): boolean }

export const workspaceSwitch = (mode: WorkspaceSwitch['mode'], accounts: ReadonlySet<string>): WorkspaceSwitch => ({ mode, accounts, on: workspace => mode === 'on' || (mode === 'list' && accounts.has(workspace)) })

export type OwnSourcesConfig = { mode: 'off' | 'list' | 'on'; accounts: ReadonlySet<string> }

export type S3Config = {
  endpoint: string
  bucket: string
  accessKeyId: Secret<string>
  secretAccessKey: Secret<string>
  region: string
}

export type Config = {
  databaseUrl: Secret<string>
  port: number
  host: string
  siteOrigin: string
  taskOrigin: string
  apps: Readonly<Record<string, string>>
  ownOrigins: readonly string[]
  invitesOpenFor: 'all' | ReadonlySet<string>
  factoryMembersFor: 'all' | ReadonlySet<string>
  factoryBuilders: 'all' | ReadonlySet<string>
  factoryLimitHold: ReadonlySet<string>
  windowsTries: ReadonlySet<string>
  filesDir: string
  logLevel: 'debug' | 'info' | 'warn' | 'error'
  edgeSecret: Secret<string> | null
  resendApiKey: Secret<string> | null
  taskResendApiKey: Secret<string> | null
  mailFrom: string | null
  channels: ChannelsConfig
  bot: BotConfig
  decks: DecksConfig
  router: boolean
  messagesNow: boolean
  runnerHost: { name: string; told: boolean } | null
  mcp: McpConfig
  subagents: WorkspaceSwitch
  office: WorkspaceSwitch
  hub: HubConfig
  openAgents(workspace: string, createdSince: (since: Date) => Promise<boolean>): Promise<(agent: string) => boolean>
  outsideTextFor(workspace: string): (agent: string) => boolean
  ownSourcesFor: OwnSourcesConfig
  s3: S3Config | null
  loopbackProxies: boolean
  version: string
}

const hostIn = (address: string) => new URL(address).hostname

function directHostProblems(setting: 'RUNNER_HOST' | 'MCP_HOST', first: string, name: string | undefined, own: readonly string[], { products }: ProductList, site: string, backend: string | undefined): string[] {
  if (!name) return []
  const taken = new Set([...own, ...products.flatMap(({ address, nextAddress, oldAddresses }) => [address, ...(nextAddress ? [nextAddress] : []), ...oldAddresses])].map(hostIn))
  if (backend && hostIn(backend) === name) return [`${setting}: must not be the host of BACKEND_ORIGIN, which the site calls`]
  if (taken.has(name)) return [`${setting}: must not be an address people open`]
  if (!name.endsWith(`.${hostIn(site)}`)) return [`${setting}: must be a name under the address in SITE_ORIGIN`]
  return new RegExp(`^${first}[a-z0-9-]*\\.`).test(name) ? [] : [`${setting}: must begin with ${first}, like ${first}.legan.app, so that it is never the address of a page`]
}

function refuse(problems: readonly string[]): never {
  throw new Error(`Invalid environment. ${problems.join('; ')}`)
}

export function loadConfig(env: Record<string, string | undefined>, products: ProductList = list): Config {
  const parsed = schema.safeParse(env)
  if (!parsed.success) refuse(parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`))
  const e = parsed.data
  const addresses = readAddresses(env, e.SITE_ORIGIN, products)
  const outside = e.LEGAN_LOOPBACK_PROXIES ? addresses.named.filter(({ address }) => !isLocal(address)) : []
  const problems = [...addresses.problems, ...outside.map(({ name }) => `LEGAN_LOOPBACK_PROXIES: works only when ${name} is localhost`), ...directHostProblems('RUNNER_HOST', 'runner', e.RUNNER_HOST, addresses.own, products, e.SITE_ORIGIN, e.BACKEND_ORIGIN), ...directHostProblems('MCP_HOST', 'mcp', e.MCP_HOST, addresses.own, products, e.SITE_ORIGIN, e.BACKEND_ORIGIN)]
  if (problems.length) refuse(problems)
  return {
    databaseUrl: e.DATABASE_URL,
    port: e.PORT,
    host: e.HOST,
    siteOrigin: e.SITE_ORIGIN,
    taskOrigin: addresses.main,
    apps: addresses.apps,
    ownOrigins: addresses.own,
    invitesOpenFor: e.INVITES_OPEN_FOR,
    factoryMembersFor: e.FACTORY_MEMBERS_FOR,
    factoryBuilders: e.FACTORY_BUILDERS,
    factoryLimitHold: e.FACTORY_LIMIT_HOLD,
    windowsTries: e.WINDOWS_TRIES,
    filesDir: e.FILES_DIR,
    logLevel: e.LOG_LEVEL,
    edgeSecret: e.EDGE_SECRET,
    resendApiKey: e.RESEND_API_KEY,
    taskResendApiKey: e.TASK_RESEND_API_KEY,
    mailFrom: e.MAIL_FROM,
    channels: {
      emailSecret: e.CHANNELS_EMAIL_SECRET,
      tokenKey: e.CHANNELS_TOKEN_KEY,
      taskEmailDomain: e.TASK_EMAIL_DOMAIN,
      taskEmailFrom: e.TASK_EMAIL_FROM,
      telegramApiUrl: 'https://api.telegram.org',
      telegramButtons: e.TELEGRAM_BUTTONS === 'on',
      worker: true,
      perHour: { work: e.CHANNELS_WORK_PER_HOUR, chat: e.CHANNELS_CHAT_TURNS_PER_HOUR },
    },
    bot: { thread: e.BOT_THREAD, accounts: e.BOT_THREAD_ACCOUNTS, notices: e.BOT_NOTICES === 'on' },
    decks: { on: e.DECK_ENGINE === 'on', working: e.DECKS_WORKING, awake: e.DECKS_AWAKE, memoryMb: e.DECK_MEMORY_MB, togetherMb: e.DECKS_TOGETHER_MB },
    router: e.ROUTER === 'on',
    messagesNow: e.MESSAGES_NOW === 'on',
    runnerHost: e.RUNNER_HOST ? { name: e.RUNNER_HOST, told: e.RUNNER_HOST_TOLD } : null,
    mcp: { mode: e.MCP, accounts: e.MCP_ACCOUNTS, host: e.MCP_HOST ?? null },
    subagents: workspaceSwitch(e.SUBAGENTS, e.SUBAGENTS_ACCOUNTS),
    office: workspaceSwitch(e.OFFICE, e.OFFICE_ACCOUNTS),
    hub: { mode: e.HUB, accounts: e.HUB_ACCOUNTS },
    async openAgents(workspace, createdSince) {
      const listed = e.GROK_BUILD !== 'off' && e.GROK_BUILD_ACCOUNTS.has(workspace)
      const open = listed || (e.GROK_BUILD === 'on' && !!e.GROK_BUILD_OPENS && await createdSince(new Date(e.GROK_BUILD_OPENS)))
      return agent => agent !== 'grok' || open
    },
    outsideTextFor(workspace) {
      const open = e.CODEX_OUTSIDE_TEXT === 'on' || (e.CODEX_OUTSIDE_TEXT === 'list' && e.CODEX_OUTSIDE_TEXT_ACCOUNTS.has(workspace))
      return agent => agent !== 'codex' || open
    },
    ownSourcesFor: { mode: e.OWN_SOURCES, accounts: e.OWN_SOURCES_ACCOUNTS },
    s3:
      e.S3_ENDPOINT && e.S3_BUCKET && e.S3_ACCESS_KEY_ID && e.S3_SECRET_ACCESS_KEY
        ? { endpoint: e.S3_ENDPOINT, bucket: e.S3_BUCKET, accessKeyId: e.S3_ACCESS_KEY_ID, secretAccessKey: e.S3_SECRET_ACCESS_KEY, region: e.S3_REGION }
        : null,
    loopbackProxies: e.LEGAN_LOOPBACK_PROXIES,
    version: e.RAILWAY_GIT_COMMIT_SHA ?? e.LEGAN_VERSION ?? PACKAGE_VERSION,
  }
}
