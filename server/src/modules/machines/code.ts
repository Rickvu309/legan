import { createHash, randomBytes } from 'node:crypto'
import type { Context } from 'hono'
import { z } from 'zod'
import type { Computer, WorkFailure } from '../../../../shared/index.ts'
import { HttpError, newId, type AccountId, type Env, type MachineId, type RunId, type Tx } from '../../platform/index.ts'
import { howItUpdates } from '../../platform/updates/updates.ts'
import { mayUseComputerSql } from './audience.ts'
import { privatePersonSql } from './management.ts'
import { LEGAN } from './availability.ts'
import { PERSONAL_PLAN } from './credential.ts'
import { freshness } from './freshness.ts'
import { CODE_FROM, isBehind, UNFINISHED_CODE_FROM, waitsForCommand } from './install.ts'
import type { Part, PartContext } from './parts.ts'

const OPEN_WITHIN_MS = 10 * 60_000
const START_WITHIN_MS = 60_000
const MOST_PER_RUN = 5
const KEEP_MS = 24 * 60 * 60_000

type Refusal = { reason: WorkFailure; error: string }
export type CodeRequest = { run: RunId; owner: AccountId; person: AccountId; caller: MachineId; holder: MachineId; repository: string; commit: string }
export type CodeSource = { machine: MachineId; address: string; grant: string }
type MayPassCode = (tx: Tx, workspace: AccountId, run: RunId, credentialOn?: MachineId) => Promise<Refusal | null>
export type CodeGrants = {
  mayPassCode(ask: MayPassCode): void
  issue(tx: Tx, request: CodeRequest): Promise<{ code: CodeSource } | Refusal>
  unfinishedWay(tx: Tx, who: Pick<CodeRequest, 'owner' | 'person' | 'caller' | 'holder'>): Promise<Refusal | null>
  end(tx: Tx, run: RunId): Promise<void>
  keeps(tx: Tx, who: { owner: AccountId; person: AccountId; machine: MachineId }): Promise<Refusal | null>
}

type Parties = { account_id: AccountId; person_id: AccountId; caller_id: MachineId; holder_id: MachineId }
type CodeRow = Parties & {
  id: string
  run_id: RunId
  repository: string
  commit_hash: string
  proof: string
  issued_at: Date
  opened_at: Date | null
  caller_address: string | null
  session: string | null
  redeemed_at: Date | null
  ended_at: Date | null
}
type Side = { id: MachineId; owner: AccountId; name: string; revoked: boolean; paused: boolean; last_seen_at: Date | null; address: string | null; runner_version: string | null; not_taken: Computer['notTaken'] | null }

const grant = z.string().regex(/^lgg_[A-Za-z0-9_-]{43}$/)
const address = z.string().max(45).regex(/^[0-9a-f.:]+$/i)
const hash = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)
const openBody = z.object({ grant, address, repository: z.string().max(200), commit: hash })
const redeemBody = z.object({ grant, address, session: z.uuid() })

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const secret = () => randomBytes(32).toString('base64url')
const byToken = async (tx: Tx, token: string) => (await tx.query<CodeRow>('select * from machines_code_grants where token_hash = $1 for update', [sha256(token)])).rows[0] ?? null
const refusal = (reason: WorkFailure, error: string): Refusal => ({ reason, error })
const unknown = () => refusal('grant_refused', 'Legan gave no permission to get this code.')
const used = () => refusal('grant_refused', 'This permission to get the code was used already, or the build has ended.')
const late = () => refusal('grant_refused', 'The permission to get this code ran out.')

const sideRefusal = ({ name, revoked, paused, runner_version: version, not_taken: notTaken }: Side, from = CODE_FROM): Refusal | null => {
  if (revoked) return refusal('machine_revoked', `${name} was removed from Legan.`)
  if (paused) return refusal('machine_paused', `${name} is paused in Legan.`)
  if (isBehind(version, from)) return refusal('runner_outdated', `Legan on ${name} is too old to pass on the code of a build. ${howItUpdates('idle_or_there', waitsForCommand(version, notTaken))}`)
  return null
}

