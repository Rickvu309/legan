import { DatabaseTimeout, HttpError, newId, retryLocks, type AccountId, type Platform, type Tx } from '../../platform/index.ts'
import { nfc } from '../../platform/whole.ts'
import { tryEraseLock } from './eraseLock.ts'
import { factoryClosed, factoryNotForRole, factoryOpenFor, lockDeparture, membershipWork, type Change, type Effects, type Reader } from './memberships.ts'

const ACCEPT_MS = 5000
const busy = () => new HttpError(503, 'membership_busy', 'The membership is changing. Try joining again.')

const isReservedName = (value: unknown) => typeof value === 'string' && value.isWellFormed() && nfc(value).replace(/\s+/g, ' ').trim().toLowerCase() === 'legan'
const invalidName = (value?: unknown) => new HttpError(400, 'invalid_name', isReservedName(value) ? 'Choose a different name.' : 'Enter a name of 1 to 64 characters without @ or text direction controls.')

const DAY = 86_400_000
const INVITATION_TTL = 14 * DAY
const INVITATION_RETENTION = 30 * DAY
type Role = 'Admin' | 'Member'
type End = 'accepted' | 'declined' | 'withdrawn' | 'revoked' | 'expired'
type Invitation = { id: string; account_id: AccountId; email: string; inviter: AccountId | null; role: Role; factory: boolean; state: 'open' | End; expires_at: Date; ended_at: Date | null }
type Name = (tx: Tx, reader: Reader) => Promise<string | null>
type Person = { person: AccountId; role: Role | 'Owner' | 'Guest' }
const manager = (role: Person['role'] | undefined) => role === 'Admin' || role === 'Owner'

