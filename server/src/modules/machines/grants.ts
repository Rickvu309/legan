import { createHash, randomBytes } from 'node:crypto'
import type { Context } from 'hono'
import { z } from 'zod'
import { AGENT_IDS, isAgent, nameOf } from '../../platform/agents/agentList.ts'
import type { Computer, WorkFailure, WorkProxy } from '../../../../shared/index.ts'
import { HttpError, newId, type AccountId, type Env, type MachineId, type RunId, type Tx } from '../../platform/index.ts'
import { howItUpdates } from '../../platform/updates/updates.ts'
import { isUnclear, UNREAD, usesPlanOnly, type AccountNow } from './accounts.ts'
import { mayUseComputerSql } from './audience.ts'
import { credentialKind, mayUseComputerCredential, PERSONAL_PLAN } from './credential.ts'
import { notOwnAccount } from './whose.ts'
import { LEGAN, neverLends, tooOldToLend } from './availability.ts'
import { freshness } from './freshness.ts'
import { isBehind, SAYS_UNSURE_FROM, waitsForCommand } from './install.ts'
import type { Part, PartContext } from './parts.ts'

const START_WITHIN_MS = 2 * 60_000
const OPEN_WITHIN_MS = 60 * 60_000
const SILENT_MS = 5 * 60_000
const LONGEST_MS = 4 * 60 * 60_000
const KEEP_MS = 7 * 24 * 60 * 60_000
const HAND_OVER_MS = 60_000

type Refusal = { reason: WorkFailure; error: string }
export type GrantRequest = { run: RunId; owner: AccountId; startedBy: AccountId; caller: MachineId; account: string; source?: string | null }
type RunSource = (tx: Tx, run: RunId, owner: AccountId) => Promise<string | null | undefined>
export type HandOver = (tx: Tx, asked: { run: RunId; owner: AccountId; machine: MachineId }) => Promise<{ reason: string; error: string } | null>
export type Grants = {
  readSource(read: RunSource): void
  mayHandOver(ask: HandOver): void
  issue(tx: Tx, request: GrantRequest): Promise<{ proxy: WorkProxy } | Refusal>
  end(tx: Tx, run: RunId): Promise<void>
}

type GrantRow = {
  id: string
  account_id: AccountId
  run_id: RunId
  started_by: AccountId | null
  caller_id: MachineId
  holder_id: MachineId
  sign_in_id: string
  proof: string
  issued_at: Date
  opened_at: Date | null
  caller_address: string | null
  session: string | null
  redeemed_at: Date | null
  ended_at: Date | null
  ended_reason: string | null
}

type Side = { id: MachineId; owner: AccountId; planPerson: AccountId | null; allowed: boolean; name: string; revoked: boolean; paused: boolean; online: boolean; silent: boolean; proxy: string | null; version: string | null; command: boolean }
type Moment = 'issue' | 'open' | 'redeem' | 'beat' | 'hand_over'

const AFTER_START: ReadonlySet<Moment> = new Set(['beat', 'hand_over'])

const address = z.string().max(45).regex(/^[0-9a-f.:]+$/i).nullable()
const grant = z.string().regex(/^lgg_[A-Za-z0-9_-]{43}$/)
const session = z.uuid()

const isLater = (agent: unknown) => typeof agent === 'string' && agent.length <= 40 && !isAgent(agent)
const withoutLater = (agentOf: (entry: unknown) => unknown) => (value: unknown) => (Array.isArray(value) ? value.filter(entry => !isLater(agentOf(entry))) : value)
const agentIn = (entry: unknown) => (entry as { agent?: unknown } | null)?.agent

const openBody = z.object({ grant, address })
const redeemBody = z.object({
  grant,
  session,
  address,
  signedIn: z.preprocess(withoutLater(agentIn), z
    .array(z.object({ agent: z.enum(AGENT_IDS), method: z.string().max(40), fingerprint: z.string().max(100).nullable(), expiresAt: z.string().max(40).nullable().optional() }))
    .max(10)
    .optional()),
  unasked: z.preprocess(withoutLater(agent => agent), z.array(z.enum(AGENT_IDS)).max(10).optional()),
})
const sessionBody = z.object({ session })

const noRun: RunSource = async () => undefined
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const secret = () => randomBytes(32).toString('base64url')