export function createCodeGrants({ platform, requireMachine, mayBuild }: PartContext): { part: Part; code: CodeGrants } {
  const { db, clock } = platform
  let mayPassCode: MayPassCode | undefined
  const since = (at: Date) => clock.now().getTime() - at.getTime()

  async function standing(tx: Tx, { account_id: owner, person_id: person, caller_id: callerId, holder_id: holderId }: Parties, from = CODE_FROM): Promise<{ refusal: Refusal } | { refusal: null; caller: Side; holder: Side; address: string }> {
    const closed = await mayBuild(tx, owner)
    if (closed) return { refusal: closed }
    const { rows } = await tx.query<Side>(
      `select id, ${privatePersonSql('c')} as owner, name, revoked_at is not null as revoked, paused_at is not null as paused, last_seen_at, proxy->>'address' as address, runner_version, not_taken
       from machines_computers c where account_id = $1 and id = any($2) and ${mayUseComputerSql('c', '$3')}`,
      [owner, [callerId, holderId], person],
    )
    const caller = rows.find(({ id }) => id === callerId)
    const holder = rows.find(({ id }) => id === holderId)
    if (!caller || !holder || caller === holder) return { refusal: unknown() }
    const problem = sideRefusal({ ...caller, paused: false }, from) ?? sideRefusal(holder, from)
    if (problem) return { refusal: problem }
    if (freshness(holder.last_seen_at, clock.now()).status !== 'online') return { refusal: refusal('machine_offline', `${holder.name} is offline.`) }
    if (!holder.address) return { refusal: refusal('proxy_off', `The proxy is off on ${holder.name}. To turn it on, run ${LEGAN} proxy on there.`) }
    return { refusal: null, caller, holder, address: holder.address }
  }

  const runRefusal = (tx: Tx, row: Parties & { run_id: RunId }, caller: Side | null, issue = false) => {
    const credentialOn = caller && row.person_id !== caller.owner ? caller.id : undefined
    if (mayPassCode && (credentialOn || (!issue && row.person_id !== row.account_id))) return mayPassCode(tx, row.account_id, row.run_id, credentialOn)
    return credentialOn ? unknown() : null
  }

  async function checkRun(tx: Tx, row: CodeRow, caller: Side | null): Promise<Refusal | null> {
    const closed = await runRefusal(tx, row, caller)
    if (closed?.reason === PERSONAL_PLAN.reason) await tx.query('update machines_code_grants set ended_at = $2 where id = $1', [row.id, clock.now()])
    return closed
  }

  async function answer<T>(work: (tx: Tx) => Promise<Refusal | { value: T }>): Promise<T> {
    const result = await db.tx(work)
    if ('reason' in result) throw new HttpError(403, result.reason, result.error)
    return result.value
  }

  const open = (machine: MachineId, body: z.output<typeof openBody>) =>
    answer(async tx => {
      const row = await byToken(tx, body.grant)
      if (!row || row.caller_id !== machine || row.repository !== body.repository || row.commit_hash !== body.commit) return unknown()
      if (row.ended_at || row.redeemed_at) return used()
      if (since(row.issued_at) >= OPEN_WITHIN_MS) return late()
      const found = await standing(tx, row)
      const closed = await checkRun(tx, row, found.refusal ? null : found.caller)
      if (closed) return closed
      if (found.refusal) return found.refusal
      await tx.query('update machines_code_grants set opened_at = coalesce(opened_at, $2), caller_address = $3 where id = $1', [row.id, clock.now(), body.address])
      return { value: { proof: row.proof, address: found.address, computer: found.holder.name } }
    })

  const redeem = (machine: MachineId, body: z.output<typeof redeemBody>) =>
    answer(async tx => {
      const row = await byToken(tx, body.grant)
      if (!row || row.holder_id !== machine) return unknown()
      const again = row.session === body.session
      if (row.ended_at || (row.redeemed_at && !again)) return used()
      if (!row.opened_at || row.caller_address !== body.address) return unknown()
      if (since(row.opened_at) >= START_WITHIN_MS) return late()
      const found = await standing(tx, row)
      const closed = await checkRun(tx, row, found.refusal ? null : found.caller)
      if (closed) return closed
      if (found.refusal) return found.refusal
      if (!again) await tx.query('update machines_code_grants set session = $2, redeemed_at = $3 where id = $1', [row.id, body.session, clock.now()])
      return { value: { repository: row.repository, commit: row.commit_hash, proof: row.proof } }
    })

  const code: CodeGrants = {
    mayPassCode(ask) { mayPassCode = ask },
    async issue(tx, { run, owner, person, caller, holder, repository, commit }) {
      await tx.query("select pg_advisory_xact_lock(hashtextextended('grant:' || $1, 0))", [run])
      const row = { account_id: owner, person_id: person, caller_id: caller, holder_id: holder, run_id: run }
      const found = await standing(tx, row)
      if (found.refusal) return found.refusal
      const closed = await runRefusal(tx, row, found.caller, true)
      if (closed) return closed
      const { rows } = await tx.query<{ given: number }>('select count(*)::int as given from machines_code_grants where account_id = $1 and run_id = $2', [owner, run])
      if ((rows[0]?.given ?? 0) >= MOST_PER_RUN) return refusal('grant_refused', 'This build asked for the code too often.')
      await code.end(tx, run)
      const now = clock.now()
      await tx.query('delete from machines_code_grants where account_id = $1 and issued_at < $2', [owner, new Date(now.getTime() - KEEP_MS)])
      const token = `lgg_${secret()}`
      await tx.query(
        'insert into machines_code_grants (id, token_hash, account_id, person_id, run_id, caller_id, holder_id, repository, commit_hash, proof, issued_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)',
        [newId('lgg', now.getTime()), sha256(token), owner, person, run, caller, holder, repository, commit, secret(), now],
      )
      return { code: { machine: holder, address: found.address, grant: token } }
    },
    async unfinishedWay(tx, { owner, person, caller, holder }) {
      return (await standing(tx, { account_id: owner, person_id: person, caller_id: caller, holder_id: holder }, UNFINISHED_CODE_FROM)).refusal
    },
    async keeps(tx, { owner, person, machine }) {
      const closed = await mayBuild(tx, owner)
      if (closed) return closed
      const { rowCount } = await tx.query(`select 1 from machines_computers c where account_id = $1 and id = $2 and ${mayUseComputerSql('c', '$3')} and revoked_at is null`, [owner, machine, person])
      return rowCount ? null : refusal('machine_revoked', 'This computer no longer belongs to the person who started the build.')
    },
    async end(tx, run) {
      await tx.query('update machines_code_grants set ended_at = $2 where run_id = $1 and ended_at is null', [run, clock.now()])
    },
  }

  const asMachine = async <T extends z.ZodType>(c: Context<Env>, schema: T) => {
    const { machineId } = await requireMachine(c)
    return { machineId, body: schema.parse(await c.req.json()) as z.output<T> }
  }

  const part: Part = {
    routes(app) {
      app.post('/runner/code/open', async c => {
        const { machineId, body } = await asMachine(c, openBody)
        return c.json(await open(machineId, body))
      })
      app.post('/runner/code/redeem', async c => {
        const { machineId, body } = await asMachine(c, redeemBody)
        return c.json(await redeem(machineId, body))
      })
    },
  }

  return { part, code }
}
