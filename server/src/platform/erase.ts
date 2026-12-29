import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { systemClock } from './clock.ts'
import { loadConfig, Secret, type Config } from './config.ts'
import { createDb, type Db, type Queryable } from './db.ts'
import { diskFileStore } from './files.ts'
import { parseId, type AccountId } from './ids.ts'
import { createLog } from './log.ts'
import { unconfiguredMail } from './mail.ts'
import { migrate } from './migrate.ts'
import { moduleName, startModules, type Closing, type Module, type ModuleHandle, type Platform } from './module.ts'
import { createOutbox } from './outbox.ts'

type Rules = NonNullable<ModuleHandle['erase']>
type Step = { table: string; where: string; owned: boolean }
type FileRule = NonNullable<Rules['files']> & { where: string }
type Plan = { steps: Step[]; signIn: string; addresses: string; locks: string[]; files: FileRule[] }

export type Found = { rows: Record<string, number>; rawMails: number }
type Told = { tell?: (note: string) => void; step?: (name: string) => void }
export type EraseOptions = Told & { settleMs?: number; stopMs?: number; found?: Found }

const MAX_PASSES = 5
const SETTLE_MS = 10_000
const STOP_MS = 30_000
const CLOSE_MS = 10_000
const LIMITS = { work: 'erasing an account', queryMs: 600_000, lockMs: 60_000 }
const REHEARSAL_DATABASE = 'legan_erase_rehearsal'
const WHO = 'with erasing(id, addresses) as (select $1::text, $2::text[])'
const OWN = 'account_id = (select id from erasing)'

const OWN_RULES: Rules = {
  rows: { platform_outbox: 'strpos(payload::text, (select id from erasing)) > 0 or payload->>\'address\' in (select unnest(addresses) from erasing)' },
  keeps: { platform_migrations: 'the list of applied migrations' },
}

const rulesOf = (handles: readonly ModuleHandle[]): Rules[] => [OWN_RULES, ...handles.flatMap(handle => handle.erase ?? [])]

export const keptTables = (handles: readonly ModuleHandle[]): string[] => rulesOf(handles).flatMap(rule => Object.keys(rule.keeps ?? {}))

const unknownTable = (table: string) =>
  `Table ${table} has no account_id column, so say in the erase rules of its module's index.ts how to find an account's rows (rows) or why it holds nothing of an account (keeps).`

async function planOf(db: Queryable, handles: readonly ModuleHandle[]): Promise<Plan> {
  const rules = rulesOf(handles)
  const rows = new Map(rules.flatMap(rule => Object.entries(rule.rows ?? {})))
  const keeps = new Set(keptTables(handles))
  const { rows: tables } = await db.query<{ name: string; owned: boolean }>(
    `select t.table_name as name, exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t.table_name and c.column_name = 'account_id') as owned
     from information_schema.tables t where t.table_schema = 'public' and t.table_type = 'BASE TABLE' order by t.table_name`,
  )
  const unknown = tables.find(({ name, owned }) => !owned && !rows.has(name) && !keeps.has(name))
  if (unknown) throw new Error(unknownTable(unknown.name))
  const { rows: links } = await db.query<{ child: string; parent: string }>(
    `select c.relname as child, p.relname as parent from pg_constraint f join pg_class c on c.oid = f.conrelid join pg_class p on p.oid = f.confrelid
     where f.contype = 'f' and f.conrelid <> f.confrelid and f.connamespace = 'public'::regnamespace`,
  )
  const depths = new Map<string, number>()
  const depth = (table: string, below: readonly string[] = []): number => {
    if (below.includes(table)) throw new Error(`The foreign keys of ${table} go in a circle, so there is no order to delete in.`)
    const known = depths.get(table) ?? Math.max(-1, ...links.filter(link => link.parent === table).map(link => depth(link.child, [...below, table]))) + 1
    depths.set(table, known)
    return known
  }
  const steps = tables
    .filter(({ name, owned }) => owned || rows.has(name))
    .map(({ name, owned }) => ({ table: name, owned, where: [...(owned ? [OWN] : []), ...(rows.has(name) ? [`(${rows.get(name)})`] : [])].join(' or ') }))
    .toSorted((a, b) => depth(a.table) - depth(b.table) || Number(rows.has(b.table)) - Number(rows.has(a.table)))
  const whereOf = (table: string) => {
    const step = steps.find(one => one.table === table)
    if (!step) throw new Error(`The erase rules read files from ${table}, which is not erased.`)
    return step.where
  }
  const signIn = rules.flatMap(rule => rule.signIn ?? []).join(' union ')
  return {
    steps,
    signIn,
    addresses: [signIn, ...rules.map(rule => rule.addresses)].filter(Boolean).join(' union '),
    locks: [...rules.flatMap(rule => rule.lockFirst ?? []), ...rules.toReversed().flatMap(rule => rule.lock ?? [])],
    files: rules.flatMap(({ files }) => (files ? [{ ...files, where: whereOf(files.table) }] : [])),
  }
}

