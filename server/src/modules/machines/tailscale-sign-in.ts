import { z } from 'zod'
import type { NetworkFacts, SignInReason, SignInRunnerReason, SignInStep, TailscaleFound, TailscaleLink, TailscaleOnComputer, TailscaleSignIn } from '../../../../shared/index.ts'
import { HttpError, type AccountId, type MachineId, type Queryable } from '../../platform/index.ts'
import { isCheckId } from './checkIds.ts'
import { freshness } from './freshness.ts'
import { askComputer, holdComputer, refusalOf, whyNot, type AskedAction, type HubRequesting } from './hub-requests.ts'
import { closed, type Hubs } from './hubs.ts'
import { TAILSCALE_SIGN_IN_FROM } from './install.ts'
import type { Part, PartContext } from './parts.ts'

export const LEGAN_SIGN_IN_WITHIN_MS = 60 * 60_000
export const LINK_LIVES_MS = 10 * 60_000
const FIRST_WORD_WITHIN_MS = 90_000
const TOLD_WITHIN_MS = 30 * 60_000

const ACTION = 'tailscale_sign_in' satisfies AskedAction
const LINK = /^https:\/\/login\.tailscale\.com\/a\/[A-Za-z0-9_-]{6,128}$/

const REASONS = Object.keys({
  not_installed: 1, not_open: 1, unreadable: 1, other_server: 1, own_settings: 1, not_allowed: 1,
  did_not_start: 1, no_link: 1, odd_link: 1, needs_approval: 1, not_approved: 1, failed: 1,
} satisfies Record<SignInRunnerReason, 1>) as SignInRunnerReason[]

const signInBody = z.union([
  z.object({ request: z.string(), step: z.enum(['needs_rights', 'joined']) }).strict(),
  z.object({ request: z.string(), step: z.literal('link'), link: z.string().max(200).refine(link => LINK.test(link), 'must be a link to the sign-in page of Tailscale') }).strict(),
  z.object({ request: z.string(), step: z.literal('failed'), reason: z.string().transform((word): SignInRunnerReason => REASONS.find(reason => reason === word) ?? 'failed') }).strict(),
])

type Row = { asked_at: Date; refused: string | null; step: SignInStep | null; reason: SignInReason | null; ends_at: Date | null }

const over = () => new HttpError(409, 'sign_in_over', 'This sign-in has ended, or this computer was never asked.')
const noLink = () => new HttpError(409, 'sign_in_link_gone', 'This link has ended. Start again to get a new one.')
const signInAgain = () => new HttpError(403, 'legan_sign_in_old', 'You signed in to Legan more than an hour ago. Sign in again to open this link.')

function foundOf(facts: NetworkFacts | null, now: Date): TailscaleFound | null {
  if (!facts) return null
  const { tailscale, keyExpiresAt } = facts
  const ended = keyExpiresAt !== null && Date.parse(keyExpiresAt) <= now.getTime()
  return ended && tailscale !== 'missing' && tailscale !== 'stopped' ? 'ended' : tailscale
}

function signInOf({ asked_at, refused, step, reason, ends_at }: Row, now: Date): TailscaleSignIn | null {
  const askedAt = asked_at.toISOString()
  if (step) return { step, reason, askedAt, endsAt: step === 'link' || step === 'needs_rights' ? (ends_at?.toISOString() ?? null) : null }
  const age = now.getTime() - asked_at.getTime()
  if (age >= LINK_LIVES_MS) return null
  if (refused) return { step: 'failed', reason: 'failed', askedAt, endsAt: null }
  return age < FIRST_WORD_WITHIN_MS ? { step: 'asked', reason: null, askedAt, endsAt: null } : { step: 'failed', reason: 'no_answer', askedAt, endsAt: null }
}

async function signInOn(q: Queryable, machineId: MachineId, now: Date): Promise<TailscaleSignIn | null> {
  const { rows: [row] } = await q.query<Row>(
    `select r.asked_at, r.reason as refused, s.step, s.reason, s.ends_at from machines_hub_requests r
     left join machines_tailscale_sign_ins s on s.machine_id = r.machine_id and s.request = r.id and s.ends_at > $3
     where r.machine_id = $1 and r.action = $2`,
    [machineId, ACTION, now],
  )
  return row ? signInOf(row, now) : null
}

const recent = (at: Date, now: Date): boolean => now.getTime() - at.getTime() < LEGAN_SIGN_IN_WITHIN_MS
const isGoing = (signIn: TailscaleSignIn | null): signIn is TailscaleSignIn => signIn?.step === 'asked' || signIn?.step === 'needs_rights' || signIn?.step === 'link'