export function invitationService({ db, clock, every, shutdown, log, config }: Pick<Platform, 'db' | 'clock' | 'every' | 'shutdown' | 'log' | 'config'>, normalize: (address: string) => string | undefined, personName: (value: unknown, address?: string) => string | null) {
  const enabled = () => config.invitesOpenFor === 'all' || config.invitesOpenFor.size > 0
  const openFor = (workspace: AccountId) => config.invitesOpenFor === 'all' || config.invitesOpenFor.has(workspace)
  const factoryOpen = () => config.factoryMembersFor

  async function accepting<T>(work: (tx: Tx) => Promise<T>) {
    const endsAt = performance.now() + ACCEPT_MS
    return retryLocks(3, async () => {
      if (performance.now() >= endsAt) throw busy()
      try {
        return await db.tx(work, { endsAt, work: 'accept invitation' })
      } catch (error) {
        if (error instanceof DatabaseTimeout && error.kind !== 'connection') throw busy()
        throw error
      }
    }, busy)
  }

  async function revoke(tx: Tx, { workspace, person }: Reader) {
    await tx.query(
      `update identity_invitations set ended_at = least(expires_at, $3), state = case when expires_at <= $3 then 'expired' else 'revoked' end
       where account_id = $1 and inviter = $2 and ended_at is null`, [workspace, person, clock.now()],
    )
  }

  const exportFor = ({ workspace, person }: Reader) => db.tx(async tx => {
    const { rows } = await tx.query<Invitation>(
      `select i.* from identity_invitations i join identity_members m on m.account_id = i.account_id
       where i.account_id = $1 and m.person_id = $2 and m.role = 'Owner' order by i.id`, [workspace, person],
    )
    return rows
  })

  const expire = async () => (await db.query(
    `with due as (select id from identity_invitations where ended_at is null and expires_at <= $1
     order by expires_at, id limit 100 for update skip locked)
     update identity_invitations set state = 'expired', ended_at = expires_at where id in (select id from due)`, [clock.now()],
  )).rowCount

  const prune = async () => (await db.query(
    `with old as (select id from identity_invitations where coalesce(ended_at, expires_at) < $1
     order by coalesce(ended_at, expires_at), id limit 100 for update skip locked)
     delete from identity_invitations where id in (select id from old)`, [new Date(clock.now().getTime() - INVITATION_RETENTION)],
  )).rowCount

  every(DAY, () => db.tx(async tx => {
    const { rows } = await tx.query<{ free: boolean }>("select pg_try_advisory_xact_lock(hashtextextended('identity:invitation-cleanup', 0)) as free")
    if (!rows[0]?.free) return
    let count = 0
    for (let round = 0; round < 10 && !shutdown.aborted; round++) {
      const removed = await prune()
      count += removed
      if (removed < 100) break
    }
    log.info('identity.invitations_removed', { count })
  }))

  let inviterName: Name | undefined
  const openInvitations = ({ workspace, person }: Reader) => db.tx(async tx => {
    const [member] = (await tx.query<Person>('select role from identity_members where account_id = $1 and person_id = $2 for share', [workspace, person])).rows
    if (!member || member.role === 'Guest') throw new HttpError(404, 'not_found', 'Nothing is here.')
    if (!manager(member.role)) throw new HttpError(403, 'forbidden', 'Only the owner and admins can see invitations.')
    const { rows } = await tx.query<Invitation & { sent_at: Date; sender: string }>(
      `select i.id, i.email, i.role, i.factory, i.inviter, i.sent_at, i.expires_at, a.email as sender from identity_invitations i
       join identity_accounts a on a.id = i.inviter
       where i.account_id = $1 and i.ended_at is null and i.expires_at > $2 order by i.sent_at, i.id`, [workspace, clock.now()],
    )
    const names = new Map<AccountId, string | null>()
    const open = []
    for (const one of rows) {
      if (one.inviter && inviterName && !names.has(one.inviter)) names.set(one.inviter, personName(await inviterName(tx, { workspace, person: one.inviter }), one.sender))
      open.push({
        id: one.id, address: one.email, role: one.role, ...(one.factory && { factory: true }), inviter: one.inviter ? names.get(one.inviter) ?? null : null,
        sent: one.sent_at.toISOString(), ends: one.expires_at.toISOString(),
      })
    }
    return open
  })

  function available(where: 'session' | 'list') {
    const setting = config.invitesOpenFor
    const session = where === 'session'
    const sql = `from identity_invitations i
      join identity_workspaces w on w.account_id = i.account_id
      join identity_members m on m.account_id = i.account_id and m.person_id = i.inviter
      where i.email = ${session ? 'a.email' : '(select email from identity_accounts where id = $1)'}
      and i.ended_at is null and i.expires_at > ${session ? '$3' : '$2'} and m.role in ('Admin','Owner')`
    if (setting === 'all') return { sql, args: [] }
    return { sql: sql + (session ? ' and i.account_id = any($4::text[])' : ' and i.account_id = any($3::text[])'), args: [[...setting]] }
  }

  function invitations(effects: Effects, name: Name, confirm: (tx: Tx, reader: Reader, name: string) => Promise<void>) {
    inviterName = name
    const { locked } = membershipWork(effects, revoke, factoryOpen)
    const mayInvite = (actor: Reader, people: Person[], role: Role) => {
      const by = people.find(one => one.person === actor.person)
      return by && manager(by.role) && effects.membershipWrite({ ...actor, role: by.role, sole: false }, null, role).kind === 'allowed'
    }

    const send = (actor: Reader, address: string, role: Person['role'], limit?: (tx: Tx, person: AccountId) => Promise<number>, value?: unknown, factory = false) => db.tx(async tx => {
      const { workspace, person } = actor
      if (!openFor(workspace) || !await tryEraseLock(tx, workspace, person)) return 'missing'
      const { people } = await locked(tx, workspace)
      if (limit && !people.some(one => one.person === person && one.role !== 'Guest')) return 'missing'
      if ((role !== 'Admin' && role !== 'Member') || !mayInvite(actor, people, role)) return 'forbidden'
      if (factory && role !== 'Member') throw factoryNotForRole()
      if (factory && !factoryOpenFor(factoryOpen(), workspace)) throw factoryClosed()
      const email = normalize(address)
      if (!email) return 'invalid'
      const now = clock.now()
      const first = people.length === 1 && people[0]?.role === 'Owner' && !(await tx.query(
        'select 1 from identity_invitations where account_id = $1 and ended_at is null and expires_at > $2 order by id limit 1', [workspace, now],
      )).rowCount
      const confirmed = first ? personName(value) : null
      if (first && !confirmed) throw invalidName(value)
      await tx.query("update identity_invitations set state = 'expired', ended_at = expires_at where account_id = $1 and ended_at is null and expires_at <= $2", [workspace, now])
      if (limit) {
        const retryAfter = await limit(tx, person)
        if (retryAfter) return { retryAfter }
      }
      const member = await tx.query('select 1 from identity_members m join identity_accounts a on a.id = m.person_id where m.account_id = $1 and a.email = $2', [workspace, email])
      if (member.rowCount) return 'member'
      const open = await tx.query<Pick<Invitation, 'id' | 'inviter' | 'role' | 'factory'> & { matches: boolean }>(
        'select id, inviter, role, factory, email = $2 as matches from identity_invitations where account_id = $1 and ended_at is null', [workspace, email],
      )
      const existing = open.rows.find(one => one.matches)
      if (existing?.inviter === person && existing.role === role && existing.factory === factory) return 'sent'
      if (existing) await tx.query("update identity_invitations set state = 'withdrawn', ended_at = $2 where id = $1", [existing.id, now])
      else if (open.rowCount >= 50) return 'full'
      if (confirmed) await confirm(tx, actor, confirmed)
      await tx.query(
        `insert into identity_invitations (id, account_id, email, inviter, role, factory, sent_at, expires_at, state)
         values ($1,$2,$3,$4,$5,$6,$7,$8,'open')`,
        [newId('invite', now.getTime()), workspace, email, person, role, factory, now, new Date(now.getTime() + INVITATION_TTL)],
      )
      return 'sent'
    })

    const end = async (tx: Tx, actor: Reader, id: string, request: 'accepted' | 'declined' | 'withdrawn', value?: unknown) => {
      const { workspace, person } = actor
      const withdrawing = request === 'withdrawn'
      if (!withdrawing && !openFor(workspace)) return 'missing'
      if (!await tryEraseLock(tx, workspace, person)) return 'missing'
      const { people, join } = await locked(tx, workspace)
      const member = people.find(one => one.person === person)
      if (withdrawing) {
        if (!member || member.role === 'Guest') return 'missing'
        if (!manager(member.role)) return 'forbidden'
      }
      const [one] = (await tx.query<Invitation>(
        `select * from identity_invitations where account_id = $1 and id = $2
         and ($3 or email = (select email from identity_accounts where id = $4)) for update`,
        [workspace, id, withdrawing, person],
      )).rows
      if (!one) return 'missing'
      if (one.state !== 'open') return request === 'accepted' && one.state === 'accepted' && member && member.role !== 'Guest' ? 'accepted' : 'missing'
      const now = clock.now()
      if (one.expires_at <= now || (one.role !== 'Admin' && one.role !== 'Member')) return 'missing'
      if (!withdrawing) {
        if (!one.inviter || !mayInvite({ workspace, person: one.inviter }, people, one.role)) return 'missing'
        if (request === 'accepted') {
          const cleaned = personName(value)
          if (!cleaned) throw invalidName(value)
          if (!member && (await join(one.inviter, person, one.role, cleaned, one.factory && factoryOpenFor(factoryOpen(), workspace))).kind !== 'allowed') return 'missing'
        }
      }
      await tx.query('update identity_invitations set state = $2, ended_at = $3 where id = $1', [id, request, now])
      return request
    }

    const respond = (person: AccountId, id: string, accept: boolean, value?: unknown) => (accept ? accepting : db.tx)(async tx => {
      const [found] = (await tx.query<{ id: AccountId; slug: string; name: string; state: Invitation['state'] }>(
        `select w.account_id as id, w.slug, w.name, i.state from identity_invitations i
         join identity_accounts a on a.email = i.email join identity_workspaces w on w.account_id = i.account_id
         where i.id = $1 and a.id = $2`, [id, person],
      )).rows
      if (!found) return 'missing'
      const { state, ...workspace } = found
      if (accept && state === 'open' && openFor(workspace.id)) await lockDeparture(tx, workspace.id, person)
      const status = await end(tx, { workspace: workspace.id, person }, id, accept ? 'accepted' : 'declined', value)
      return status === 'accepted' ? { status, workspace } : status
    })

    const forPerson = (person: AccountId) => db.tx(async tx => {
      const { sql, args } = available('list')
      const { rows } = await tx.query<Invitation & { name: string; sender: string }>(
        `select i.id, i.inviter, i.account_id, i.role, i.factory, i.expires_at, w.name, (select email from identity_accounts where id = i.inviter) as sender ${sql} order by i.id`, [person, clock.now(), ...args],
      )
      const received = []
      for (const one of rows) {
        const inviter = one.inviter ? personName(await name(tx, { workspace: one.account_id, person: one.inviter }), one.sender) : null
        received.push({ id: one.id, workspace: one.name, role: one.role, ...(one.factory && factoryOpenFor(factoryOpen(), one.account_id) && { factory: true }), inviter, ends: one.expires_at.toISOString() })
      }
      const [own] = (await tx.query<{ email: string }>('select email from identity_accounts a join identity_workspaces w on w.account_id = a.id where a.id = $1', [person])).rows
      return { name: own ? personName(await name(tx, { workspace: person, person }), own.email) : null, invitations: received }
    })

    return {
      enabled, sessionInvitations: () => available('session'), send, respond, forPerson, exportFor, expire, prune, openInvitations,
      withdraw: (actor: Reader, id: string) => db.tx(tx => end(tx, actor, id, 'withdrawn')),
    }
  }

  const inTransaction = <T>(workspace: AccountId, work: (tx: Tx) => Promise<T>) => retryLocks(3,
    () => db.tx(async tx => {
      if (!openFor(workspace) && !(await tx.query('select 1 from identity_workspaces where account_id = $1 and shared_at is not null', [workspace])).rowCount) {
        throw new HttpError(404, 'not_found', 'Nothing is here.')
      }
      return work(tx)
    }),
    () => new HttpError(503, 'membership_busy', 'This change wasn’t saved, because something else changed at the same time. Check the member’s role, then try again.'),
  )

  function memberships(effects: Effects) {
    const { changes } = membershipWork(effects, revoke, factoryOpen)
    return {
      ...changes,
      setMembershipInTransaction: (actor: Reader, person: AccountId, asked: Change, revision?: number) => inTransaction(actor.workspace, tx => changes.setMembership(tx, actor, person, asked, revision)),
      leaveInTransaction: (actor: Reader, person: AccountId, revision?: number) => inTransaction(actor.workspace, tx => changes.leave(tx, actor, person, undefined, revision)),
    }
  }

  return { openFor, openInvitations, memberships, invitations }
}
