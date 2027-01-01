import type { AccountId, MachineId, Queryable } from '../../../platform/index.ts'

export { CHECKS_BUILDS_FROM, CODE_FROM, CODEX_ADDRESS_FROM, COMPARES_FROM, HUB_ACCOUNT_FROM, HUB_CODEX_FROM, HUB_ENDS_GUESTS_FROM, HUB_GUESTS_FROM, HUB_JOBS_FROM, HUB_MOVES_FROM, LENDS_CODEX_FROM, SHARED_FROM, SOURCES_FROM, TESTS_FROM } from '../install.ts'

export const SHARED_REPORT = {
  sharedLinux: true,
  agents: [{ id: 'codex', name: 'Codex', version: '0.180.0', model: 'gpt-5.4-mini' }],
  sources: [{ id: 'work-local', agent: 'codex', name: 'Local model', kind: 'local', host: '127.0.0.1', model: 'gpt-5.4-mini', rev: 1 }],
}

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

export async function permitsOf(db: Queryable, run: string): Promise<{ all: number; open: number }> {
  const { rows } = await db.query<{ all: number; open: number }>('select count(*)::int as "all", count(*) filter (where ended_at is null)::int as open from machines_grants where run_id = $1', [run])
  return rows[0]!
}
