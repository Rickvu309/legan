import { newId, type AccountId, type Platform, type Tx } from '../../platform/index.ts'
import { tryEraseLock } from './eraseLock.ts'
import { membershipWork, type Effects, type Reader } from './memberships.ts'

const DAY = 86_400_000
type Role = 'Admin' | 'Member'
type End = 'accepted' | 'declined' | 'withdrawn' | 'revoked' | 'expired'
type Invitation = { id: string; account_id: AccountId; email: string; inviter: AccountId | null; role: Role; state: 'open' | End; expires_at: Date; ended_at: Date | null }
type Name = (tx: Tx, reader: Reader) => Promise<string | null>
type Person = { person: AccountId; role: Role | 'Owner' | 'Guest' }
const manager = (role: Person['role'] | undefined) => role === 'Admin' || role === 'Owner'

export function invitationService({ db, clock }: Pick<Platform, 'db' | 'clock'>, normalize: (address: string) => string | undefined) {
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

  function invitations(effects: Effects, name: Name) {
    const { locked } = membershipWork(effects, revoke)
    const mayInvite = (actor: Reader, people: Person[], role: Role) => {
      const by = people.find(one => one.person === actor.person)
      return by && manager(by.role) && effects.membershipWrite({ ...actor, role: by.role, sole: false }, null, role).kind === 'allowed'
    }

    const send = (actor: Reader, address: string, role: Role) => db.tx(async tx => {
      const { workspace, person } = actor
      if (!await tryEraseLock(tx, workspace, person)) return 'missing'
      const { people } = await locked(tx, workspace)
      if ((role !== 'Admin' && role !== 'Member') || !mayInvite(actor, people, role)) return 'forbidden'
      const email = normalize(address)
      if (!email) return 'invalid'
      const member = await tx.query('select 1 from identity_members m join identity_accounts a on a.id = m.person_id where m.account_id = $1 and a.email = $2', [workspace, email])
      if (member.rowCount) return 'member'
      const now = clock.now()
      await tx.query("update identity_invitations set state = 'expired', ended_at = expires_at where account_id = $1 and ended_at is null and expires_at <= $2", [workspace, now])
      const open = await tx.query<{ email: string }>('select email from identity_invitations where account_id = $1 and ended_at is null', [workspace])
      if (open.rows.some(one => one.email === email)) return 'sent'
      if (open.rowCount >= 50) return 'full'
      await tx.query(
        `insert into identity_invitations (id, account_id, email, inviter, role, sent_at, expires_at, state)
         values ($1,$2,$3,$4,$5,$6,$7,'open')`,
        [newId('invite', now.getTime()), workspace, email, person, role, now, new Date(now.getTime() + 14 * DAY)],
      )
      return 'sent'
    })

    const end = (actor: Reader, id: string, request: 'accepted' | 'declined' | 'withdrawn') => db.tx(async tx => {
      const { workspace, person } = actor
      if (!await tryEraseLock(tx, workspace, person)) return 'missing'
      const { people, join } = await locked(tx, workspace)
      if (request === 'withdrawn') {
        const by = people.find(one => one.person === person)
        if (!by || by.role === 'Guest') return 'missing'
        if (!manager(by.role)) return 'forbidden'
      }
      const [one] = (await tx.query<Invitation>(
        `select * from identity_invitations where account_id = $1 and id = $2
         and ($3 or email = (select email from identity_accounts where id = $4)) for update`,
        [workspace, id, request === 'withdrawn', person],
      )).rows
      if (!one) return 'missing'
      if (one.state !== 'open') return one.state
      const now = clock.now()
      let state: End = request
      if (one.expires_at <= now) state = 'expired'
      else if (!one.inviter || !mayInvite({ workspace, person: one.inviter }, people, one.role)) state = 'revoked'
      else if (request === 'accepted' && !people.some(member => member.person === person)) {
        const result = await join(one.inviter, person, one.role)
        if (result.kind !== 'allowed') return result.as
      }
      await tx.query('update identity_invitations set state = $2, ended_at = $3 where id = $1', [id, state, state === 'expired' ? one.expires_at : now])
      return state
    })

    const forPerson = (person: AccountId) => db.tx(async tx => {
      const { rows } = await tx.query<Invitation & { name: string }>(
        `select i.id, i.inviter, i.account_id, i.role, w.name from identity_invitations i
         join identity_accounts a on a.email = i.email
         join identity_workspaces w on w.account_id = i.account_id
         join identity_members m on m.account_id = i.account_id and m.person_id = i.inviter
         where a.id = $1 and i.ended_at is null and i.expires_at > $2 and m.role in ('Admin','Owner') order by i.id`, [person, clock.now()],
      )
      return Promise.all(rows.map(async one => ({
        id: one.id, workspace: one.name, role: one.role,
        inviter: one.inviter ? await name(tx, { workspace: one.account_id, person: one.inviter }) : null,
      })))
    })

    return {
      send, forPerson, exportFor, expire,
      answer: (actor: Reader, id: string, yes: boolean) => end(actor, id, yes ? 'accepted' : 'declined'),
      withdraw: (actor: Reader, id: string) => end(actor, id, 'withdrawn'),
    }
  }

  return { memberships: (effects: Effects) => membershipWork(effects, revoke).changes, invitations }
}
