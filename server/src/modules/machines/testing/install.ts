import type { AccountId, MachineId, Queryable } from '../../../platform/index.ts'

export { CHECKS_BUILDS_FROM, CODE_FROM, CODEX_ADDRESS_FROM, COMPARES_FROM, HUB_ACCOUNT_FROM, HUB_CODEX_FROM, HUB_ENDS_GUESTS_FROM, HUB_GUESTS_FROM, HUB_JOBS_FROM, HUB_MOVES_FROM, LENDS_CODEX_FROM, SOURCES_FROM, TESTS_FROM } from '../install.ts'

export const oneBefore = (version: string): string => {
  const [major = 0, minor = 0, patch = 0] = version.split('.').map(Number)
  return patch > 0 ? `${major}.${minor}.${patch - 1}` : `${major}.${minor - 1}.999`
}

export async function ownedBy(db: Queryable, machineId: MachineId, person: AccountId | null): Promise<AccountId | null> {
  const { rows } = await db.query<{ was: AccountId | null }>(
    'update machines_computers now set owner_id = $2 from (select id, owner_id as was from machines_computers where id = $1 for update) before where now.id = before.id returning before.was',
    [machineId, person],
  )
  return rows[0]?.was ?? null
}
