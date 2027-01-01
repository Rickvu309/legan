import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { systemClock } from './clock.ts'
import { loadConfig, Secret, type Config } from './config.ts'
import { createDb, type Db, type Queryable, type Tx } from './db.ts'
import { diskFileStore } from './files.ts'
import { parseId, type AccountId } from './ids.ts'
import { createLog } from './log.ts'
import { unconfiguredMail } from './mail.ts'
import { migrate } from './migrate.ts'
import { moduleName, startModules, type Closing, type Module, type ModuleHandle, type Platform } from './module.ts'
import { createOutbox } from './outbox.ts'

type Rules = NonNullable<ModuleHandle['erase']>
type Step = { table: string; where: string; owned: boolean; personal: string }
type Source = Pick<Platform, 'db'> & Partial<Pick<Platform, 'clock'>>
type Who = readonly [AccountId, readonly string[], Date]
type FileRule = NonNullable<Rules['files']> & { where: string }
type EmptyRule = NonNullable<Rules['empties']>[number]
type Plan = { rules: Rules[]; steps: Step[]; empties: EmptyRule[]; signIn: string; addresses: string; locks: string[]; files: FileRule[] }

type Counts = Record<string, number>
export type Found = { rows: Counts; rawMails: number; emptied?: Counts }
type Told = { tell?: (note: string) => void; step?: (name: string) => void }
export type EraseOptions = Told & { settleMs?: number; stopMs?: number; found?: Found; asOf?: Date }

const MAX_PASSES = 5
const SETTLE_MS = 10_000
const STOP_MS = 30_000
const CLOSE_MS = 10_000
const LOOKS = 5
const LOOK_AGAIN_MS = 200
const LOOKING_MS = 1_000
const LIMITS = { work: 'erasing an account', queryMs: 600_000, lockMs: 60_000 }
const REHEARSAL_DATABASE = 'legan_erase_rehearsal'
const WHO = 'with erasing(id, addresses, as_of) as (select $1::text, $2::text[], $3::timestamptz)'
const OWN = 'account_id = (select id from erasing)'

const OWN_RULES: Rules = {
  rows: { platform_outbox: 'strpos(payload::text, (select id from erasing)) > 0 or payload->>\'address\' in (select unnest(addresses) from erasing)' },
  keeps: { platform_migrations: 'the list of applied migrations' },
}

const rulesOf = (handles: readonly ModuleHandle[]): Rules[] => [OWN_RULES, ...handles.flatMap(handle => handle.erase ?? [])]

export const keptTables = (handles: readonly ModuleHandle[]): string[] => rulesOf(handles).flatMap(rule => Object.keys(rule.keeps ?? {}))

const unknownTable = (table: string) =>
  `Table ${table} has no account_id column, so say in the erase rules of its module's index.ts how to find an account's rows (rows) or why it holds nothing of an account (keeps).`

const staysIn = (step: Step | undefined): string => (step ? `(${step.where}) is not true` : 'true')