async function addressesOf(db: Queryable, plan: Plan, accountId: AccountId): Promise<string[]> {
  if (!plan.addresses) return []
  const { rows } = await db.query<{ address: string }>(
    `with owned(account_id, address) as (${plan.addresses}) select distinct address from owned where account_id = $1 and address not in (select address from owned where account_id <> $1)`,
    [accountId],
  )
  return rows.map(row => row.address)
}

const ownKeys = ({ table, column, where }: FileRule) =>
  `${WHO} select distinct ${column} as key from ${table} where (${where}) and ${column} is not null except select ${column} from ${table} where (${where}) is not true`

async function countFiles(db: Queryable, plan: Plan, who: readonly unknown[]): Promise<number> {
  let n = 0
  for (const rule of plan.files) n += (await db.query(ownKeys(rule), who)).rowCount
  return n
}

async function removeFile(db: Db, files: Platform['files'], rule: FileRule, key: string, who: readonly unknown[]): Promise<void> {
  await db.tx(async tx => {
    await rule.lock(tx, key)
    const others = await tx.query(`${WHO} select 1 from ${rule.table} where ${rule.column} = $3 and (${rule.where}) is not true limit 1`, [...who, key])
    if (!others.rowCount) await files.remove(key)
  })
}

async function removeFiles(db: Db, files: Platform['files'], plan: Plan, who: readonly unknown[]): Promise<void> {
  for (const rule of plan.files) {
    for (const { key } of (await db.query<{ key: string }>(ownKeys(rule), who)).rows) await removeFile(db, files, rule, key, who)
  }
}

async function deleteRows(db: Db, plan: Plan, who: readonly unknown[]): Promise<Array<{ rule: FileRule; key: string }>> {
  return db.tx(async tx => {
    for (const lock of plan.locks) await tx.query(`${WHO} ${lock}`, who)
    const files: Array<{ rule: FileRule; key: string }> = []
    for (const { table, where } of plan.steps) {
      const rule = plan.files.find(one => one.table === table)
      const { rows } = await tx.query<{ key: string | null }>(`${WHO} delete from ${table} where ${where}${rule ? ` returning ${rule.column} as key` : ''}`, who)
      if (rule) for (const key of new Set(rows.map(row => row.key))) if (key !== null) files.push({ rule, key })
    }
    return files
  })
}

const totalOf = (found: Found): number => Object.values(found.rows).reduce((sum, n) => sum + n, 0)

export async function countAccount({ db }: Pick<Platform, 'db'>, handles: readonly ModuleHandle[], accountId: AccountId): Promise<Found> {
  return db.tx(async tx => {
    await tx.query('set transaction isolation level repeatable read, read only')
    const plan = await planOf(tx, handles)
    const who = [accountId, await addressesOf(tx, plan, accountId)]
    const rows: Record<string, number> = {}
    for (const { table, where } of plan.steps) {
      const n = (await tx.query<{ n: number }>(`${WHO} select count(*)::int as n from ${table} where ${where}`, who)).rows[0]?.n ?? 0
      if (n) rows[table] = n
    }
    return { rows, rawMails: await countFiles(tx, plan, who) }
  })
}

export async function ownsAddress({ db }: Pick<Platform, 'db'>, handles: readonly ModuleHandle[], accountId: AccountId, hash: string): Promise<boolean> {
  const { signIn } = await planOf(db, handles)
  if (!signIn) return false
  const { rows } = await db.query<{ address: string }>(`with owned(account_id, address) as (${signIn}) select address from owned where account_id = $1`, [accountId])
  return rows.some(({ address }) => createHash('sha256').update(address).digest('hex') === hash)
}

