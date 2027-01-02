import { randomBytes, randomInt } from 'node:crypto'
import type { Context, Hono } from 'hono'
import { routePath } from 'hono/route'
import { z } from 'zod'
import { HttpError, newId, parseId, type AccountId, type Env, type ErrorBody, type MailMessage, type Module, type ModuleHandle, type Platform, type Queryable, type Tx, whole } from '../../platform/index.ts'
import { nameOf } from '../../platform/agents/agentList.ts'
import { nfc } from '../../platform/whole.ts'
import { checkSlug, numbered, RESERVED, slugFromName, slugFromText, type SlugProblem } from './address.ts'
import { eraseLeaving } from './eraseLeaving.ts'
import { tryEraseLock } from './eraseLock.ts'
import { invitationService } from './invitations.ts'
import { advanceReaders, factoryOpenFor, hasFactory, holdAccount, type Departure, type FactoryOpen } from './memberships.ts'
import { CODE_TTL, MAIL_LIMITS, codeHash, newCode, retryAfter, tryCode } from './codes.ts'
import { createConfirm } from './confirm.ts'
import { createHandover, onward, startCountAgain } from './handover.ts'
import { familyMark, readEveryFamilyMark, setFamilyTag, setNobody } from './familyTag.ts'
import { browserName } from './browser.ts'
import { asToken, newToken, PAGE_FORGET_EVERY_MS, PAGE_REPEATS_MS, sessionKey, sha256 } from './secrets.ts'
import { clearSession, dropSessionCookie, endExpiredFamilies, endLinkedSessions, endMarkedFamilies, endUncounted, extendFamily, isFamilyOfAnother, lockSessions, openSession, readSessionToken, setSessionCookie } from './session.ts'
import { endEntry, endOtherSessions, signInEntries } from './sessionList.ts'
import { signInMail } from './signInMail.ts'
import { createSignInRule, MADE, madeOf, type Connection, type MadeRow, type SignInMade } from './signInRule.ts'

export type Workspace = { slug: string; name: string }

export type Account = { id: AccountId; email: string; workspace: Workspace | null }

export type TestPlatform = Pick<Platform, 'config'> & { mail: { sent: readonly MailMessage[] } }

export type TestSignIn = { accountId: AccountId; cookie: string; headers: Record<string, string> }

type Reader = { workspace: AccountId; person: AccountId }
type Membership = { role: 'Owner' | 'Admin' | 'Member' | 'Guest'; sole: boolean; rightsRevision: string; factory: boolean }

const IS_SOLE = `(m.role = 'Owner' and m.person_id = m.account_id
  and exists (select 1 from identity_workspaces w where w.account_id = m.account_id and w.shared_at is null)
  and not exists (select 1 from identity_members other where other.account_id = m.account_id and other.person_id <> m.person_id))`

type Place = { role: Membership['role'] | null; factory: boolean | null; elsewhere: boolean; slug: string | null }

const PLACE = `m.role, m.factory, w.slug, w.name, ($2::text is null and exists (
  select 1 from identity_members other where other.person_id = a.id and other.account_id <> a.id
)) as elsewhere`

const JOIN_PLACE = `left join identity_workspaces w on w.account_id = coalesce($2::text, a.id)
  left join identity_members m on m.account_id = w.account_id and m.person_id = a.id`

function claimOf(c: Context<Env>): { name: AccountId | '' | null; conflict: boolean } {
  const header = c.req.header('x-legan-workspace')
  const values = c.req.queries('workspace') ?? []
  const name = header ?? values[0]
  return { name: name === undefined ? null : parseId('acct', name) ?? '', conflict: values.some(value => value !== name) }
}

const noWorkspace = () => new HttpError(404, 'not_found', 'Nothing is here.')

const ownOnly = [
  /^\/api\/machines\/:id\/(?:hub|tailscale|stays-on)(?:\/|$)/,
  /^\/api\/hub-plan(?:\/|$)/,
  /^\/api\/channels(?:\/|$)/,
  /^\/api\/needs$/,
  /^\/api\/bot\/(?:stream|state|entries\/:entry\/files\/:id(?:\/text)?|entries\/:id\/undo|turns\/:id\/stop|notices\/:entryId\/again)$/,
]

const isOwn = (person: AccountId, name: string | null) => name === null || name === person

function checkWorkspace(c: Context<Env>, person: AccountId, factoryOpen: FactoryOpen) {
  const { name, conflict } = claimOf(c)
  if (!conflict && isOwn(person, name)) return
  const path = routePath(c)
  if (path === '/api/needs' && !conflict && name && factoryOpenFor(factoryOpen, name)) return
  if (ownOnly.some(pattern => pattern.test(path))) throw noWorkspace()
}

function isOpen(person: AccountId, name: string | null, place: Place | undefined, session = false): place is Place {
  if (!place || place.role === 'Guest') return false
  const beforeCreation = isOwn(person, name) && place.slug === null
  const oldSession = session && name === null
  return !!place.role || beforeCreation || oldSession
}

function readerAt(person: AccountId, { name, conflict }: ReturnType<typeof claimOf>, place: Place | undefined, session = false): Reader {
  if (conflict) throw new HttpError(400, 'invalid_request', 'Name the same workspace in the address and the header.')
  if (place?.elsewhere) throw new HttpError(409, 'workspace_needed', 'Choose a workspace and try again.')
  if (name === '' || !isOpen(person, name, place, session)) throw noWorkspace()
  return { workspace: name ?? person, person }
}

const placeOf = async (q: Queryable, person: AccountId, name: string | null) =>
  (await q.query<Place>(`select ${PLACE} from identity_accounts a ${JOIN_PLACE} where a.id = $1`, [person, name])).rows[0]

async function readerFor(q: Queryable, person: AccountId, claim: ReturnType<typeof claimOf>) {
  const place = await placeOf(q, person, claim.name)
  return { reader: readerAt(person, claim, place), role: place?.role }
}