async function planOf(db: Queryable, handles: readonly ModuleHandle[]): Promise<Plan> {
  const rules = rulesOf(handles)
  const rows = new Map(rules.flatMap(rule => Object.entries(rule.rows ?? {})))
  const personal = new Map(rules.flatMap(rule => Object.entries(rule.personal ?? {})))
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
    .map(({ name, owned }) => {
      const link = personal.get(name)
      const person = link && `${link.person} = (select id from erasing)${link.when ? ` and (${link.when})` : ''}`
      const recipient = link?.recipient && `${link.recipient} in (select unnest(addresses) from erasing)`
      const related = [person, recipient].filter(Boolean).join(' or ')
      const where = [owned && OWN, related, rows.has(name) && `(${rows.get(name)})`].filter(Boolean).join(' or ')
      return { table: name, owned, where, personal: related }
    })
    .toSorted((a, b) => depth(a.table) - depth(b.table) || Number(rows.has(b.table)) - Number(rows.has(a.table)))
  const stepOf = (table: string) => steps.find(one => one.table === table)
  const whereOf = (table: string) => {
    const step = stepOf(table)
    if (!step) throw new Error(`The erase rules read files from ${table}, which is not erased.`)
    return step.where
  }
  const signIn = rules.flatMap(rule => rule.signIn ?? []).join(' union ')
  return {
    rules,
    steps,
    empties: rules.flatMap(rule => rule.empties ?? []).map(rule => ({ ...rule, where: `(${rule.where}) and ${staysIn(stepOf(rule.table))}` })),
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

async function countFiles(db: Queryable, plan: Plan, who: Who): Promise<number> {
  let n = 0
  for (const rule of plan.files) n += (await db.query(ownKeys(rule), who)).rowCount
  return n
}

type FileRow = { id: string; key: string | null }
type Removal = { rule: FileRule; topic: string; messageKey: string; key: string }

const countIn = async (db: Queryable, { table, where }: Pick<Step, 'table' | 'where'>, who: Who): Promise<number> =>
  (await db.query<{ n: number }>(`${WHO} select count(*)::int as n from ${table} where ${where}`, who)).rows[0]?.n ?? 0

function assignments(set: EmptyRule['set'], values: unknown[], as: 'update' | 'json') {
  return Object.entries(set).map(([column, value]) => {
    const next = value !== null && typeof value === 'object' ? value.from : `$${values.push(value)}${as === 'json' ? '::text' : ''}`
    return as === 'json' ? `'${column}', ${next}` : `${column} = ${next}`
  }).join(', ')
}

async function emptyBatch(tx: Tx, empties: readonly EmptyRule[], who: Who): Promise<Counts | null> {
  const counts: Counts = {}
  for (const { table, where, set } of empties) {
    const values: unknown[] = [...who]
    const { rows: [result] } = await tx.query<{ changed: number; expected: number }>(
      `${WHO}, held as materialized (
         select tableoid, ctid from ${table} where ${where} for no key update skip locked
       ), changed as (
         update ${table} set ${assignments(set, values, 'update')}
         where (${where}) and (tableoid, ctid) in (select tableoid, ctid from held) returning 1
       )
       select (select count(*)::int from changed) as changed, (select count(*)::int from ${table} where ${where}) as expected`,
      values,
    )
    if (!result || result.changed !== result.expected) return null
    if (result.changed) counts[table] = (counts[table] ?? 0) + result.changed
  }
  return counts
}

export async function emptyRows(tx: Tx, { empties }: Pick<Plan, 'empties'>, who: Who): Promise<Counts | null> {
  if (!empties.length) return {}
  const endsAt = performance.now() + LOOKING_MS
  await tx.query('savepoint emptying')
  for (let look = 1; ; look++) {
    const counts = await emptyBatch(tx, empties, who)
    if (counts) {
      await tx.query('release savepoint emptying')
      return counts
    }
    await tx.query('rollback to savepoint emptying')
    if (look === LOOKS || performance.now() >= endsAt) {
      await tx.query('release savepoint emptying')
      return null
    }
    await sleep(LOOK_AGAIN_MS)
  }
}

async function deleteRows(db: Db, plan: Plan, who: Who): Promise<{ files: Removal[]; deleted: Counts; emptied: Counts } | null> {
  const busy = new Error('A row to empty is held by another writer.')
  return db.tx(async tx => {
    for (const lock of plan.locks) await tx.query(`${WHO} ${lock}`, who)
    for (const rule of plan.rules) if (rule.ready && !await rule.ready(tx, who[0])) return null
    const rowCounts: Counts = {}
    const deleted = new Map<FileRule, FileRow[]>()
    for (const { table, where } of plan.steps) {
      const rule = plan.files.find(one => one.table === table)
      const { rows, rowCount } = await tx.query<FileRow>(`${WHO} delete from ${table} where ${where}${rule ? ` returning id, ${rule.column} as key` : ''}`, who)
      if (rowCount) rowCounts[table] = rowCount
      if (rule) deleted.set(rule, rows)
    }
    const files: Removal[] = []
    for (const [rule, rows] of deleted) {
      for (const file of await rule.remember(tx, rows)) files.push({ rule, ...file })
    }
    const emptied = await emptyRows(tx, plan, who)
    if (!emptied) throw busy
    return { files, deleted: rowCounts, emptied }
  }).catch((error: unknown) => {
    if (error === busy) return null
    throw error
  })
}

const sumOf = (counts: Record<string, number> = {}): number => Object.values(counts).reduce((sum, n) => sum + n, 0)
const totalOf = (found: Found): number => sumOf(found.rows) + sumOf(found.emptied)

export async function countAccount({ db, clock = systemClock }: Source, handles: readonly ModuleHandle[], accountId: AccountId, asOf = clock.now()): Promise<Found> {
  return db.tx(async tx => {
    await tx.query('set transaction isolation level repeatable read, read only')
    const plan = await planOf(tx, handles)
    const who: Who = [accountId, await addressesOf(tx, plan, accountId), asOf]
    const rows: Record<string, number> = {}
    for (const step of plan.steps) {
      const n = await countIn(tx, step, who)
      if (n) rows[step.table] = n
    }
    const emptied: Record<string, number> = {}
    for (const rule of plan.empties) {
      const n = await countIn(tx, rule, who)
      if (n) emptied[rule.table] = (emptied[rule.table] ?? 0) + n
    }
    return { rows, rawMails: await countFiles(tx, plan, who), ...(sumOf(emptied) > 0 && { emptied }) }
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

function addCounts(total: Counts, counts: Counts) {
  for (const [table, n] of Object.entries(counts)) total[table] = (total[table] ?? 0) + n
}

async function release(plan: Plan, accountId: AccountId, asOf: Date, rehearse: boolean) {
  const rows: Counts = {}
  for (const rule of plan.rules) if (rule.release) addCounts(rows, await rule.release(accountId, asOf, rehearse))
  return rows
}

export async function eraseAccount(platform: Source & Pick<Platform, 'files' | 'log'>, handles: readonly ModuleHandle[], accountId: AccountId, { settleMs = SETTLE_MS, stopMs = STOP_MS, found: counted, asOf = (platform.clock ?? systemClock).now(), tell = () => {}, step = () => {} }: EraseOptions = {}): Promise<Found> {
  const { db, files } = platform
  const plan = await planOf(db, handles)
  const { rawMails } = counted ?? (await countAccount(platform, handles, accountId, asOf))
  const rows = await release(plan, accountId, asOf, false)
  const emptied: Counts = {}
  step('signing the person out and disconnecting their bot')
  const closing: Closing = { again: false, leftMs: CLOSE_MS, untold: new Set() }
  for (const handle of handles) await handle.erase?.close?.(accountId, tell, closing)
  closing.again = true
  step('stopping their runs and computers')
  for (const handle of handles.toReversed()) await handle.erase?.stop?.(accountId, stopMs)
  for (let pass = 1; ; pass++) {
    if (pass > 1) addCounts(rows, await release(plan, accountId, asOf, false))
    const addresses = await addressesOf(db, plan, accountId)
    await closeAgain(platform.log, handles, accountId, tell, closing)
    const who: Who = [accountId, [...new Set([...addresses, ...await addressesOf(db, plan, accountId)])], asOf]
    step('deleting the rows')
    const removed = await deleteRows(db, plan, who)
    if (removed) {
      addCounts(rows, removed.deleted)
      addCounts(emptied, removed.emptied)
    }
    if (removed?.files.length) {
      step('removing raw mail')
      let failed = 0
      for (const { rule, key, topic, messageKey } of removed.files) {
        try {
          await rule.remove(key)
        } catch (error) {
          platform.log.error('account.file_not_removed', { error: error instanceof Error ? error.name : 'unknown' })
          failed++
          continue
        }
        await db.query('delete from platform_outbox where topic = $1 and key = $2', [topic, messageKey])
      }
      if (failed) tell(`${failed} raw mail ${failed === 1 ? 'file' : 'files'} could not be removed yet. The server keeps trying.`)
    }
    step('deleting the files and looking for late writes')
    if (removed) await files.removeFolder(accountId)
    await sleep(settleMs)
    if (!totalOf(await countAccount(platform, handles, accountId, asOf))) break
    if (pass === MAX_PASSES) throw new Error(`Something still writes for this account after ${MAX_PASSES} passes. Run the erase again.`)
  }
  await files.removeFolder(accountId)
  const cleared = sumOf(emptied)
  platform.log.info('account.erased', { accountId, rows: sumOf(rows), rawMails, ...(cleared && { emptied: cleared }) })
  return { rows, rawMails, ...(cleared && { emptied }) }
}

type Census = { owned: Map<string, number>; whole: Map<string, number>; shares: Map<AccountId, Map<string, number>> }

async function countEach(db: Queryable, steps: readonly Step[], whereOf: (step: Step) => string, who: Who): Promise<Map<string, number>> {
  if (!steps.length) return new Map()
  const { rows } = await db.query<{ name: string; n: number }>(`${WHO} ${steps.map(step => `select '${step.table}' as name, count(*)::int as n from ${step.table} where ${whereOf(step)}`).join(' union all ')}`, who)
  return new Map(rows.map(({ name, n }) => [name, n]))
}

async function censusOf(db: Queryable, plan: Plan, who: Who, others: readonly AccountId[]): Promise<Census> {
  const owned = plan.steps.filter(step => step.owned)
  const unowned = plan.steps.filter(step => !step.owned)
  const shares: Census['shares'] = new Map()
  for (const other of others) shares.set(other, await countEach(db, unowned, step => step.where, [other, await addressesOf(db, plan, other), who[2]]))
  return {
    owned: await countEach(db, owned, step => 'account_id is not null and account_id <> (select id from erasing)' + (step.personal ? ` and (${step.personal}) is not true` : ''), who),
    whole: await countEach(db, unowned, () => 'true', who),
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

async function rowsThatStay(db: Queryable, plan: Plan, who: Who, as: 'they are' | 'emptied'): Promise<Map<string, string>> {
  const states = new Map<string, string>()
  const tables = new Set(plan.empties.map(rule => rule.table))
  for (const step of plan.steps) if (step.personal) tables.add(step.table)
  for (const table of tables) {
    const rules = as === 'emptied' ? plan.empties.filter(rule => rule.table === table) : []
    const values: unknown[] = [...who]
    const changes = rules.map(({ where, set }) => {
      const namesPerson = Object.keys(set).map(column => `${column}::text = (select id from erasing)`).join(' or ')
      return `case when (${where}) and (${namesPerson}) then jsonb_build_object(${assignments(set, values, 'json')}) else '{}'::jsonb end`
    })
    const row = [`to_jsonb(${table})`, ...changes].join(' || ')
    const { rows } = await db.query<{ state: string }>(
      `${WHO} select count(*) || ' ' || coalesce(md5(string_agg(one, '' order by one)), '') as state
       from (select md5((${row})::text) as one from ${table} where ${staysIn(plan.steps.find(step => step.table === table))}) kept`,
      values,
    )
    states.set(table, rows[0]?.state ?? '')
  }
  return states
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
  const asOf = platform.clock.now()
  const found = await countAccount(platform, handles, accountId, asOf)
  if (mode === 'count') return { outcome: totalOf(found) ? 'counted' : 'no_account', ...found }
  if (mode !== 'again' && !totalOf(found)) return { outcome: 'no_account' }
  if (mode === 'confirm' || mode === 'erase') step('checking the address')
  if ((mode === 'confirm' || mode === 'erase') && !(addressHash && (await ownsAddress(platform, handles, accountId, addressHash)))) return { outcome: 'wrong_address' }
  if (mode === 'confirm') return { outcome: 'confirmed' }
  if (mode !== 'rehearse') return { outcome: 'erased', ...(await eraseAccount(platform, handles, accountId, { found, tell, step, asOf })) }
  const plan = await planOf(platform.db, handles)
  const released = await release(plan, accountId, asOf, true)
  const remaining = sumOf(released) ? await countAccount(platform, handles, accountId, asOf) : found
  step('counting the rows of other accounts')
  const others = await otherAccounts(platform.db, plan, accountId)
  const who: Who = [accountId, await addressesOf(platform.db, plan, accountId), asOf]
  const before = await censusOf(platform.db, plan, who, others)
  const expected = await rowsThatStay(platform.db, plan, who, 'emptied')
  const erased = await eraseAccount(platform, handles, accountId, { settleMs: 0, stopMs: 0, found: remaining, step, asOf })
  addCounts(erased.rows, released)
  step('comparing the rows of other accounts')
  const wrong = wronglyDeleted(before, await censusOf(platform.db, plan, who, others), remaining)
  if (wrong.length) throw new Error(`The rehearsal deleted rows that are not this account's in ${wrong.join(', ')}. Correct the erase rule of the module that owns the table.`)
  const kept = await rowsThatStay(platform.db, plan, who, 'they are')
  const changed = [...expected].flatMap(([table, state]) => (kept.get(table) === state ? [] : [table])).toSorted()
  if (changed.length) throw new Error(`The rehearsal changed more than the values to empty in ${changed.join(', ')}. Correct the erase rule of the module that owns the table.`)
  return { outcome: 'erased', ...erased }
}

export function rehearseAccount(platform: Platform, modules: readonly Module[], accountId: AccountId): Promise<EraseAnswer> {
  return answerOf(platform, modules, 'rehearse', accountId, undefined, { tell: () => {}, step: () => {} })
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
