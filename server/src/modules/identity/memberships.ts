import type { AccountId, Tx } from '../../platform/index.ts'

type Role = 'Owner' | 'Admin' | 'Member' | 'Guest'
export type Reader = { workspace: AccountId; person: AccountId }
type Member = { person: AccountId; role: Role }
type Decision = { kind: 'allowed' } | { kind: 'refused'; as: 'missing' | 'forbidden' }
export type Effects = {
  lockWorkspace(tx: Tx, workspace: AccountId): Promise<void>
  membershipWrite(actor: Reader & { role: Role | null; sole: boolean }, target: Member | null, role: Role | null): Decision
  joined(tx: Tx, reader: Reader, role: 'Admin' | 'Member', name?: string): Promise<void>
  roleChanged?(tx: Tx, reader: Reader, role: 'Admin' | 'Member'): Promise<void>
  leaving(tx: Tx, reader: Reader, self: boolean): Promise<void>
  wake(tx: Tx, workspace: AccountId): Promise<void>
}

export async function advanceReaders(tx: Tx, workspace: AccountId, people: readonly AccountId[]) {
  await tx.query(
    `with raised as materialized (select gen_random_uuid() as revision)
     insert into identity_reader_revisions (account_id, person_id, revision)
     select $1, person, raised.revision from raised cross join unnest($2::text[]) as person
     on conflict (account_id, person_id) do update set revision = excluded.revision`,
    [workspace, people],
  )
}

export async function holdAccount(tx: Tx, person: AccountId) {
  return (await tx.query('select 1 from identity_accounts where id = $1 for key share', [person])).rowCount > 0
}

export function membershipWork(effects: Effects, endInvitations: (tx: Tx, reader: Reader) => Promise<void>) {
  async function lock(tx: Tx, workspace: AccountId) {
    await tx.query('select person_id from identity_members where account_id = $1 order by person_id for update', [workspace])
    await effects.lockWorkspace(tx, workspace)
    return (await tx.query<Member>('select person_id as person, role from identity_members where account_id = $1 order by person_id', [workspace])).rows
  }

  async function change(tx: Tx, actor: Reader, person: AccountId, role: Role | null, joining: boolean, people: Member[], name?: string): Promise<Decision> {
    const { workspace } = actor
    const by = people.find(one => one.person === actor.person)
    const target = people.find(one => one.person === person) ?? null
    const decision = effects.membershipWrite({ ...actor, role: by?.role ?? null, sole: false }, target, role)
    if (decision.kind === 'refused') return decision
    if (!by || (!joining && !target)) return { kind: 'refused', as: 'missing' }
    if (target?.role === 'Owner' || role === 'Owner' || role === 'Guest' || (joining && target)) return { kind: 'refused', as: 'forbidden' }
    const readers = people.map(one => one.person)
    if (role === null) {
      await effects.leaving(tx, { workspace, person }, actor.person === person)
      await tx.query("delete from identity_members where account_id = $1 and person_id = $2 and role <> 'Owner'", [workspace, person])
    } else if (joining) {
      if (!await holdAccount(tx, person)) return { kind: 'refused', as: 'missing' }
      const inserted = await tx.query('insert into identity_members (account_id, person_id, role) values ($1,$2,$3) on conflict do nothing', [workspace, person, role])
      if (!inserted.rowCount) return { kind: 'refused', as: 'missing' }
      readers.push(person)
      await effects.joined(tx, { workspace, person }, role, name)
    } else {
      if (target?.role === role) return decision
      await tx.query('update identity_members set role = $3 where account_id = $1 and person_id = $2', [workspace, person, role])
      await effects.roleChanged?.(tx, { workspace, person }, role)
    }
    if (!joining && target?.role === 'Admin' && role !== 'Admin') await endInvitations(tx, { workspace, person })
    await advanceReaders(tx, workspace, readers)
    await effects.wake(tx, workspace)
    return decision
  }

  const locked = async (tx: Tx, workspace: AccountId) => {
    const people = await lock(tx, workspace)
    return {
      people,
      join: (by: AccountId, person: AccountId, role: Role, name?: string) => change(tx, { workspace, person: by }, person, role, true, people, name),
    }
  }
  const changes = {
    join: async (tx: Tx, actor: Reader, person: AccountId, role: Role) => (await locked(tx, actor.workspace)).join(actor.person, person, role),
    setRole: async (tx: Tx, actor: Reader, person: AccountId, role: Role) => change(tx, actor, person, role, false, await lock(tx, actor.workspace)),
    leave: async (tx: Tx, actor: Reader, person: AccountId) => change(tx, actor, person, null, false, await lock(tx, actor.workspace)),
  }
  return { changes, locked }
}
