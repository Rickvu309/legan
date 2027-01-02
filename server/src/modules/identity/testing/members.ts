import type { AccountId, Queryable } from '../../../platform/index.ts'

type Role = 'Owner' | 'Admin' | 'Member' | 'Guest'

type TestMembers = {
  onDelete(): Promise<unknown>
  clearInvitations(): Promise<unknown>
  hasInvitation(tx: Queryable): Promise<boolean>
  limitToOne(): Promise<unknown>
  allowSeveral(): Promise<unknown>
  join(person: AccountId, role: Role, q?: Queryable): Promise<unknown>
  leave(person: AccountId): Promise<unknown>
  setRole(person: AccountId, role: Role): Promise<unknown>
  availableForChange(person: AccountId): Promise<boolean>
  revisions(): Promise<Map<AccountId, string>>
}

export function membersFor(db: Queryable, workspace: AccountId): TestMembers {
  return {
    onDelete: () => db.query('create trigger check_departure after delete on identity_members for each row execute function after_member_delete()'),
    clearInvitations: () => db.query('delete from identity_invitations where account_id = $1', [workspace]),
    hasInvitation: async tx => (await tx.query('select 1 from identity_invitations where account_id = $1', [workspace])).rowCount > 0,
    limitToOne: () => db.query('alter table identity_members add constraint identity_members_one_per_workspace unique (account_id)'),
    allowSeveral: () => db.query('alter table identity_members drop constraint if exists identity_members_one_per_workspace'),
    join: (person, role, q = db) => q.query('insert into identity_members (account_id, person_id, role) values ($1,$2,$3)', [workspace, person, role]),
    leave: person => db.query('delete from identity_members where account_id = $1 and person_id = $2', [workspace, person]),
    setRole: (person, role) => db.query('update identity_members set role = $3 where account_id = $1 and person_id = $2', [workspace, person, role]),
    availableForChange: async person => (await db.query("select person_id from identity_members where account_id = $1 and person_id = $2 for update skip locked", [workspace, person])).rowCount === 1,
    async revisions() {
      const { rows } = await db.query<{ person: AccountId; revision: string }>('select person_id as person, revision from identity_reader_revisions where account_id = $1', [workspace])
      return new Map(rows.map(row => [row.person, row.revision]))
    },
  }
}

export async function fixtureAccounts(db: Queryable, ...people: AccountId[]): Promise<void> {
  await db.query(
    "insert into identity_accounts (id, email, created_at) select id, id || '@fixture.test', now() from unnest($1::text[]) id on conflict do nothing",
    [people],
  )
}

export async function fixtureMember(db: Queryable, accountId: AccountId, person: AccountId): Promise<void> {
  await fixtureAccounts(db, accountId, person)
  await db.query('insert into identity_workspaces (account_id, slug, name, created_at, updated_at) values ($1, $1, \'Studio\', now(), now()) on conflict do nothing', [accountId])
  await db.query("insert into identity_members (account_id, person_id, role) values ($1, $1, 'Owner'), ($1, $2, 'Member') on conflict do nothing", [accountId, person])
  await db.query('update identity_workspaces set shared_at = null where account_id = $1 and slug = $1', [accountId])
}