async function closeAgain(log: Platform['log'], handles: readonly ModuleHandle[], accountId: AccountId, tell: (note: string) => void, closing: Closing): Promise<void> {
  for (const handle of handles) {
    try {
      await handle.erase?.close?.(accountId, tell, closing)
    } catch (error) {
      log.error('account.close_failed', { module: moduleName(handle), error: error instanceof Error ? error.name : 'unknown' })
    }
  }
}

export async function eraseAccount(platform: Pick<Platform, 'db' | 'files' | 'log'>, handles: readonly ModuleHandle[], accountId: AccountId, { settleMs = SETTLE_MS, stopMs = STOP_MS, found: counted, tell = () => {}, step = () => {} }: EraseOptions = {}): Promise<Found> {
  const { db, files } = platform
  const plan = await planOf(db, handles)
  const found = counted ?? (await countAccount(platform, handles, accountId))
  step('signing the person out and disconnecting their bot')
  const closing: Closing = { again: false, leftMs: CLOSE_MS, untold: new Set() }
  for (const handle of handles) await handle.erase?.close?.(accountId, tell, closing)
  closing.again = true
  step('stopping their runs and computers')
  for (const handle of handles.toReversed()) await handle.erase?.stop?.(accountId, stopMs)
  for (let pass = 1; ; pass++) {
    const addresses = await addressesOf(db, plan, accountId)
    step('removing raw mail')
    await removeFiles(db, files, plan, [accountId, addresses])
    await closeAgain(platform.log, handles, accountId, tell, closing)
    const who = [accountId, [...new Set([...addresses, ...await addressesOf(db, plan, accountId)])]]
    step('deleting the rows')
    for (const { rule, key } of await deleteRows(db, plan, who)) await removeFile(db, files, rule, key, who)
    step('deleting the files and looking for late writes')
    await files.removeFolder(accountId)
    await sleep(settleMs)
    if (!totalOf(await countAccount(platform, handles, accountId))) break
    if (pass === MAX_PASSES) throw new Error(`Something still writes for this account after ${MAX_PASSES} passes. Run the erase again.`)
  }
  await files.removeFolder(accountId)
  platform.log.info('account.erased', { accountId, rows: totalOf(found), rawMails: found.rawMails })
  return found
}

type Census = { owned: Map<string, number>; whole: Map<string, number>; shares: Map<AccountId, Map<string, number>> }

async function countEach(db: Queryable, steps: readonly Step[], whereOf: (step: Step) => string, who: readonly unknown[]): Promise<Map<string, number>> {
  if (!steps.length) return new Map()
  const { rows } = await db.query<{ name: string; n: number }>(`${WHO} ${steps.map(step => `select '${step.table}' as name, count(*)::int as n from ${step.table} where ${whereOf(step)}`).join(' union all ')}`, who)
  return new Map(rows.map(({ name, n }) => [name, n]))
}

async function censusOf(db: Queryable, plan: Plan, accountId: AccountId, others: readonly AccountId[]): Promise<Census> {
  const owned = plan.steps.filter(step => step.owned)
  const unowned = plan.steps.filter(step => !step.owned)
  const shares: Census['shares'] = new Map()
  for (const other of others) shares.set(other, await countEach(db, unowned, step => step.where, [other, await addressesOf(db, plan, other)]))
  return {
    owned: await countEach(db, owned, () => 'account_id is not null and account_id <> (select id from erasing)', [accountId, []]),
    whole: await countEach(db, unowned, () => 'true', [accountId, []]),
    shares,
  }
}

const lost = (was: ReadonlyMap<string, number>, is: ReadonlyMap<string, number> | undefined) => [...was].flatMap(([table, n]) => ((is?.get(table) ?? 0) < n ? [table] : []))

function wronglyDeleted(before: Census, after: Census, found: Found): string[] {
  return [
    ...new Set([
      ...lost(before.owned, after.owned),
      ...[...before.whole].flatMap(([table, n]) => (n - (after.whole.get(table) ?? 0) === (found.rows[table] ?? 0) ? [] : [table])),
      ...[...before.shares].flatMap(([other, share]) => lost(share, after.shares.get(other))),
    ]),
  ].toSorted()
}