export type IdentityHandle = {
  hasAutomaticName(q: Queryable, person: AccountId, name: string): Promise<boolean>
  isShared(tx: Queryable, accountId: AccountId): Promise<boolean>
  requireAccount(c: Context<Env>): Promise<AccountId>
  confirmedLately(c: Context<Env>): Promise<boolean>
  workspacesOf(person: AccountId): Promise<{ id: AccountId; slug: string; name: string; role: Membership['role']; factory: boolean; old: string[] | null }[]>
  openAgents(reader: Reader, q?: Queryable): Promise<(agent: string) => boolean>
  agentClosed(agent: string): { reason: 'agent_not_open'; text: string }
  requireReader(c: Context<Env>): Promise<Reader>
  canBeSeen(text: string): boolean
  opensOwn(q: Queryable, reader: Reader): Promise<boolean>
  isReaderIn(tx: Tx, reader: Reader, options?: { held: true }): Promise<boolean>
  membershipIn(tx: Tx, reader: Reader, options?: { forUpload: true }): Promise<Membership | null>
  workspaceToStore(tx: Tx, workspace: AccountId): Promise<AccountId | 'erased' | null>
  membersIn(tx: Tx, workspace: AccountId): Promise<{ person: AccountId; role: Membership['role']; sole: boolean }[]>
  holdAccount(tx: Tx, person: AccountId): Promise<boolean>
  advanceReaders: typeof advanceReaders
  memberships: ReturnType<typeof invitationService>['memberships']
  departures(hooks: Departure): void
  onFactoryLost(handler: NonNullable<Parameters<IdentityHandle['memberships']>[0]['factoryLost']>): void
  invitations: ReturnType<typeof invitationService>['invitations']
  connection(c: Context<Env>): Promise<Connection>
  testSignIn(app: Hono<Env>, platform: TestPlatform, email?: string): Promise<TestSignIn>
  account(accountId: AccountId): Promise<Account | null>
  accountByEmail(email: string, q?: Queryable): Promise<Account | null>
  onWorkspaceCreated(fill: (tx: Tx, accountId: AccountId) => Promise<void>): void
  accountIds(options: { after?: AccountId; limit: number }): Promise<AccountId[]>
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const SESSION_EXTEND_AFTER = HOUR
const SESSION_CACHE_MS = 5_000
const MAX_SESSION_CACHE = 10_000
const MAX_NEXT = 2_000
const PAGE_ACCOUNT_HEADER = 'x-legan-account'
const PAGE_ACCOUNT_QUERY = 'account'
const CLIENT_LIMITS = [
  { window: MINUTE, max: 10 },
  { window: HOUR, max: 50 },
]

const email = z
  .string()
  .max(320)
  .transform(value => nfc(value.trim()).toLowerCase())
  .pipe(z.email().max(254))

const sendBody = z.object({ name: z.unknown().optional(), address: z.string(), role: z.enum(['Admin', 'Member']), factory: z.boolean().optional() }).strict()
const changeBody = z.object({ role: z.enum(['Owner', 'Admin', 'Member', 'Guest']).optional(), factory: z.boolean().optional() }).strict()
  .refine(body => body.role !== undefined || body.factory !== undefined, 'Send a role, a factory choice or both.')
const answerBody = z.object({ accept: z.boolean(), name: z.unknown().optional() }).strict()
const startBody = z.object({ email, app: z.string().max(40).optional().catch(undefined), next: z.string().max(MAX_NEXT).optional().catch(undefined) })
const VISIBLE = /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}\u2800\ufff9-\ufffb]/u
const workspaceName = z
  .string()
  .max(1000)
  .transform(value => nfc(whole(value)).replace(/\s+/g, ' ').trim())
  .pipe(z.string().max(64).regex(VISIBLE, 'Enter a name that can be seen.'))
function automaticName(name: string, address: string) {
  const [stored, local] = [name, address.split('@')[0] || 'Me'].map(text => text.toLowerCase().replace(/[\s._-]+/g, ''))
  return stored === local
}
function personName(value: unknown, address?: string) {
  if (typeof value !== 'string' || !value.isWellFormed()) return null
  const name = workspaceName.safeParse(value).data
  return name && name.toLowerCase() !== 'legan' && !/[@\p{Bidi_Control}]/u.test(name) && !(address && automaticName(name, address)) ? name : null
}
const slugText = z
  .string()
  .max(200)
  .transform(value => value.trim().toLowerCase())
const createWorkspaceBody = z.object({ name: workspaceName, slug: slugText.optional() })
const changeWorkspaceBody = z
  .object({ name: workspaceName.optional(), slug: slugText.optional() })
  .refine(body => body.name !== undefined || body.slug !== undefined, 'Send a name, a slug or both.')

type SlugRefusal = { status: 400 | 409; code: SlugProblem | 'slug_taken'; slug: string; suggestion: string | null }
type WorkspaceRefusal = { status: 409; code: 'workspace_exists' | 'workspace_missing' }

const slugMessages: Record<SlugRefusal['code'], (address: string) => string> = {
  slug_invalid: () => 'Use 3 to 32 lowercase letters, numbers or hyphens, starting and ending with a letter or number.',
  slug_reserved: address => `${address} is reserved.`,
  slug_taken: address => `${address} is taken.`,
}

const workspaceMessages: Record<WorkspaceRefusal['code'], string> = {
  workspace_exists: 'This account already has a workspace. Change it in Settings.',
  workspace_missing: 'Create your workspace first.',
}

const linkBody = z.object({ token: z.string().min(1).max(200) })
const pageSecret = z.string().transform(asToken).optional().catch(null)
const verifyBody = z.union([linkBody.extend({ pageSecret }), z.object({ email, code: z.string().max(32), pageSecret })])

const reasonOf = (error: unknown) => (error instanceof Error && 'code' in error ? error.code : 'unknown')

const invalidCode = () => new HttpError(400, 'auth_code_invalid', 'That code or link is wrong, used or expired. Check the newest email, or ask for a new code.')
const tooManyTries = () => new HttpError(400, 'auth_too_many_tries', 'Too many wrong codes. Open the link in the email, or ask for a new code.')
const unauthenticated = () => new HttpError(401, 'unauthenticated', 'Sign in to continue.')

type SignInRow = { id: string; email: string; session_seed: Buffer | null; code_hash: Buffer; tries: number; expires_at: Date; closed_at: Date | null; app: string | null; next: string | null }

const pageSession = (mark: string | null, hash: Buffer) => sha256('legan page session:' + (mark ?? hash.toString('hex'))).toString('base64url')
const setupSession = (hash: Buffer) => sha256('legan setup session:' + hash.toString('hex')).toString('base64url')
const sessionBody = (account: Account) => ({ account: { id: account.id, email: account.email }, workspace: account.workspace })

function matchPage(c: Context<Env>, accountId: AccountId, factoryOpen: FactoryOpen): AccountId {
  const named = c.req.header(PAGE_ACCOUNT_HEADER) ?? c.req.query(PAGE_ACCOUNT_QUERY)
  if (named !== undefined && named !== accountId) throw unauthenticated()
  checkWorkspace(c, accountId, factoryOpen)
  return accountId
}

async function lockEmail(tx: Queryable, address: string): Promise<void> {
  await tx.query(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [`identity:email:${address}`])
}

async function lockWorkspace(tx: Queryable, accountId: AccountId): Promise<Workspace | null> {
  await tx.query(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [`identity:workspace:${accountId}`])
  return (await tx.query<Workspace>(`select slug, name from identity_workspaces where account_id = $1`, [accountId])).rows[0] ?? null
}

