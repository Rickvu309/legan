import { HttpError, type AccountId, type Tx } from '../../platform/index.ts'

type Role = 'Owner' | 'Admin' | 'Member' | 'Guest'
export type Reader = { workspace: AccountId; person: AccountId }
type Member = { person: AccountId; role: Role; factory: boolean }
export type Change = { role?: Role; factory?: boolean }
export type FactoryOpen = 'all' | ReadonlySet<string>
type Decision = { kind: 'allowed' } | { kind: 'refused'; as: 'missing' | 'forbidden' }
export const factoryOpenFor = (open: FactoryOpen, workspace: AccountId) => open === 'all' || open.has(workspace)

export const hasFactory = (open: FactoryOpen, workspace: AccountId, { role, factory }: { role: Role | null; factory: boolean }) =>
  role === 'Owner' || (factoryOpenFor(open, workspace) && (role === 'Admin' || (role === 'Member' && factory)))

export const factoryClosed = () => new HttpError(403, 'factory_closed', 'The software factory can’t be given to members of this workspace yet.')

export const factoryNotForRole = () => new HttpError(400, 'factory_for_members', 'Only a member can be given the software factory. The owner and admins always have it.')

export type Departure = {
  beforeMembers?(tx: Tx, workspace: AccountId, person: AccountId): Promise<void>
  beforeLeaving?(tx: Tx, workspace: AccountId, person: AccountId, rehearse?: boolean): Promise<void | (() => Promise<void>)>
}
export type Effects = Departure & {
  lockWorkspace(tx: Tx, workspace: AccountId): Promise<void>
  membershipWrite(actor: Reader & { role: Role | null; sole: boolean }, target: Member | null, role: Role | null): Decision
  joined(tx: Tx, reader: Reader, role: 'Admin' | 'Member', name?: string, factory?: boolean): Promise<void>
  profileRevision?(tx: Tx, reader: Reader): Promise<number | undefined>
  factoryLost?(tx: Tx, reader: Reader): Promise<void>
  roleChanged?(tx: Tx, reader: Reader, role: 'Admin' | 'Member', factory: boolean): Promise<void>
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

export async function lockDeparture(tx: Tx, workspace: AccountId, person: AccountId) {
  await tx.query("select pg_advisory_xact_lock(hashtextextended('identity:departure:' || $1 || ':' || $2, 0))", [workspace, person])
}

async function lockMembers(tx: Tx, workspace: AccountId) {
  return (await tx.query<Member>('select person_id as person, role, factory from identity_members where account_id = $1 order by person_id for update', [workspace])).rows
}

export function membershipWork(effects: Effects, endInvitations: (tx: Tx, reader: Reader) => Promise<void>, open: () => FactoryOpen) {
  async function lockWorkspace(tx: Tx, workspace: AccountId) {
    await effects.lockWorkspace(tx, workspace)
    return (await tx.query<Member>('select person_id as person, role, factory from identity_members where account_id = $1 order by person_id', [workspace])).rows
  }

  async function lock(tx: Tx, workspace: AccountId) {
    await lockMembers(tx, workspace)
    return lockWorkspace(tx, workspace)
  }

  function decide(actor: Reader, person: AccountId, role: Role | null, joining: boolean, people: Member[]): Decision {
    const by = people.find(one => one.person === actor.person)
    const target = people.find(one => one.person === person) ?? null
    if (!by || by.role === 'Guest' || (!joining && !target)) return { kind: 'refused', as: 'missing' }
    const decision = effects.membershipWrite({ ...actor, role: by.role, sole: false }, target, role)
    if (decision.kind === 'refused') return decision
    if (target?.role === 'Owner' || (joining && target)) return { kind: 'refused', as: 'forbidden' }
    return decision
  }

  async function change(tx: Tx, actor: Reader, person: AccountId, asked: Change | null, joining: boolean, people: Member[], name?: string, revision?: number): Promise<Decision> {
    const { workspace } = actor
    const target = people.find(one => one.person === person)
    const role = asked && (asked.role ?? target?.role ?? null)
    const factory = asked?.factory
    const decision = decide(actor, person, role, joining, people)
    if (decision.kind === 'refused' && decision.as === 'missing') return decision
    if (factory !== undefined && (target?.role === 'Owner' || role !== 'Member')) throw factoryNotForRole()
    if (decision.kind === 'refused') return decision
    if (role === 'Owner' || role === 'Guest') return { kind: 'refused', as: 'forbidden' }
    if (factory && !factoryOpenFor(open(), workspace)) throw factoryClosed()
    const granted = role === 'Member' && (factory ?? (target?.role === 'Member' && target.factory))
    if (revision !== undefined && revision !== await effects.profileRevision?.(tx, { workspace, person })) {
      throw new HttpError(412, 'membership_changed', 'The member’s profile changed. Check the member and try again.')
    }
    const readers = people.map(one => one.person)
    if (role === null) {
      await effects.leaving(tx, { workspace, person }, actor.person === person)
      await tx.query("delete from identity_members where account_id = $1 and person_id = $2 and role <> 'Owner'", [workspace, person])
    } else if (joining) {
      if (!await holdAccount(tx, person)) return { kind: 'refused', as: 'missing' }
      const inserted = await tx.query('insert into identity_members (account_id, person_id, role, factory) values ($1,$2,$3,$4) on conflict do nothing', [workspace, person, role, granted])
      if (!inserted.rowCount) return { kind: 'refused', as: 'missing' }
      readers.push(person)
      await effects.joined(tx, { workspace, person }, role, name, granted)
    } else {
      if (target?.role === role && target.factory === granted) return decision
      await tx.query('update identity_members set role = $3, factory = $4 where account_id = $1 and person_id = $2', [workspace, person, role, granted])
      await effects.roleChanged?.(tx, { workspace, person }, role, granted)
    }
    if (!joining && target?.role === 'Admin' && role !== 'Admin') await endInvitations(tx, { workspace, person })
    if (target && hasFactory(open(), workspace, target) && !hasFactory(open(), workspace, { role, factory: granted })) {
      await effects.factoryLost?.(tx, { workspace, person })
    }
    await advanceReaders(tx, workspace, readers)
    await effects.wake(tx, workspace)
    return decision
  }

  const locked = async (tx: Tx, workspace: AccountId) => {
    const people = await lock(tx, workspace)
    return {
      people,
      join: (by: AccountId, person: AccountId, role: Role, name?: string, factory?: boolean) => change(tx, { workspace, person: by }, person, { role, ...(factory && { factory }) }, true, people, name),
    }
  }
  const changes = {
    join: async (tx: Tx, actor: Reader, person: AccountId, role: Role) => (await locked(tx, actor.workspace)).join(actor.person, person, role),
    setMembership: async (tx: Tx, actor: Reader, person: AccountId, asked: Change, revision?: number) => change(tx, actor, person, asked, false, await lock(tx, actor.workspace), undefined, revision),
    async leave(tx: Tx, actor: Reader, person: AccountId, erase?: { rehearse: boolean; removeInvitations(): Promise<void> }, revision?: number) {
      const { workspace } = actor
      await lockDeparture(tx, workspace, person)
      await effects.beforeMembers?.(tx, workspace, person)
      const members = await lockMembers(tx, workspace)
      const decision = decide(actor, person, null, false, members)
      if (decision.kind === 'refused') return decision
      await erase?.removeInvitations()
      const verify = await effects.beforeLeaving?.(tx, workspace, person, erase?.rehearse)
      const result = await change(tx, actor, person, null, false, await lockWorkspace(tx, workspace), undefined, revision)
      if (result.kind === 'refused') throw new Error('The departure was refused after the workspace was locked.')
      await verify?.()
      return result
    },
  }
  return { changes, locked }
}
