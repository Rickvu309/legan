import { parseArgs } from 'node:util'
import { bytes } from './data/files.mjs'
import { MINUTE, failure, railway, sshArgs } from './data/railway.mjs'
import { guarded } from './data/report.mjs'

export const summary = 'changelog: count the change log of the live database, read-only: its size, the changes of each collection and how many of them are old'

const COLLECTIONS = [
  'people teams labels projects initiatives issues documents savedViews inbox runs agentSessions invites orgViews automations computers agentRuns documentVersions',
  'channelMessages reviews sessions connections labelGroups templates invoices auditLog documentTemplates documentGuidelines deckTemplates deletedDocuments library updates',
  'requirements blueprints factoryRevisions workOrders workAttempts workReviews specProposals guidanceNotes workDeliveries checkTries agentAccounts hubs aiSources hubUses hubPlans',
  'factoryPhases factoryComments factorySuggestions testCases testRuns testResults feedback feedbackThemes workspace agent favorites issuesList inboxView searchView projectsView',
  'initiativesView viewsView recents workView documentView agentModel agentStarred sidebar computer channels reviewsPending settings importJob pins factoryViews activity',
  'homeDocumentViews orgPeople accessRequests automationRuns teamActivity labelMeta drafts storeValues storeOrder',
].join(' ').split(' ')
const OTHER = 'other'
const OLD_DAYS = 90
const WAIT_MINUTES = 7

const list = names => names.map(name => `'${name}'`).join(', ')
const stored = ['seq', 'account_id', 'collection', 'id', 'op', 'data', 'rev', 'origin', 'mutation_id', 'created_at'].map(column => `coalesce(pg_column_size(c.${column}), 0)`).join(' + ')

const PARTS = {
  size: `select 'size', pg_table_size('workspace_changes'), pg_indexes_size('workspace_changes'), pg_table_size('workspace_mutations'), pg_indexes_size('workspace_mutations')`,
  rows: `select 'rows', (select count(*) from workspace_changes), (select count(*) from workspace_mutations)`,
  collections: `select 'collections', case when c.collection in (${list(COLLECTIONS)}) then c.collection else '${OTHER}' end, count(*), sum(${stored}), count(*) filter (where c.rev = r.rev)
from workspace_changes c left join workspace_records r using (account_id, collection, id) group by 2 order by 2`,
  old: `select 'old', count(*), coalesce(sum(${stored}), 0)
from workspace_changes c join workspace_records r using (account_id, collection, id)
where c.origin = 'browser' and c.collection in ('inbox', 'labels', 'savedViews', 'storeValues') and not (c.collection = 'storeValues' and c.id = 'settings')
and c.created_at < now() - interval '${OLD_DAYS} days' and not r.deleted and c.rev < r.rev
and c.seq < (select max(seq) from workspace_changes where account_id = c.account_id)`,
  workspaces: `select 'workspaces', coalesce(greatest(0, floor(extract(epoch from now() - min(oldest)) / 86400)), 0), count(*), coalesce(max(changes), 0)
from (select count(*) as changes, min(created_at) as oldest from workspace_changes group by account_id) one`,
}

const SCRIPT = `set -eu
export PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=60s -c lock_timeout=2s -c max_parallel_workers_per_gather=0'
psql -X -q -At -F ' ' -v VERBOSITY=sqlstate <<'SQL'
begin transaction isolation level repeatable read read only;
${Object.entries(PARTS).map(([part, sql]) => `savepoint part;\n${sql};\n\\echo done ${part} :SQLSTATE\nrollback to savepoint part;`).join('\n')}
commit;
SQL
`

export async function run(argv, io) {
  let values
  try {
    ({ values } = parseArgs({ args: argv, options: { json: { type: 'boolean' } } }))
  } catch (error) {
    io.err(error.message)
    io.err('Usage: node ci/ops.mjs changelog [--json]')
    return 2
  }
  return guarded(io, values.json, report => count(report, io.env))
}

function heard(stdout) {
  const rows = {}
  const states = {}
  for (const line of stdout.split('\n').map(one => one.trim())) {
    const [, ended, state] = /^done ([a-z]+) ([0-9A-Z]{5})$/.exec(line) ?? []
    if (ended) states[ended] = state
    const [, part, name, numbers] = /^([a-z]+)(?: ([A-Za-z]+))?((?: \d+)+)$/.exec(line) ?? []
    if (Object.hasOwn(PARTS, part ?? '') && (!name || name === OTHER || COLLECTIONS.includes(name))) (rows[part] ??= []).push([name, ...numbers.trim().split(' ').map(Number)])
  }
  return { rows, states }
}

function whyNot(state) {
  if (!state || state === '00000') return 'no answer came'
  return { '57014': 'took too long', '55P03': 'the table was locked' }[state] ?? `the database answered ${state}`
}

const say = {
  size: ([[, table, indexes, answers, answerIndexes]]) => [['size', `workspace_changes ${bytes(table)} and ${bytes(indexes)} of indexes, workspace_mutations ${bytes(answers)} and ${bytes(answerIndexes)} of indexes`], { changes: { table, indexes }, mutations: { table: answers, indexes: answerIndexes } }],
  rows: ([[, changes, mutations]]) => [['rows', `${changes} in workspace_changes, ${mutations} in workspace_mutations`], { changes, mutations }],
  old: ([[, changes, size]]) => [['old', `${changes} changes, ${bytes(size)}: a browser made them in inbox, labels, savedViews or storeValues more than ${OLD_DAYS} days ago, and a newer revision is there`], { changes, bytes: size }],
  workspaces: ([[, oldestDays, workspaces, most]]) => [['workspaces', `${workspaces} with changes, ${most} changes in the largest, the oldest change is ${oldestDays} days old`], { workspaces, most, oldestDays }],
}

async function count(report, env) {
  const result = await railway(sshArgs('postgres', SCRIPT), { env, timeoutMs: WAIT_MINUTES * MINUTE })
  const { rows, states } = heard(result.stdout)
  const counts = {}
  const missing = []
  for (const part of Object.keys(PARTS)) {
    if (states[part] !== '00000' || (!rows[part] && part !== 'collections')) {
      missing.push(part)
      report.step('failed', part, `not counted: ${whyNot(states[part])}`)
    } else if (part === 'collections') {
      counts[part] = Object.fromEntries((rows[part] ?? []).map(([name, changes, size, current]) => [name, { changes, bytes: size, current }]))
      for (const [name, one] of Object.entries(counts[part])) report.step('ok', name, `${one.changes} changes, ${bytes(one.bytes)}, ${one.current} of them the current revision`)
    } else {
      const [line, numbers] = say[part](rows[part])
      report.step('ok', ...line)
      counts[part] = numbers
    }
  }
  const failed = result.code !== 0 || result.timedOut
  if (failed) report.step('failed', 'answer', failure('railway ssh --service postgres', result, WAIT_MINUTES))
  const line = missing.length ? `${missing.length} of ${Object.keys(PARTS).length} counts are missing: ${missing.join(', ')}` : 'The change log is counted'
  return report.finish(missing.length || failed ? 1 : 0, `${line}. Nothing was changed.`, { counts, missing })
}