const refusal = (reason: WorkFailure, error: string): Refusal => ({ reason, error })
const refused = ({ reason, error }: { reason: string; error: string }) => new HttpError(403, reason, error)
const unknown = () => refusal('grant_refused', 'Legan gave no permission for this run. Run the work order again.')

const noHandOver: HandOver = async () => unknown()

const ENDED: Partial<Record<string, string>> = { run: 'The run has ended in Legan.', finished: 'This permission was used already. Run the work order again.', replaced: 'A newer attempt has taken over from this one.' }

const ENDS_BUILDS: Partial<Record<AccountNow['state'], WorkFailure>> = { changed: 'account_changed', disconnected: 'account_disconnected' }

function accountRefusal(account: AccountNow | null, holder: Side, moment: Moment): Refusal | null {
  const agent = account ? nameOf(account.agent) : 'the agent'
  const notOwn = (so: string, changed: boolean) => account && notOwnAccount(account.unnamed, { agent: account.agent, computer: holder.name, so, next: ' there, then run the work order again', changed })
  const which = `The ${account ? `${agent} account` : 'account'} on ${holder.name}`
  const words: Partial<Record<WorkFailure, string>> = {
    account_disconnected: `${which} is disconnected in Legan. Connect it again, or choose another account.`,
    account_changed: `Someone else is signed in to ${agent} on ${holder.name} now. Connect that account in Legan, or sign in with the earlier one.`,
    account_expired: `${which} has expired. Sign in again on that computer, then run the work order again.`,
    account_signed_out: `${which} is signed out. Sign in again on that computer, then run the work order again.`,
    account_unasked: `Legan couldn’t check which account ${agent} on ${holder.name} uses, so this build did not start. Run the work order again.`,
    account_unnamed: moment === 'beat' ? notOwn(', so the run was ended', true) ?? `${agent} on ${holder.name} no longer says which account it uses, so the run was ended. Check the sign-in there, then run the work order again.` : account?.unnamed === 'key' ? usesPlanOnly(account.agent) : notOwn(', so this build did not start', false) ?? `${agent} on ${holder.name} didn’t say which account it uses, so this build did not start. Run the work order again. If it happens again, sign in again on that computer.`,
  }
  const reason = !account ? 'account_disconnected' : AFTER_START.has(moment) ? ENDS_BUILDS[account.state] ?? (account.lostName ? 'account_unnamed' : null) : account.refusal
  if (!reason || reason === 'machine_offline') return null
  return refusal(reason, words[reason] ?? `${which} can’t be used now.`)
}

const byToken = async (tx: Tx, token: string) => (await tx.query<GrantRow>('select * from machines_grants where token_hash = $1 for update', [sha256(token)])).rows[0] ?? null

const over = (row: GrantRow) => refusal('grant_refused', ENDED[row.ended_reason ?? ''] ?? 'This run has ended in Legan.')

const bySession = async (tx: Tx, machine: MachineId, id: string) =>
  (await tx.query<GrantRow>('select * from machines_grants where session = $1 and holder_id = $2 for update', [id, machine])).rows[0] ?? null

function machineRefusal(machine: Side, moment: Moment): Refusal | null {
  if (machine.revoked) return refusal('machine_revoked', `${machine.name} was removed from Legan, so it can’t take part in this run. Connect it again, or choose another computer.`)
  if (machine.paused && moment !== 'beat') return refusal('machine_paused', `${machine.name} is paused in Legan. Resume it, then run the work order again.`)
  if (machine.silent && moment === 'beat') return refusal('machine_offline', `${machine.name} hasn’t been heard from for five minutes, so the run was ended. Wake it or start Legan on it, then run the work order again.`)
  if (!machine.online && moment === 'issue') return refusal('machine_offline', `${machine.name} is offline. Wake it or start Legan on it, then run the work order again.`)
  return null
}

function loanRefusal(caller: Side, holder: Side, account: AccountNow | null, moment: Moment): Refusal | null {
  if (AFTER_START.has(moment) || !account || caller.id === holder.id) return null
  if (neverLends(account.agent)) return refusal('account_not_lent', `Legan can’t lend a ${nameOf(account.agent)} account yet. Choose another account, then run the work order again.`)
  if (!tooOldToLend(account.agent, holder.version)) return null
  return refusal('runner_outdated', `Legan on ${holder.name} is too old to lend its ${nameOf(account.agent)} account to a build. ${howItUpdates('order_again', holder.command)}`)
}