export function createTailscaleSignIns({ platform, requireReader, signedInAt }: PartContext, { open, fromMachine }: Pick<Hubs, 'open' | 'fromMachine'>, { known }: Pick<HubRequesting, 'known'>): { part: Part; sweep(): Promise<number> } {
  const { db, clock } = platform

  async function factsOf(machineId: MachineId): Promise<NetworkFacts | null> {
    return (await db.query<{ facts: NetworkFacts }>('select facts from machines_networks where machine_id = $1', [machineId])).rows[0]?.facts ?? null
  }

  async function networkOf(accountId: AccountId, person: AccountId, facts: NetworkFacts | null, asked: string | undefined, now: Date): Promise<TailscaleOnComputer['network']> {
    if (asked === undefined) return null
    const { machineId, found } = await known(accountId, person, asked)
    if (facts?.tailscale !== 'running') return null
    const hub = await factsOf(machineId)
    const heard = freshness(found.lastSeenAt === null ? null : new Date(found.lastSeenAt), now).status === 'online'
    if (!heard || hub?.tailscale !== 'running' || !hub.mark || !facts.mark) return 'unknown'
    return facts.mark === hub.mark ? 'same' : 'other'
  }

  async function press(accountId: AccountId, person: AccountId, asked: string): Promise<TailscaleSignIn> {
    const { machineId, found } = await known(accountId, person, asked)
    const not = whyNot(open(accountId), found, clock.now(), TAILSCALE_SIGN_IN_FROM)
    if (not === 'windows') throw new HttpError(409, 'windows_tailscale', `${found.name} runs Windows, and Legan can’t sign it in to Tailscale from here yet. Sign in there.`)
    if (not) throw refusalOf(not, found)
    return db.tx(async tx => {
      await holdComputer(tx, machineId)
      const now = clock.now()
      const going = await signInOn(tx, machineId, now)
      if (isGoing(going)) return going
      await askComputer(tx, { machineId, accountId }, ACTION, now)
      return { step: 'asked', reason: null, askedAt: now.toISOString(), endsAt: null }
    })
  }

  return {
    async sweep() {
      const now = clock.now()
      const { rowCount: links } = await db.query('update machines_tailscale_sign_ins set link = null where link is not null and ends_at <= $1', [now])
      const { rowCount: rows } = await db.query('delete from machines_tailscale_sign_ins where ends_at <= $1', [new Date(now.getTime() - TOLD_WITHIN_MS)])
      return (links ?? 0) + (rows ?? 0)
    },
    part: {
      async changed(tx, { machineId }, change) {
        if (change === 'revoked') await tx.query('delete from machines_tailscale_sign_ins where machine_id = $1', [machineId])
      },
      routes(app) {
        app.get('/machines/:id/tailscale', async c => {
          const { workspace: accountId, person } = await requireReader(c)
          const { machineId, found } = await known(accountId, person, c.req.param('id'))
          const now = clock.now()
          const facts = await factsOf(machineId)
          return c.json({
            not: whyNot(open(accountId), found, now, TAILSCALE_SIGN_IN_FROM),
            tailscale: foundOf(facts, now),
            network: await networkOf(accountId, person, facts, c.req.query('hub'), now),
            recent: recent(await signedInAt(c), now),
            signIn: await signInOn(db, machineId, now),
          } satisfies TailscaleOnComputer, 200, { 'cache-control': 'no-store' })
        })
        app.post('/machines/:id/tailscale/sign-in', async c => {
          const { workspace: accountId, person } = await requireReader(c)
          return c.json({ signIn: await press(accountId, person, c.req.param('id')) }, 202)
        })
        app.post('/machines/:id/tailscale/link', async c => {
          const { workspace: accountId, person } = await requireReader(c)
          const { machineId } = await known(accountId, person, c.req.param('id'))
          if (!open(accountId)) throw closed()
          const now = clock.now()
          if (!recent(await signedInAt(c), now)) throw signInAgain()
          const { rows: [row] } = await db.query<{ link: string; ends_at: Date }>(
            `select s.link, s.ends_at from machines_tailscale_sign_ins s join machines_hub_requests r on r.machine_id = s.machine_id and r.action = $2 and r.id = s.request
             where s.machine_id = $1 and s.step = 'link' and s.ends_at > $3`,
            [machineId, ACTION, now],
          )
          if (!row) throw noLink()
          return c.json({ link: row.link, livesMs: row.ends_at.getTime() - now.getTime() } satisfies TailscaleLink, 200, { 'cache-control': 'no-store' })
        })
        app.post('/runner/hub/tailscale', async c => {
          const { machineId, body } = await fromMachine(c, signInBody)
          const now = clock.now()
          const { rowCount } = isCheckId('hrq', body.request) ? await db.query(
            `insert into machines_tailscale_sign_ins as was (machine_id, account_id, request, step, reason, link, ends_at)
             select r.machine_id, r.account_id, r.id, $3, $4, $5, $6 from machines_hub_requests r
             where r.id = $1 and r.machine_id = $2 and r.action = $7 and r.started_at > $8
             on conflict (machine_id) do update set request = excluded.request, step = excluded.step, reason = excluded.reason, link = excluded.link,
               ends_at = case when was.request = excluded.request and was.step = excluded.step then was.ends_at else excluded.ends_at end
             where was.request <> excluded.request or was.step = 'needs_rights'
               or (was.step = 'link' and (excluded.step in ('joined', 'failed') or (excluded.step = 'link' and was.ends_at > $9)))`,
            [body.request, machineId, body.step, 'reason' in body ? body.reason : null, 'link' in body ? body.link : null, new Date(now.getTime() + LINK_LIVES_MS), ACTION, new Date(now.getTime() - TOLD_WITHIN_MS), now],
          ) : { rowCount: 0 }
          if (!rowCount) throw over()
          return c.body(null, 204)
        })
      },
    },
  }
}
