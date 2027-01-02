import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { HttpError, newId, type AccountId, type Id, type Platform, type Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import { accessHolds, codeTurn, GRACE_MS, refreshTurn } from './turns.ts'

export const LEVELS = ['read', 'suggest', 'act', 'full'] as const
export type Level = (typeof LEVELS)[number]

export type Grant = {
  factory?: true
  id: Id<'grant'>
  workspace: AccountId
  person: AccountId
  agent: string
  level: Level
  projects: 'all' | readonly string[]
  repositories: 'all' | readonly string[]
}

export type Reader = Pick<Grant, 'workspace' | 'person'>
export type Choice = Pick<Grant, 'level' | 'projects' | 'repositories'>
type Asked = { clientId: string; agent: string; redirectUri: string; resource: string; level: Level; state: string | null }
type AskRow = { client_id: string; agent: string; redirect_uri: string; resource: string; challenge: Buffer; level: Level; state: string | null; expires_at: Date; answered_at: Date | null }
export type GrantRow = {
  id: Grant['id']
  account_id: AccountId
  person_id: AccountId
  client_id: string
  agent: string
  resource: string
  level: Level
  projects: string[] | null
  repositories: string[] | null
  generation: number
  ended_at: Date | null
}

export type Issued = { access: string; refresh: string; level: Level }

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const ASK_MS = 30 * MINUTE
const CODE_MS = MINUTE
export const ACCESS_MS: number = HOUR
const REFRESH_MS = 60 * DAY
const FORGET_CODES_MS = DAY
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/
export const GRANT = 'g.id, g.account_id, g.person_id, g.client_id, g.agent, g.resource, g.level, g.projects, g.repositories, g.generation, g.ended_at'

const newSecret = (): string => randomBytes(32).toString('base64url')
const sha256 = (value: string): Buffer => createHash('sha256').update(value).digest()
const after = (now: Date, ms: number): Date => new Date(now.getTime() + ms)
export const listed = (places: Grant['projects']): readonly string[] | null => (places === 'all' ? null : places)

export const grantOf = (row: GrantRow): Grant => ({
  id: row.id,
  workspace: row.account_id,
  person: row.person_id,
  agent: row.agent,
  level: row.level,
  projects: row.projects ?? 'all',
  repositories: row.repositories ?? 'all',
})

export async function readGrant(tx: Tx, id: string, lock: '' | 'for no key update' = ''): Promise<GrantRow | null> {
  const { rows } = await tx.query<GrantRow>(`select ${GRANT} from grants_grants g where g.id = $1 ${lock}`, [id])
  return rows[0] ?? null
}

export const lockGrant = (tx: Tx, id: string): Promise<GrantRow | null> => readGrant(tx, id, 'for no key update')

export async function endGrant(tx: Tx, id: string, now: Date): Promise<void> {
  await tx.query('update grants_grants set ended_at = $2 where id = $1 and ended_at is null', [id, now])
  await tx.query('delete from grants_tokens where grant_id = $1', [id])
}

async function issue(tx: Tx, grant: GrantRow, generation: number, now: Date): Promise<Issued> {
  const [access, refresh] = [newSecret(), newSecret()]
  await tx.query(
    `insert into grants_tokens (token_hash, grant_id, account_id, kind, generation, expires_at)
     values ($1, $3, $4, 'access', $5, $6), ($2, $3, $4, 'refresh', $5, $7)`,
    [sha256(access), sha256(refresh), grant.id, grant.account_id, generation, after(now, ACCESS_MS), after(now, REFRESH_MS)],
  )
  return { access, refresh, level: grant.level }
}

export type Store = {
  ask(asked: Asked, challenge: string): Promise<string>
  openAsk(id: string, reader: Reader): Promise<(Asked & { answered: boolean }) | null>
  answerAsk(id: string, reader: Reader, choice: Choice | null): Promise<{ redirectUri: string; state: string | null; code: string | null } | 'answered' | 'not_member' | null>
  exchange(given: { code: string; verifier: string; clientId: string; redirectUri: string | undefined }, resource: string): Promise<Issued | null>
  refresh(given: { token: string; clientId: string }, resource: string): Promise<Issued | null>
  byAccess(token: string, resource: string): Promise<Grant | null>
  revoke(token: string): Promise<void>
  sweep(): Promise<void>
}

export function createStore({ db, clock, log }: Pick<Platform, 'db' | 'clock' | 'log'>, identity: Pick<IdentityHandle, 'workspaceToStore' | 'isReaderIn'>): Store {
  return {
    async ask({ clientId, agent, redirectUri, resource, level, state }, challenge) {
      if (!CHALLENGE.test(challenge)) throw new HttpError(400, 'invalid_request', 'The code challenge must be 43 letters, digits, - or _.')
      const [id, now] = [newSecret(), clock.now()]
      await db.query(
        `insert into grants_asks (ask_hash, client_id, agent, redirect_uri, resource, challenge, level, state, created_at, expires_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [sha256(id), clientId, agent, redirectUri, resource, Buffer.from(challenge, 'base64url'), level, state, now, after(now, ASK_MS)],
      )
      return id
    },

    async openAsk(id, { workspace, person }) {
      const { rows: [row] } = await db.query<AskRow>(
        `update grants_asks set account_id = $2, person_id = $3
         where ask_hash = $1 and expires_at > $4 and (person_id is null or person_id = $3)
         returning client_id, agent, redirect_uri, resource, level, state, answered_at`,
        [sha256(id), workspace, person, clock.now()],
      )
      return row ? { clientId: row.client_id, agent: row.agent, redirectUri: row.redirect_uri, resource: row.resource, level: row.level, state: row.state, answered: row.answered_at !== null } : null
    },

    answerAsk(id, { workspace, person }, choice) {
      return db.tx(async tx => {
        const { rows: [ask] } = await tx.query<AskRow>(
          `select client_id, agent, redirect_uri, resource, challenge, state, expires_at, answered_at from grants_asks
           where ask_hash = $1 and person_id = $2 for update`,
          [sha256(id), person],
        )
        const now = clock.now()
        if (!ask || ask.expires_at <= now) return null
        if (ask.answered_at) return 'answered'
        if (choice) {
          for (const account of new Set([workspace, person])) if ((await identity.workspaceToStore(tx, account)) === 'erased') return null
          if (!(await identity.isReaderIn(tx, { workspace, person }, { held: true }))) return 'not_member'
        }
        await tx.query('update grants_asks set answered_at = $2 where ask_hash = $1', [sha256(id), now])
        const back = { redirectUri: ask.redirect_uri, state: ask.state }
        if (!choice) return { ...back, code: null }
        const [grant, code] = [newId('grant', now.getTime()), newSecret()]
        await tx.query(
          `insert into grants_grants (id, account_id, person_id, client_id, agent, resource, level, projects, repositories, created_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [grant, workspace, person, ask.client_id, ask.agent, ask.resource, choice.level, listed(choice.projects), listed(choice.repositories), now],
        )
        await tx.query(
          'insert into grants_codes (code_hash, grant_id, account_id, redirect_uri, challenge, expires_at) values ($1, $2, $3, $4, $5, $6)',
          [sha256(code), grant, workspace, ask.redirect_uri, ask.challenge, after(now, CODE_MS)],
        )
        return { ...back, code }
      })
    },

    exchange(given, resource) {
      return db.tx(async tx => {
        const { rows: [code] } = await tx.query<{ grant_id: string; redirect_uri: string; challenge: Buffer; expires_at: Date }>(
          'select grant_id, redirect_uri, challenge, expires_at from grants_codes where code_hash = $1',
          [sha256(given.code)],
        )
        const grant = code && (await lockGrant(tx, code.grant_id))
        if (!grant || grant.client_id !== given.clientId || grant.resource !== resource) return null
        if (given.redirectUri !== undefined && given.redirectUri !== code.redirect_uri) return null
        if (!VERIFIER.test(given.verifier) || !timingSafeEqual(sha256(given.verifier), code.challenge)) return null
        const now = clock.now()
        const turn = codeTurn({ generation: grant.generation, endedAt: grant.ended_at }, code.expires_at <= now)
        if (turn === 'end') {
          await endGrant(tx, grant.id, now)
          log.warn('grants.code_used_again', { grant: grant.id })
        }
        if (turn !== 'connect') return null
        await tx.query('update grants_grants set generation = 1, connected_at = $2 where id = $1', [grant.id, now])
        return issue(tx, grant, 1, now)
      })
    },

    refresh(given, resource) {
      return db.tx(async tx => {
        const { rows: [found] } = await tx.query<{ grant_id: string }>("select grant_id from grants_tokens where token_hash = $1 and kind = 'refresh'", [sha256(given.token)])
        const grant = found && (await lockGrant(tx, found.grant_id))
        if (!grant || grant.client_id !== given.clientId || grant.resource !== resource) return null
        const { rows: [token] } = await tx.query<{ expires_at: Date; replaced_at: Date | null }>('select expires_at, replaced_at from grants_tokens where token_hash = $1', [sha256(given.token)])
        const now = clock.now()
        if (!token || token.expires_at <= now) return null
        const turn = refreshTurn({ replacedAt: token.replaced_at, endedAt: grant.ended_at }, now)
        if (turn === 'end') {
          await endGrant(tx, grant.id, now)
          log.warn('grants.refresh_used_again', { grant: grant.id })
        }
        if (turn === 'end' || turn === 'refuse') return null
        if (turn === 'again') return issue(tx, grant, grant.generation, now)
        await tx.query('update grants_tokens set replaced_at = $3 where grant_id = $1 and generation = $2', [grant.id, grant.generation, now])
        await tx.query('update grants_grants set generation = $2, rotated_at = $3 where id = $1', [grant.id, grant.generation + 1, now])
        return issue(tx, grant, grant.generation + 1, now)
      })
    },

    async byAccess(token, resource) {
      const now = clock.now()
      const { rows: [row] } = await db.query<GrantRow & { replaced_at: Date | null }>(
        `select ${GRANT}, t.replaced_at from grants_tokens t join grants_grants g on g.id = t.grant_id
         where t.token_hash = $1 and t.kind = 'access' and t.expires_at > $2 and g.resource = $3`,
        [sha256(token), now, resource],
      )
      return row && accessHolds({ replacedAt: row.replaced_at, endedAt: row.ended_at }, now) ? grantOf(row) : null
    },

    revoke(token) {
      return db.tx(async tx => {
        const { rows: [found] } = await tx.query<{ grant_id: string }>('select grant_id from grants_tokens where token_hash = $1', [sha256(token)])
        if (found && (await lockGrant(tx, found.grant_id))) await endGrant(tx, found.grant_id, clock.now())
      })
    },

    async sweep() {
      const now = clock.now()
      await db.query('delete from grants_asks where ask_hash in (select ask_hash from grants_asks where expires_at <= $1 for update skip locked)', [now])
      await db.query('delete from grants_grants where id in (select id from grants_grants where connected_at is null and created_at <= $1 for update skip locked)', [after(now, -CODE_MS)])
      await db.query('delete from grants_tokens where token_hash in (select token_hash from grants_tokens where expires_at <= $1 for update skip locked)', [now])
      await db.query(
        `update grants_grants set ended_at = $1 where id in (
           select id from grants_grants where ended_at is null and connected_at is not null and coalesce(rotated_at, connected_at) <= $2 for no key update skip locked)`,
        [now, after(now, -REFRESH_MS - GRACE_MS)],
      )
      await db.query(
        `delete from grants_codes where code_hash in (
           select c.code_hash from grants_codes c join grants_grants g on g.id = c.grant_id where g.ended_at <= $1 for update skip locked)`,
        [after(now, -FORGET_CODES_MS)],
      )
    },
  }
}