async function firstFree(tx: Queryable, accountId: AccountId, base: string, from: number): Promise<string> {
  const candidates = Array.from({ length: 50 }, (_, i) => (from + i === 1 ? base : numbered(base, from + i))).filter(slug => !RESERVED.has(slug))
  const owners = (await tx.query<{ slug: string; account_id: string }>(`select slug, account_id from identity_slugs where slug = any($1)`, [candidates])).rows
  const taken = new Set(owners.filter(row => row.account_id !== accountId).map(row => row.slug))
  return candidates.find(slug => !taken.has(slug)) ?? numbered(base, randomInt(1000, 10_000))
}

async function claimSlug(tx: Queryable, accountId: AccountId, slug: string, now: Date): Promise<SlugRefusal | null> {
  const problem = checkSlug(slug)
  if (problem === 'slug_reserved') return { status: 400, code: problem, slug, suggestion: await firstFree(tx, accountId, slug, 2) }
  if (problem) {
    const base = slugFromText(slug)
    return { status: 400, code: problem, slug, suggestion: base && !checkSlug(base) ? await firstFree(tx, accountId, base, 1) : null }
  }
  const inserted = await tx.query(`insert into identity_slugs (slug, account_id, created_at) values ($1, $2, $3) on conflict (slug) do nothing returning slug`, [slug, accountId, now])
  if (inserted.rows.length) return null
  const owner = (await tx.query<{ account_id: string }>(`select account_id from identity_slugs where slug = $1`, [slug])).rows[0]
  if (owner?.account_id === accountId) return null
  return { status: 409, code: 'slug_taken', slug, suggestion: await firstFree(tx, accountId, slug, 2) }
}

function refuse(c: Context<Env>, refusal: SlugRefusal | WorkspaceRefusal) {
  if (refusal.code === 'workspace_exists' || refusal.code === 'workspace_missing') {
    const body: ErrorBody = { error: { code: refusal.code, message: workspaceMessages[refusal.code] } }
    return c.json(body, refusal.status)
  }
  const { code, slug, suggestion } = refusal as SlugRefusal
  const { host } = new URL(c.get('pageOrigin'))
  const message = slugMessages[code](`${host}/${slug}`) + (suggestion ? ` Try ${host}/${suggestion}.` : '')
  return c.json({ error: { code, message, suggestion } }, refusal.status)
}