async function otherAccounts(db: Queryable, { signIn }: Plan, accountId: AccountId): Promise<AccountId[]> {
  if (!signIn) return []
  const { rows } = await db.query<{ account_id: AccountId }>(`with owned(account_id, address) as (${signIn}) select distinct account_id from owned where account_id <> $1`, [accountId])
  return rows.map(row => row.account_id)
}

function rehearsalOf(config: Config, filesDir: string): Config {
  const url = new URL(config.databaseUrl.reveal())
  url.pathname = `/${REHEARSAL_DATABASE}`
  return { ...config, databaseUrl: new Secret(url.href), filesDir, channels: { ...config.channels, tokenKey: null, worker: false } }
}

const MODES = ['count', 'rehearse', 'confirm', 'erase', 'again'] as const
type Mode = (typeof MODES)[number]
export type EraseAnswer = { outcome: 'counted' | 'confirmed' | 'erased' | 'no_account' | 'wrong_address' } & Partial<Found>

async function answerOf(platform: Platform, modules: readonly Module[], mode: Mode, accountId: AccountId, addressHash: string | undefined, { tell, step }: Required<Told>): Promise<EraseAnswer> {
  if (mode === 'rehearse') {
    step('bringing the copy up to date')
    await migrate(platform.db, modules)
  }
  const handles = startModules(modules, platform)
  step('counting the rows of the account')
  const found = await countAccount(platform, handles, accountId)
  if (mode === 'count') return { outcome: totalOf(found) ? 'counted' : 'no_account', ...found }
  if (mode !== 'again' && !totalOf(found)) return { outcome: 'no_account' }
  if (mode === 'confirm' || mode === 'erase') step('checking the address')
  if ((mode === 'confirm' || mode === 'erase') && !(addressHash && (await ownsAddress(platform, handles, accountId, addressHash)))) return { outcome: 'wrong_address' }
  if (mode === 'confirm') return { outcome: 'confirmed' }
  if (mode !== 'rehearse') return { outcome: 'erased', ...(await eraseAccount(platform, handles, accountId, { found, tell, step })) }
  const plan = await planOf(platform.db, handles)
  step('counting the rows of other accounts')
  const others = await otherAccounts(platform.db, plan, accountId)
  const before = await censusOf(platform.db, plan, accountId, others)
  await eraseAccount(platform, handles, accountId, { settleMs: 0, stopMs: 0, found, step })
  step('comparing the rows of other accounts')
  const wrong = wronglyDeleted(before, await censusOf(platform.db, plan, accountId, others), found)
  if (wrong.length) throw new Error(`The rehearsal deleted rows that are not this account's in ${wrong.join(', ')}. Correct the erase rule of the module that owns the table.`)
  return { outcome: 'erased', ...found }
}

export async function runErase(modules: readonly Module[], env: Record<string, string | undefined>, [mode, id, addressHash]: readonly string[], { tell = () => {}, step = () => {} }: Told = {}): Promise<EraseAnswer> {
  const accountId = parseId('acct', id ?? '')
  const known = MODES.find(one => one === mode)
  if (!accountId || !known) throw new Error(`Pass one of ${MODES.join(', ')}, then an account id.`)
  const live = loadConfig(env)
  if (live.s3) throw new Error('The files are in S3, and the erase only knows files on the disk.')
  const scratch = await mkdtemp(join(tmpdir(), 'legan-erase-'))
  const config = known === 'rehearse' ? rehearsalOf(live, scratch) : { ...live, channels: { ...live.channels, worker: false } }
  const log = createLog({ level: 'warn' })
  const db = createDb(config.databaseUrl, log, LIMITS)
  const shutdown = new AbortController()
  const outbox = createOutbox({ db, clock: systemClock, log })
  try {
    return await answerOf({ config, db, log, clock: systemClock, outbox, files: diskFileStore(config.filesDir), mail: unconfiguredMail, shutdown: shutdown.signal, every: () => {} }, modules, known, accountId, addressHash, { tell, step })
  } finally {
    shutdown.abort()
    await db.close()
    await rm(scratch, { recursive: true, force: true })
  }
}