export function createGrants({ platform, requireMachine, mayBuild }: PartContext, accountNow: (tx: Tx, owner: AccountId, id: string, source?: string | null) => Promise<AccountNow | null>): { part: Part; grants: Grants } {
  const { db, clock } = platform
  let readSource = noRun
  let mayHandOver = noHandOver

  async function side(tx: Tx, owner: AccountId, id: MachineId, starter: AccountId | null): Promise<Side | null> {
    const { rows } = await tx.query<{ owner: AccountId; plan_person_id: AccountId | null; allowed: boolean; name: string; revoked_at: Date | null; paused_at: Date | null; last_seen_at: Date | null; proxy: { address: string } | null; runner_version: string | null; not_taken: Computer['notTaken'] | null }>(
      `select coalesce(owner_id, account_id) as owner, plan_person_id, ${mayUseComputerSql('c', '$3')} as allowed,
         name, revoked_at, paused_at, last_seen_at, proxy, runner_version, not_taken
       from machines_computers c where id = $1 and account_id = $2`,
      [id, owner, starter],
    )
    const row = rows[0]
    if (!row) return null
    const online = freshness(row.last_seen_at, clock.now()).status === 'online'
    const silent = !row.last_seen_at || clock.now().getTime() - row.last_seen_at.getTime() >= SILENT_MS
    return { id, owner: row.owner, planPerson: row.plan_person_id, allowed: row.allowed, name: row.name, revoked: row.revoked_at !== null, paused: row.paused_at !== null, online, silent, proxy: row.proxy?.address ?? null, version: row.runner_version, command: waitsForCommand(row.runner_version, row.not_taken) }
  }

  async function standing(tx: Tx, row: Pick<GrantRow, 'account_id' | 'caller_id' | 'holder_id' | 'sign_in_id' | 'run_id' | 'started_by'>, moment: Moment, source?: string | null) {
    const closed = moment === 'beat' ? null : await mayBuild(tx, row.account_id)
    if (closed) return { refusal: closed }
    const sourceNow = () => moment === 'issue' ? source ?? null : readSource(tx, row.run_id, row.account_id)
    const earlierSource = row.started_by === null ? await sourceNow() : undefined
    const earlierAccount = earlierSource === undefined ? null : await accountNow(tx, row.account_id, row.sign_in_id, earlierSource)
    const starter = row.started_by ?? earlierAccount?.owner ?? null
    const caller = await side(tx, row.account_id, row.caller_id, starter)
    const holder = row.holder_id === row.caller_id ? caller : await side(tx, row.account_id, row.holder_id, starter)
    if (!caller || !holder) return { refusal: unknown() }
    const current = row.started_by === null ? earlierSource : await sourceNow()
    if (current === undefined) return { refusal: unknown() }
    const machineProblem = machineRefusal(caller, moment) ?? machineRefusal(holder, moment)
    if (machineProblem) return { refusal: machineProblem }
    const account = row.started_by === null ? earlierAccount : await accountNow(tx, row.account_id, row.sign_in_id, current)
    if (!account) return { refusal: accountRefusal(null, holder, moment) ?? unknown() }
    if (!holder.allowed || !caller.allowed || (caller !== holder && (caller.owner !== starter || holder.owner !== starter))) {
      if (moment === 'issue') return { refusal: refusal('not_your_source', 'The account chosen for this work order is somebody else’s. Choose one of your own.') }
      const gone = !caller.allowed || caller.owner !== starter ? caller : holder
      return { refusal: machineRefusal({ ...gone, revoked: true }, moment) ?? unknown() }
    }
    if (account.machine !== holder.id) return { refusal: unknown() }
    if (!starter || !mayUseComputerCredential(holder, starter, account.credential ?? 'personal')) return { refusal: PERSONAL_PLAN }
    const problem = accountRefusal(account, holder, moment) ?? loanRefusal(caller, holder, account, moment)
    return problem ? { refusal: problem } : { caller, holder, account, starter }
  }

  const close = (tx: Tx, id: string, reason: string) => tx.query('update machines_grants set ended_at = $2, ended_reason = $3 where id = $1 and ended_at is null', [id, clock.now(), reason])

  async function answer<T>(work: (tx: Tx) => Promise<{ reason: string; error: string } | { value: T }>): Promise<T> {
    const result = await db.tx(work)
    if ('reason' in result) throw refused(result)
    return result.value
  }

  const open = (machine: MachineId, body: z.output<typeof openBody>) =>
    answer(async tx => {
      const row = await byToken(tx, body.grant)
      if (!row || row.caller_id !== machine) return unknown()
      if (row.ended_at) return over(row)
      if (row.redeemed_at) return refusal('grant_refused', 'This permission was used already. Run the work order again.')
      const now = clock.now()
      if (now.getTime() - row.issued_at.getTime() >= OPEN_WITHIN_MS) return refusal('grant_refused', 'Getting the repository ready took longer than an hour, so the permission ran out. Run the work order again.')
      const found = await standing(tx, row, 'open')
      if (found.refusal) {
        if (found.refusal.reason === PERSONAL_PLAN.reason) await close(tx, row.id, PERSONAL_PLAN.reason)
        return found.refusal
      }
      const here = row.caller_id === row.holder_id
      if (here !== (body.address === null)) return unknown()
      if (!here && !found.holder.proxy) return refusal('proxy_off', `The proxy is off on ${found.holder.name}. Run ${LEGAN} proxy on there, then run the work order again.`)
      await tx.query('update machines_grants set opened_at = $2, caller_address = $3 where id = $1', [row.id, now, body.address])
      return { value: { proof: row.proof, address: here ? null : found.holder.proxy, computer: found.holder.name } }
    })

  const redeem = (machine: MachineId, body: z.output<typeof redeemBody>) =>
    answer<{ ok: true } | { run: RunId; agent: AccountNow['agent']; proof: string }>(async tx => {
      const row = await byToken(tx, body.grant)
      if (!row || row.holder_id !== machine) return unknown()
      if (row.ended_at) return over(row)
      const again = row.redeemed_at !== null && row.session === body.session
      if (row.redeemed_at && !again) return refusal('grant_refused', 'This permission was used already. Run the work order again.')
      if (!row.opened_at || row.caller_address !== body.address) return unknown()
      if (!again && clock.now().getTime() - row.opened_at.getTime() >= START_WITHIN_MS) return refusal('grant_refused', 'The run didn’t start within two minutes, so its permission ran out. Run the work order again.')
      const found = await standing(tx, row, 'redeem')
      if (found.refusal) {
        if (found.refusal.reason === PERSONAL_PLAN.reason) await close(tx, row.id, PERSONAL_PLAN.reason)
        return found.refusal
      }
      const { account, holder, caller, starter } = found
      const present = body.signedIn?.find(s => s.agent === account.agent)
      if (!mayUseComputerCredential(holder, starter, credentialKind(account.agent, present))) {
        await close(tx, row.id, PERSONAL_PLAN.reason)
        return PERSONAL_PLAN
      }
      if (!body.signedIn) return isUnclear({ agent: account.agent, fingerprint: null }) ? accountRefusal({ ...account, refusal: 'account_unnamed' }, holder, 'redeem') ?? unknown() : { value: { ok: true } }
      const words = (reason: WorkFailure) => accountRefusal({ ...account, refusal: reason }, holder, 'redeem')
      const unsure = (reason: WorkFailure, before: WorkFailure) => words(isBehind(caller.version, SAYS_UNSURE_FROM) ? before : reason)
      const unread = account.method === UNREAD
      const saysUnasked = !isBehind(holder.version, SAYS_UNSURE_FROM)
      const problem = !present && body.unasked?.includes(account.agent) ? unread ? null : unsure('account_unasked', 'account_signed_out')
        : !present ? unread && !saysUnasked ? null : words('account_signed_out')
        : !unread && present.method === account.method && account.fingerprint && !present.fingerprint ? unsure('account_unnamed', 'account_changed')
        : !unread && (present.method !== account.method || present.fingerprint !== account.fingerprint) ? words('account_changed')
        : present.expiresAt && !(Date.parse(present.expiresAt) > clock.now().getTime()) ? words('account_expired')
        : null
      if (problem) return problem
      if (!again) await tx.query('update machines_grants set session = $2, redeemed_at = $3 where id = $1', [row.id, body.session, clock.now()])
      return { value: { run: row.run_id, agent: account.agent, proof: row.proof } }
    })

  const beat = (machine: MachineId, id: string) =>
    answer(async tx => {
      const row = await bySession(tx, machine, id)
      if (!row) return unknown()
      if (row.ended_at) return over(row)
      const old = !row.redeemed_at || clock.now().getTime() - row.redeemed_at.getTime() >= LONGEST_MS
      const ending = old ? refusal('timed_out', 'The run went on for four hours, so it was ended. Split the work order, or run it again.') : (await standing(tx, row, 'beat')).refusal
      if (!ending) return { value: { ok: true } }
      await close(tx, row.id, ending.reason)
      return ending
    })

  const handOver = (machine: MachineId, id: string) =>
    answer(async tx => {
      const row = await bySession(tx, machine, id)
      if (!row?.redeemed_at || row.caller_id === row.holder_id) return unknown()
      if (row.ended_at && (row.ended_reason !== 'run' || clock.now().getTime() - row.ended_at.getTime() > HAND_OVER_MS)) return over(row)
      const { refusal: closed } = await standing(tx, row, 'hand_over')
      const ending = closed ?? await mayHandOver(tx, { run: row.run_id, owner: row.account_id, machine: row.caller_id })
      return ending ?? { value: { ok: true } }
    })

  const finish = (machine: MachineId, id: string) =>
    db.tx(async tx => {
      const row = await bySession(tx, machine, id)
      if (row) await close(tx, row.id, 'finished')
    })

  const grants: Grants = {
    readSource(read) { readSource = read },
    mayHandOver(ask) { mayHandOver = ask },
    async issue(tx, { run, owner, startedBy, caller: callerId, account: signIn, source }) {
      await tx.query("select pg_advisory_xact_lock(hashtextextended('grant:' || $1, 0))", [run])
      const now = clock.now()
      const account = await accountNow(tx, owner, signIn)
      if (!account) return refusal('account_disconnected', 'The account chosen for this work order is no longer in Legan. Choose another account.')
      const parties = { run_id: run, account_id: owner, caller_id: callerId, holder_id: account.machine, sign_in_id: signIn, started_by: startedBy }
      const found = await standing(tx, parties, 'issue', source)
      if (found.refusal) return found.refusal
      const here = callerId === account.machine
      if (!here && !found.holder.proxy) return refusal('proxy_off', `The proxy is off on ${found.holder.name}. Run ${LEGAN} proxy on there, then run the work order again.`)
      await tx.query("update machines_grants set ended_at = $2, ended_reason = 'replaced' where run_id = $1 and ended_at is null", [run, now])
      await tx.query('delete from machines_grants where id in (select id from machines_grants where account_id = $1 and issued_at < $2 order by id for update skip locked)', [owner, new Date(now.getTime() - KEEP_MS)])
      const token = `lgg_${secret()}`
      await tx.query(
        'insert into machines_grants (id, token_hash, account_id, run_id, caller_id, holder_id, sign_in_id, proof, issued_at, started_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
        [newId('lgg', now.getTime()), sha256(token), owner, run, callerId, account.machine, signIn, secret(), now, startedBy],
      )
      return { proxy: { machine: account.machine, address: here ? null : found.holder.proxy, grant: token } }
    },
    async end(tx, run) {
      await tx.query("update machines_grants set ended_at = $2, ended_reason = 'run' where run_id = $1 and ended_at is null", [run, clock.now()])
    },
  }

  const asMachine = async <T extends z.ZodType>(c: Context<Env>, schema: T) => {
    const { machineId } = await requireMachine(c)
    return { machineId, body: schema.parse(await c.req.json()) as z.output<T> }
  }

  const part: Part = {
    routes(app) {
      app.post('/runner/grants/open', async c => {
        const { machineId, body } = await asMachine(c, openBody)
        return c.json(await open(machineId, body))
      })
      app.post('/runner/grants/redeem', async c => {
        const { machineId, body } = await asMachine(c, redeemBody)
        return c.json(await redeem(machineId, body))
      })
      app.post('/runner/grants/beat', async c => {
        const { machineId, body } = await asMachine(c, sessionBody)
        return c.json(await beat(machineId, body.session))
      })
      app.post('/runner/grants/handover', async c => {
        const { machineId, body } = await asMachine(c, sessionBody)
        return c.json(await handOver(machineId, body.session))
      })
      app.post('/runner/grants/finish', async c => {
        const { machineId, body } = await asMachine(c, sessionBody)
        await finish(machineId, body.session)
        return c.body(null, 204)
      })
    },
  }

  return { part, grants }
}