export async function testSignIn(app: Hono<Env>, testPlatform: TestPlatform, address?: string): Promise<TestSignIn> {
  const to = address ?? `test-${randomBytes(6).toString('hex')}@legan.test`
  const headers = { origin: testPlatform.config.siteOrigin, 'content-type': 'application/json' }
  const started = await app.request('/api/auth/start', { method: 'POST', headers, body: JSON.stringify({ email: to }) })
  if (started.status !== 204) throw new Error(`testSignIn: start answered ${started.status}: ${await started.text()}`)
  const message = testPlatform.mail.sent.findLast(sent => sent.to === nfc(to.trim()).toLowerCase())
  const code = message?.text.match(/^(\d{6})$/m)?.[1]
  if (!code) throw new Error('testSignIn: no sign-in code was mailed.')
  const verified = await app.request('/api/auth/verify', { method: 'POST', headers, body: JSON.stringify({ email: to, code }) })
  if (verified.status !== 200) throw new Error(`testSignIn: verify answered ${verified.status}: ${await verified.text()}`)
  const { account } = (await verified.json()) as { account: { id: AccountId } }
  const cookie = (verified.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
  return { accountId: account.id, cookie, headers: { ...headers, cookie } }
}

const invitationResult = (c: Context<Env>, status: string) => {
  if (status === 'missing') return c.notFound()
  if (status === 'forbidden') throw new HttpError(403, 'forbidden', 'Only the owner and admins can manage invitations.')
  return c.json({ status }, 200, { 'cache-control': 'no-store' })
}

function createIdentity(platform: Platform): IdentityHandle & ModuleHandle {
  const { db, clock, log, mail } = platform
  const { memberships, invitations, openInvitations, openFor } = invitationService(platform, address => email.safeParse(address).data, personName)
  let connected: ReturnType<typeof invitations> | undefined
  let changes: ReturnType<IdentityHandle['memberships']> | undefined
  const departing: Departure[] = []
  const factoryLost: Parameters<IdentityHandle['onFactoryLost']>[0][] = []
  const departed: Departure = {
    async beforeMembers(tx, workspace, person) {
      for (const hooks of departing) await hooks.beforeMembers?.(tx, workspace, person)
    },
    async beforeLeaving(tx, workspace, person, rehearse) {
      const checks: Array<() => Promise<void>> = []
      for (const hooks of departing) {
        const check = await hooks.beforeLeaving?.(tx, workspace, person, rehearse)
        if (check) checks.push(check)
      }
      if (checks.length) return async () => {
        for (const check of checks) await check()
      }
      return undefined
    },
  }
  async function changeMember(c: Context<Env>, reader: Reader) {
    const person = parseId('acct', c.req.param('person'))
    if (!person || !changes) throw noWorkspace()
    const asked = c.req.method === 'DELETE' ? null : changeBody.parse(await c.req.json())
    const match = c.req.header('if-match')
    const revision = match === undefined ? undefined : Number(/^"([1-9]\d*)"$/.exec(match)?.[1])
    if (revision !== undefined && !Number.isSafeInteger(revision)) throw new HttpError(400, 'invalid_revision', 'Invalid membership revision.')
    const decision = asked === null
      ? await changes.leaveInTransaction(reader, person, revision)
      : await changes.setMembershipInTransaction(reader, person, asked, revision)
    if (decision.kind === 'refused') {
      if (decision.as === 'missing') throw noWorkspace()
      throw new HttpError(403, 'forbidden', 'You cannot change this membership.')
    }
    return c.json({ ok: true })
  }
  const invitationLimit = async (tx: Tx, person: AccountId) => {
    await tx.query("select pg_advisory_xact_lock(hashtextextended('identity:inviter:' || $1, 0))", [person])
    const now = clock.now().getTime()
    const { rows } = await tx.query<{ sent_at: Date }>(
      'select sent_at from identity_invitations where inviter = $1 and sent_at > $2 order by sent_at desc limit 30',
      [person, new Date(now - HOUR)],
    )
    return retryAfter(rows.map(row => row.sent_at), [{ window: HOUR, max: 30 }], now)
  }
  const rules = createSignInRule(platform)
  type CachedSession = SignInMade & { accountId: AccountId; expiresAt: number; extendedAt: number; cachedAt: number }
  const sessionCache = new Map<string, CachedSession>()

  const rememberSession = (key: string, entry: CachedSession) => {
    if (sessionCache.size >= MAX_SESSION_CACHE && !sessionCache.has(key)) sessionCache.clear()
    sessionCache.set(key, entry)
  }

  const forget = (tokenHashes: Buffer[]) => {
    for (const hash of tokenHashes) sessionCache.delete(hash.toString('hex'))
    rules.endConnections(tokenHashes.map(hash => hash.toString('hex')))
  }
  const turnedAway = (key: string) => {
    rules.endConnections([key])
    return unauthenticated()
  }
  const handover = createHandover(platform, rules, forget)

  const fills: ((tx: Tx, accountId: AccountId) => Promise<void>)[] = []

  const dropAccountSessions = (accountId: AccountId) => {
    for (const [key, entry] of sessionCache) {
      if (entry.accountId === accountId) sessionCache.delete(key)
    }
  }

  async function cleanUp(now: Date) {
    await db.query(`delete from identity_sign_ins where id in (select id from identity_sign_ins where created_at < $1 limit 500)`, [new Date(now.getTime() - DAY)])
    await db.query(`delete from identity_confirmations where id in (select id from identity_confirmations where created_at < $1 limit 500)`, [new Date(now.getTime() - DAY)])
    await endExpiredFamilies(db, now)
    await db.query(`delete from identity_handovers where token_hash in (select token_hash from identity_handovers where expires_at <= $1 limit 500)`, [now])
  }

  async function openSignIn(tx: Tx, address: string, signInId: string) {
    await lockEmail(tx, address)
    const opened = await tx.query(
      `update identity_sign_ins own set closed_at = null, closed_reason = null where id = $1 and closed_reason = 'unsent'
       and not exists (select 1 from identity_sign_ins newer where newer.email = own.email and newer.created_at > own.created_at and newer.closed_reason is distinct from 'unsent')`,
      [signInId],
    )
    if (opened.rowCount) await tx.query(`update identity_sign_ins set closed_at = $3, closed_reason = 'replaced' where email = $1 and id <> $2 and closed_at is null`, [address, signInId, clock.now()])
  }

  async function start(c: Context<Env>) {
    await refuseElsewhere(c)
    const { email: address, app, next } = startBody.parse(await c.req.json())
    const goal = handover.goal(app, next)
    const now = clock.now()
    const ip = c.req.header('x-legan-client-ip')?.trim()
    const clientHash = ip ? sha256(`client:${ip}`) : null

    const code = newCode()
    const token = newToken()
    const signInId = newId('signin', now.getTime())

    const wait = await db.tx(async tx => {
      await lockEmail(tx, address)
      if (clientHash) await tx.query(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [`identity:client:${clientHash.toString('hex')}`])
      const hourAgo = new Date(now.getTime() - HOUR)
      const byEmail = await tx.query<{ created_at: Date }>(`select created_at from identity_sign_ins where email = $1 and created_at > $2 order by created_at desc`, [address, hourAgo])
      let seconds = retryAfter(byEmail.rows.map(row => row.created_at), MAIL_LIMITS, now.getTime())
      if (clientHash) {
        const byClient = await tx.query<{ created_at: Date }>(`select created_at from identity_sign_ins where client_hash = $1 and created_at > $2 order by created_at desc`, [clientHash, hourAgo])
        seconds = Math.max(seconds, retryAfter(byClient.rows.map(row => row.created_at), CLIENT_LIMITS, now.getTime()))
      }
      if (seconds > 0) return seconds
      await tx.query(
        `insert into identity_sign_ins (id, email, client_hash, code_hash, token_hash, created_at, expires_at, closed_at, closed_reason, app, next) values ($1, $2, $3, $4, $5, $6, $7, $6, 'unsent', $8, $9)`,
        [signInId, address, clientHash, codeHash(signInId, code), sha256(token), now, new Date(now.getTime() + CODE_TTL), goal?.app ?? null, goal?.next ?? null],
      )
      return 0
    })
    if (wait > 0) {
      log.info('identity.sign_in_limited', { retryAfter: wait, byClient: Boolean(clientHash) })
      const body: ErrorBody = { error: { code: 'auth_rate_limited', message: `Too many sign-in emails. Try again in ${wait} seconds.` } }
      return c.json(body, 429, { 'retry-after': String(wait) })
    }

    try {
      await mail.send({ ...signInMail(address, code, `${c.get('pageOrigin')}/login?mail#token=${token}`), idempotencyKey: signInId })
    } catch (error) {
      log.error('identity.mail_failed', { signInId, error })
      throw new HttpError(503, 'mail_failed', 'We could not send the sign-in email. Try again in a minute.')
    }
    const open = () => db.tx(tx => openSignIn(tx, address, signInId))
    await open().catch((error: unknown) => {
      log.warn('identity.open_repeated', { signInId, reason: reasonOf(error) })
      return open()
    })
    log.info('identity.sign_in_sent', { signInId })
    await cleanUp(now).catch(error => log.error('identity.clean_up_failed', { error }))
    return c.body(null, 204)
  }

  async function refuseElsewhere(c: Context<Env>) {
    const rule = await rules.of(c)
    if (rule === 'nobody') throw new HttpError(503, 'sign_in_unavailable', 'Signing in is not possible right now. Try again in a minute.')
    if (rule !== 'anywhere' && handover.reachedAt(c) !== platform.config.siteOrigin) throw new HttpError(403, 'sign_in_elsewhere', `Sign in at ${new URL(platform.config.siteOrigin).host}.`)
    return rule
  }

  async function openLink(c: Context<Env>) {
    await refuseElsewhere(c)
    const { token } = linkBody.parse(await c.req.json())
    const row = (await db.query<{ email: string }>(`select email from identity_sign_ins where token_hash = $1 and closed_at is null and expires_at > $2`, [sha256(token), clock.now()])).rows[0]
    if (!row) throw invalidCode()
    c.header('cache-control', 'no-store')
    return c.json({ email: row.email })
  }

  async function verify(c: Context<Env>) {
    const rule = await refuseElsewhere(c)
    const held = rule === 'anywhere' ? null : readSessionToken(c)
    const body = verifyBody.parse(await c.req.json())
    const now = clock.now()
    const page = body.pageSecret ?? null
    const outcome = await db.tx(async tx => {
      const byLink = 'token' in body
      const row = (await tx.query<SignInRow>(
        `select * from identity_sign_ins where ${byLink ? 'token_hash' : 'email'} = $1
         and (closed_at is null or (closed_reason = 'used' and page_hash = $2 and closed_at > $3))
         order by closed_at is null, created_at desc limit 1 for update`,
        [byLink ? sha256(body.token) : body.email, page && sha256(page), new Date(now.getTime() - PAGE_REPEATS_MS)],
      )).rows[0]
      if (!row) return { error: 'invalid' as const }
      const isRepeat = row.closed_at !== null
      if (!isRepeat && row.expires_at <= now) return { error: 'invalid' as const }
      if (!byLink) {
        const tried = tryCode(isRepeat ? { ...row, tries: 0 } : row, body.code)
        if (!isRepeat && (tried === 'wrong' || tried === 'last_wrong')) await tx.query(`update identity_sign_ins set tries = $2 where id = $1`, [row.id, row.tries + 1])
        if (tried !== 'right') return { error: !isRepeat && (tried === 'spent' || tried === 'last_wrong') ? ('tries' as const) : ('invalid' as const) }
      }
      const goal = handover.goal(row.app ?? undefined, row.next ?? undefined)
      if (isRepeat) {
        if (!page || !row.session_seed) return { error: 'invalid' as const }
        const token = sessionKey(row.session_seed, page)
        const account = toAccount((await tx.query<AccountRow>(`${accountSelect} where a.email = $1 and exists (select 1 from identity_sessions s where s.account_id = a.id and s.token_hash = $2 and s.expires_at > $3)`, [row.email, sha256(token), now])).rows[0])
        return account ? { account, token, ended: [], signInId: row.id, goal, isRepeat } : { error: 'invalid' as const }
      }
      const seed = page && randomBytes(32)
      await tx.query(`update identity_sign_ins set closed_at = $2, closed_reason = 'used', page_hash = $3, session_seed = $4 where id = $1`, [row.id, now, page && sha256(page), seed])
      await tx.query(`insert into identity_accounts (id, email, created_at) values ($1, $2, $3) on conflict (email) do nothing`, [newId('acct', now.getTime()), row.email, now])
      const account = toAccount((await tx.query<AccountRow>(`${accountSelect} where a.email = $1`, [row.email])).rows[0])
      if (!account) throw new Error('The account was not saved.')
      const ended = held ? await endLinkedSessions(tx, sha256(held), null) : []
      if (rule !== 'anywhere') ended.push(...(await endMarkedFamilies(tx, readEveryFamilyMark(c))))
      const token = await openSession(tx, account.id, now, { signedInAt: now, signedInOrigin: handover.reachedAt(c) }, { browser: browserName(c.req.header('user-agent')) }, page && seed ? sessionKey(seed, page) : newToken())
      return { account, token, ended, signInId: row.id, goal, isRepeat }
    })
    if ('error' in outcome) {
      log.info('identity.verify_refused', { reason: outcome.error, method: 'token' in body ? 'link' : 'code' })
      throw outcome.error === 'tries' ? tooManyTries() : invalidCode()
    }
    forget(outcome.ended)
    setSessionCookie(c, outcome.token)
    if (rule !== 'anywhere') setFamilyTag(c, platform.config.siteOrigin, outcome.token)
    log.info(outcome.isRepeat ? 'identity.sign_in_repeated' : 'identity.signed_in', { accountId: outcome.account.id, signInId: outcome.signInId, method: 'token' in body ? 'link' : 'code' })
    const answer = sessionBody(outcome.account)
    const setup = !answer.workspace && c.req.header('x-legan-page-session') === 'open'
    const signIn = setup && (typeof rule === 'object'
      ? pageSession(familyMark(outcome.token).toString('hex'), sha256(outcome.token))
      : setupSession(sha256(outcome.token)))
    return c.json({ ...answer, ...(outcome.goal && { onward: onward(outcome.goal) }), ...(signIn && { signIn }) })
  }

  async function requireAccount(c: Context<Env>): Promise<AccountId> {
    const token = readSessionToken(c)
    if (!token) throw unauthenticated()
    const now = clock.now()
    const nowMs = now.getTime()
    const hash = sha256(token)
    const key = hash.toString('hex')
    const rule = await rules.of(c)
    const cached = sessionCache.get(key)
    if (cached && nowMs >= cached.cachedAt && nowMs - cached.cachedAt < SESSION_CACHE_MS && nowMs < cached.expiresAt && nowMs - cached.extendedAt < SESSION_EXTEND_AFTER) {
      if (!rules.counts(rule, cached)) throw turnedAway(key)
      return matchPage(c, cached.accountId, platform.config.factoryMembersFor)
    }
    const row = (await db.query<MadeRow & { account_id: AccountId; expires_at: Date; extended_at: Date }>(`select s.account_id, s.expires_at, s.extended_at, ${MADE} from identity_sessions s where s.token_hash = $1 and s.expires_at > $2`, [hash, now])).rows[0]
    if (!row) {
      sessionCache.delete(key)
      throw unauthenticated()
    }
    const made = madeOf(row)
    if (!rules.counts(rule, made)) throw turnedAway(key)
    matchPage(c, row.account_id, platform.config.factoryMembersFor)
    let expiresAt = row.expires_at.getTime()
    let extendedAt = row.extended_at.getTime()
    if (nowMs - extendedAt >= SESSION_EXTEND_AFTER) {
      expiresAt = await extendFamily(db, row.account_id, hash, browserName(c.req.header('user-agent')), now)
      extendedAt = nowMs
      if (rule === 'anywhere') setSessionCookie(c, token)
    }
    rememberSession(key, { ...made, accountId: row.account_id, expiresAt, extendedAt, cachedAt: nowMs })
    return row.account_id
  }

  async function requireReader(c: Context<Env>) {
    return (await readerFor(db, await requireAccount(c), claimOf(c))).reader
  }

  async function workspacesOf(person: AccountId) {
    return (await db.query<Awaited<ReturnType<IdentityHandle['workspacesOf']>>[number]>(
      `select w.account_id as id, w.slug, w.name, m.role, m.factory,
         case when w.account_id = $1 then array(
           select slug from identity_slugs where account_id = $1 and slug <> w.slug order by slug
         ) end as old
       from identity_members m
       join identity_workspaces w on w.account_id = m.account_id
       where m.person_id = $1 and m.role <> 'Guest' order by w.name, w.account_id`,
      [person],
    )).rows
  }

  async function workspaces(c: Context<Env>) {
    const person = await requireAccount(c)
    const entries = (await workspacesOf(person)).map(({ old, factory, ...fields }) => {
      const given = fields.role !== 'Owner' && hasFactory(platform.config.factoryMembersFor, fields.id, { role: fields.role, factory })
      const row = { ...fields, ...(given && { factory: true }) }
      return row.id === person ? { ...row, own: true, oldSlugs: old } : row
    })
    return c.json({ person, workspaces: entries }, 200, { 'cache-control': 'no-store' })
  }

  async function session(c: Context<Env>) {
    const token = readSessionToken(c)
    if (!token) throw unauthenticated()
    const now = clock.now()
    const nowMs = now.getTime()
    const hash = sha256(token)
    const key = hash.toString('hex')
    const claim = claimOf(c)
    const page = c.req.header('x-legan-page-session') === 'open'
    const inbox = page && connected?.enabled() ? connected.sessionInvitations() : null
    const row = (
      await db.query<AccountRow & MadeRow & Place & { expires_at: Date; extended_at: Date; alone?: boolean; invited?: boolean }>(
        `select a.id, a.email, ${PLACE}, s.expires_at, s.extended_at, ${MADE}${page ? `, (w.account_id is null or ${IS_SOLE}) as alone` : ''}${inbox ? `, exists (select 1 ${inbox.sql}) as invited` : ''}
         from identity_sessions s
         join identity_accounts a on a.id = s.account_id
         ${JOIN_PLACE}
         where s.token_hash = $1 and s.expires_at > $3`,
        [hash, claim.name, now, ...(inbox?.args ?? [])],
      )
    ).rows[0]
    if (!row) {
      sessionCache.delete(key)
      throw unauthenticated()
    }
    const made = madeOf(row)
    const rule = await rules.of(c)
    if (!rules.counts(rule, made)) throw turnedAway(key)
    matchPage(c, row.id, platform.config.factoryMembersFor)
    const reader = readerAt(row.id, claim, row, true)
    let expiresAt = row.expires_at.getTime()
    let extendedAt = row.extended_at.getTime()
    if (nowMs - extendedAt >= SESSION_EXTEND_AFTER) {
      expiresAt = await extendFamily(db, row.id, hash, browserName(c.req.header('user-agent')), now)
      extendedAt = nowMs
      if (rule === 'anywhere') setSessionCookie(c, token)
    }
    rememberSession(key, { ...made, accountId: row.id, expiresAt, extendedAt, cachedAt: nowMs })
    const account = toAccount(row)
    if (!account) throw unauthenticated()
    startCountAgain(c)
    const invites = connected && openFor(reader.workspace) && (row.role === 'Owner' || row.role === 'Admin')
    const factory = row.role !== 'Owner' && hasFactory(platform.config.factoryMembersFor, reader.workspace, { role: row.role, factory: row.factory === true })
    const factoryMembers = !!row.role && row.role !== 'Guest' && factoryOpenFor(platform.config.factoryMembersFor, reader.workspace)
    const answer = { ...sessionBody(account), ...(invites && { invites: true }), ...(factory && { factory: true }), ...(factoryMembers && { factoryMembers: true }), ...(!platform.config.office.on(reader.workspace) && { officeClosed: true }) }
    if (!page) return c.json(answer)
    const signIn = typeof rule === 'object' ? pageSession(made.mark, hash) : !answer.workspace && setupSession(hash)
    return c.json({ ...answer, alone: row.alone === true, ...(row.invited && { invited: true }), ...(signIn && { signIn }) })
  }

  async function createWorkspace(c: Context<Env>) {
    const accountId = await requireAccount(c)
    const body = createWorkspaceBody.parse(await c.req.json())
    const now = clock.now()
    type Created = { workspace: Workspace; created: boolean } | { refusal: SlugRefusal | WorkspaceRefusal }
    const outcome = await db.tx(async (tx): Promise<Created> => {
      const existing = await lockWorkspace(tx, accountId)
      if (existing) {
        const repeat = existing.name === body.name && (body.slug === undefined || body.slug === existing.slug)
        return repeat ? { workspace: existing, created: false } : { refusal: { status: 409, code: 'workspace_exists' } }
      }
      const address = (await tx.query<{ email: string }>(`select email from identity_accounts where id = $1`, [accountId])).rows[0]?.email ?? ''
      const slug = body.slug ?? slugFromName(body.name, address)
      const refusal = await claimSlug(tx, accountId, slug, now)
      if (refusal) return { refusal }
      await tx.query(`insert into identity_workspaces (account_id, slug, name, created_at, updated_at) values ($1, $2, $3, $4, $4)`, [accountId, slug, body.name, now])
      await tx.query(`insert into identity_members (account_id, person_id, role) values ($1, $1, 'Owner')`, [accountId])
      for (const fill of fills) await fill(tx, accountId)
      return { workspace: { slug, name: body.name }, created: true }
    })
    if ('refusal' in outcome) {
      log.info('identity.workspace_refused', { accountId, reason: outcome.refusal.code })
      return refuse(c, outcome.refusal)
    }
    if (outcome.created) {
      dropAccountSessions(accountId)
      log.info('identity.workspace_created', { accountId })
    }
    const account = await accountById(accountId)
    if (!account) throw unauthenticated()
    return c.json(sessionBody(account), outcome.created ? 201 : 200)
  }

  async function changeWorkspace(c: Context<Env>) {
    const person = await requireAccount(c)
    const claim = claimOf(c)
    const { workspace: accountId } = (await readerFor(db, person, claim)).reader
    const body = changeWorkspaceBody.parse(await c.req.json())
    const now = clock.now()
    const refusal = await db.tx(async (tx): Promise<SlugRefusal | WorkspaceRefusal | null> => {
      const existing = await lockWorkspace(tx, accountId)
      const { role } = await readerFor(tx, person, claim)
      if (!existing) return { status: 409, code: 'workspace_missing' }
      if (role !== 'Owner') throw new HttpError(403, 'forbidden', 'Only the Owner can change this workspace.')
      const slug = body.slug ?? existing.slug
      if (slug !== existing.slug) {
        const refused = await claimSlug(tx, accountId, slug, now)
        if (refused) return refused
      }
      await tx.query(`update identity_workspaces set slug = $2, name = $3, updated_at = $4 where account_id = $1`, [accountId, slug, body.name ?? existing.name, now])
      return null
    })
    if (refusal) {
      log.info('identity.workspace_refused', { accountId, reason: refusal.code })
      return refuse(c, refusal)
    }
    dropAccountSessions(accountId)
    log.info('identity.workspace_changed', { accountId, slug: body.slug !== undefined, name: body.name !== undefined })
    const account = await accountById(person, accountId)
    if (!account) throw unauthenticated()
    return c.json(sessionBody(account))
  }

  async function signOut(c: Context<Env>) {
    const token = readSessionToken(c)
    const named = c.req.header(PAGE_ACCOUNT_HEADER)
    const page = c.req.header('x-legan-page-session')
    const rule = await rules.of(c)
    if (page !== undefined && !token) throw unauthenticated()
    if (token) {
      const hash = sha256(token)
      const ended = await db.tx(async tx => {
        const held = (await tx.query<MadeRow & { account_id: AccountId }>(`select s.account_id, ${MADE} from identity_sessions s where s.token_hash = $1`, [hash])).rows[0]
        if (page !== undefined) {
          if (!held) throw unauthenticated()
          await lockSessions(tx, held.account_id)
          const current = (await tx.query<MadeRow>(`select ${MADE} from identity_sessions s where s.token_hash = $1 and s.expires_at > $2`, [hash, clock.now()])).rows[0]
          if (!current) throw unauthenticated()
          if (named !== held.account_id) throw new HttpError(409, 'another_account', 'Someone else is signed in here now, so nobody was signed out.')
          const made = madeOf(current)
          const signIn = typeof rule === 'object' ? pageSession(made.mark, hash) : setupSession(hash)
          if (!rules.counts(rule, made) || page !== signIn) throw new HttpError(412, 'another_sign_in', 'Reload the page, then log out.')
        }
        const linked = await endLinkedSessions(tx, hash, named ?? null)
        if (!linked.length || !held || typeof rule !== 'object' || !rules.counts(rule, madeOf(held))) return linked
        return [...linked, ...(await endUncounted(tx, held.account_id, platform.config.siteOrigin, rule.since))]
      })
      if (!ended.length && named !== undefined && (await db.query(`select 1 from identity_sessions where token_hash = $1 and expires_at > $2`, [hash, clock.now()])).rowCount) {
        throw new HttpError(409, 'another_account', 'Someone else is signed in here now, so nobody was signed out.')
      }
      forget([hash, ...ended])
      if (page !== undefined) return c.body(null, 204)
    }
    if (named !== undefined && typeof rule === 'object' && rule.family && (await isFamilyOfAnother(db, rule.family, named, clock.now()))) {
      dropSessionCookie(c)
      return c.body(null, 204)
    }
    if (typeof rule === 'object') setNobody(c, platform.config.siteOrigin)
    clearSession(c, clock.now())
    return c.body(null, 204)
  }

  async function signedInAs(c: Context<Env>): Promise<{ accountId: AccountId; hash: Buffer }> {
    const accountId = await requireAccount(c)
    const token = readSessionToken(c)
    if (!token) throw unauthenticated()
    return { accountId, hash: sha256(token) }
  }

  const confirmation = createConfirm(platform, signedInAs)

  async function listSessions(c: Context<Env>) {
    const { accountId, hash } = await signedInAs(c)
    const rule = await rules.of(c)
    c.header('cache-control', 'no-store')
    return c.json({ sessions: await signInEntries(db, accountId, hash, clock.now(), made => rules.stands(rule, made)) })
  }

  async function endSession(c: Context<Env>) {
    const { accountId, hash } = await signedInAs(c)
    const ended = await db.tx(tx => endEntry(tx, accountId, hash, c.req.param('id') ?? ''))
    if (ended === 'missing') throw new HttpError(404, 'not_found', 'That session has already ended.')
    if (ended === 'current') throw new HttpError(409, 'current_session', 'This is the session you are using. Log out to end it.')
    forget(ended)
    log.info('identity.session_ended', { accountId })
    return c.body(null, 204)
  }

  async function endOthers(c: Context<Env>) {
    const { accountId, hash } = await signedInAs(c)
    const ended = await db.tx(tx => endOtherSessions(tx, accountId, hash))
    forget(ended)
    log.info('identity.other_sessions_ended', { accountId, ended: ended.length })
    return c.body(null, 204)
  }

  type AccountRow = { id: AccountId; email: string; slug: string | null; name: string | null }
  const forgetPages = () => db.query(`update identity_sign_ins set page_hash = null, session_seed = null where page_hash is not null and closed_at <= $1`, [new Date(clock.now().getTime() - PAGE_REPEATS_MS)])
    .catch((error: unknown) => log.warn('identity.forget_pages_failed', { reason: reasonOf(error) }))
  platform.every(PAGE_FORGET_EVERY_MS, forgetPages)

  const accountSelect = `select a.id, a.email, w.slug, w.name from identity_accounts a left join identity_workspaces w on w.account_id = a.id`
  const toAccount = (row: AccountRow | undefined): Account | null =>
    row ? { id: row.id, email: row.email, workspace: row.slug !== null && row.name !== null ? { slug: row.slug, name: row.name } : null } : null

  async function accountById(accountId: AccountId, workspace = accountId): Promise<Account | null> {
    return toAccount((await db.query<AccountRow>(`select a.id, a.email, w.slug, w.name from identity_accounts a left join identity_workspaces w on w.account_id = $2 where a.id = $1`, [accountId, workspace])).rows[0])
  }

  async function accountWithEmail(address: string, q: Queryable = db): Promise<Account | null> {
    const parsed = email.safeParse(address)
    if (!parsed.success) return null
    return toAccount((await q.query<AccountRow>(`${accountSelect} where a.email = $1`, [parsed.data])).rows[0])
  }

  return {
    erase: {
      ...eraseLeaving(db, () => changes),
      async close(accountId) {
        await db.query(`delete from identity_sign_ins where email = (select email from identity_accounts where id = $1)`, [accountId])
        await db.query(`delete from identity_sessions where account_id = $1`, [accountId])
      },
      signIn: 'select id as account_id, email as address from identity_accounts',
      lockFirst: ["select pg_advisory_xact_lock(hashtextextended('identity:erasing:' || (select id from erasing), 0))"],
      empties: [
        { table: 'identity_invitations', where: 'inviter = (select id from erasing) and ended_at is not null', set: { inviter: null } },
        {
          table: 'identity_invitations', where: 'inviter = (select id from erasing) and ended_at is null and expires_at <= (select as_of from erasing)',
          set: { inviter: null, state: 'expired', ended_at: { from: 'expires_at' } },
        },
      ],
      personal: {
        identity_invitations: { person: 'inviter', when: 'ended_at is null and expires_at > (select as_of from erasing)', recipient: 'email' },
        identity_members: { person: 'person_id' },
        identity_reader_revisions: { person: 'person_id' },
      },
      rows: {
        identity_accounts: 'id = (select id from erasing)',
        identity_sign_ins: 'email = (select email from identity_accounts where id = (select id from erasing))',
      },
      keeps: { identity_switches: 'the times at which sign-in moved to one address' },
    },
    requireAccount,
    confirmedLately: confirmation.lately,
    workspacesOf,
    async hasAutomaticName(q, person, name) {
      const [account] = (await q.query<{ email: string }>('select email from identity_accounts where id = $1', [person])).rows
      return !!account && automaticName(name, account.email)
    },
    async isShared(tx, accountId) {
      return !(await tx.query('select 1 from identity_accounts a left join identity_workspaces w on w.account_id = a.id where a.id = $1 and w.shared_at is null', [accountId])).rowCount
    },
    requireReader,
    canBeSeen: text => VISIBLE.test(text),
    async opensOwn(q, { workspace, person }) {
      return isOpen(person, workspace, await placeOf(q, person, workspace))
    },
    async isReaderIn(tx, { workspace, person }, options) {
      if (options?.held) await tx.query('select 1 from identity_members where account_id = $1 and person_id = $2 for share', [workspace, person])
      return isOpen(person, workspace, await placeOf(tx, person, workspace))
    },
    async membershipIn(tx, { workspace, person }, options) {
      const { rows } = await tx.query<Omit<Membership, 'factory'> & { granted: boolean }>(
        `select m.role, m.factory as granted, coalesce(r.revision::text, '0') as "rightsRevision", ${IS_SOLE} as sole
         from (select account_id, person_id, role, factory from identity_members
               where account_id = $1 and person_id = $2 ${options?.forUpload ? 'for key share' : ''}) m
         left join identity_reader_revisions r on r.account_id = m.account_id and r.person_id = m.person_id
         union all
         select 'Owner', false, '0', true from identity_accounts a
         where a.id = $1 and a.id = $2 and not exists (
           select 1 from identity_workspaces where account_id = a.id
         )`,
        [workspace, person],
      )
      const [row] = rows
      if (!row) return null
      const { granted, ...membership } = row
      return { ...membership, factory: hasFactory(platform.config.factoryMembersFor, workspace, { role: membership.role, factory: granted }) }
    },
    async workspaceToStore(tx, workspace) {
      if (!await tryEraseLock(tx, workspace)) return 'erased'
      const { rows: [owner] } = await tx.query<{ workspace: AccountId | null }>(
        'select w.account_id as workspace from identity_accounts a left join identity_workspaces w on w.account_id = a.id where a.id = $1',
        [workspace],
      )
      return owner ? owner.workspace : 'erased'
    },
    async membersIn(tx, workspace) {
      return (await tx.query<{ person: AccountId; role: Membership['role']; sole: boolean }>(`select m.person_id as person, m.role, ${IS_SOLE} as sole from identity_members m where m.account_id = $1 order by m.person_id`, [workspace])).rows
    },
    holdAccount,
    advanceReaders,
    departures: hooks => void departing.push(hooks),
    onFactoryLost: handler => void factoryLost.push(handler),
    memberships(effects) {
      changes = memberships({
        ...departed, ...effects,
        async factoryLost(tx, reader) {
          for (const handler of factoryLost) await handler(tx, reader)
        },
      })
      return changes
    },
    invitations(effects, name, confirm) {
      if (connected) throw new Error('Invitations are already connected.')
      connected = invitations(effects, name, confirm)
      return connected
    },
    connection: rules.connection,
    testSignIn,
    account: id => accountById(id),
    accountByEmail: accountWithEmail,
    openAgents({ workspace, person }, q = db) {
      return platform.config.openAgents(workspace, async since => {
        const result = await q.query(
          `select 1 from identity_workspaces w join identity_accounts a on a.id = $2
           where w.account_id = $1 and w.created_at >= $3 and a.created_at >= $3`,
          [workspace, person, since],
        )
        return result.rows.length === 1
      })
    },
    agentClosed: agent => ({ reason: 'agent_not_open', text: `${nameOf(agent)} isn’t open to you yet. Choose another agent.` }),
    onWorkspaceCreated: fill => void fills.push(fill),
    async accountIds({ after = null, limit }) {
      const { rows } = await db.query<{ id: AccountId }>('select account_id as id from identity_workspaces where $1::text is null or account_id > $1 order by account_id limit $2', [after, limit])
      return rows.map(row => row.id)
    },
    routes(app) {
      for (const path of ['/auth/session', '/auth/workspaces', '/auth/workspace', '/auth/invitations', '/auth/invitations/:id', '/members/invitations', '/members/invitations/:id', '/members/:person']) {
        app.use(path, async (c, next) => {
          await next()
          c.header('cache-control', 'no-store')
        })
      }
      app.post('/auth/start', c => start(c))
      app.post('/auth/link', c => openLink(c))
      app.post('/auth/verify', c => verify(c))
      app.post('/auth/sign-out', c => signOut(c))
      app.get('/auth/session', c => session(c))
      app.get('/auth/workspaces', c => workspaces(c))
      app.get('/auth/sessions', c => listSessions(c))
      app.delete('/auth/sessions', c => endOthers(c))
      app.delete('/auth/sessions/:id', c => endSession(c))
      app.post('/auth/workspace', c => createWorkspace(c))
      app.patch('/auth/workspace', c => changeWorkspace(c))
      app.get('/members/invitations', async c => {
        const reader = await this.requireReader(c)
        return c.json({ invitations: await openInvitations(reader) }, 200, { 'cache-control': 'no-store' })
      })
      app.post('/members/invitations', async c => {
        if (!connected?.enabled()) return c.notFound()
        if (!readSessionToken(c)) throw unauthenticated()
        const { address, role, name, factory } = sendBody.parse(await c.req.json())
        const reader = await this.requireReader(c)
        const result = await connected.send(reader, address, role, invitationLimit, name, factory)
        if (typeof result === 'string') return invitationResult(c, result)
        const wait = result.retryAfter
        const amount = wait < 60 ? wait : Math.ceil(wait / 60)
        const unit = wait < 60 ? 'second' : 'minute'
        const message = `Too many invitations. Try again in ${amount} ${unit}${amount === 1 ? '' : 's'}.`
        return c.json({ error: { code: 'auth_rate_limited', message, retryAfter: wait } }, 429, { 'retry-after': String(wait) })
      })
      app.delete('/members/invitations/:id', async c => {
        if (!connected) return c.notFound()
        return invitationResult(c, await connected.withdraw(await this.requireReader(c), c.req.param('id')))
      })
      app.get('/auth/invitations', async c => {
        if (!connected?.enabled()) return c.notFound()
        return c.json(await connected.forPerson(await requireAccount(c)), 200, { 'cache-control': 'no-store' })
      })
      app.post('/auth/invitations/:id', async c => {
        if (!connected?.enabled()) return c.notFound()
        const person = await requireAccount(c)
        const { accept, name } = answerBody.parse(await c.req.json())
        const outcome = await connected.respond(person, c.req.param('id'), accept, name)
        return typeof outcome === 'string' ? invitationResult(c, outcome) : c.json(outcome, 200, { 'cache-control': 'no-store' })
      })
      app.delete('/members/:person', async c => changeMember(c, await this.requireReader(c)))
      app.patch('/members/:person', async c => changeMember(c, await this.requireReader(c)))
      confirmation.routes(app)
      handover.routes(app)
    },
  }
}

export const identity: Module<IdentityHandle> = {
  name: 'identity',
  migrations: new URL('./migrations/', import.meta.url),
  start: platform => createIdentity(platform),
}
