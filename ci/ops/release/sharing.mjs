import { MINUTE, railway, remoteScript } from '../data/railway.mjs'
import { knowsCommit } from './address.mjs'
import { RAILWAY } from './platform.mjs'

export const ACCEPT_SHARING = 'i-accept-unverified-workspace-sharing'
const SHARED_WORKSPACES_MARKER = 'server/shared-workspaces-v1'
const MULTIPLE_MEMBERS = 'exists (select 1 from identity_members group by account_id having count(*) > 1)'
const POSTGRES = ['ssh', '--project', RAILWAY.project, '--environment', RAILWAY.environment, '--service', 'postgres', '--']
const SHARING = `set -eu
export PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=60s -c lock_timeout=2s'
psql -X -q -At -v ON_ERROR_STOP=1 <<'SQL'
select exists (select 1 from pg_attribute where attrelid = 'identity_workspaces'::regclass
  and attname = 'shared_at' and not attisdropped) as has_column \\gset
\\if :has_column
select case when exists (select 1 from identity_workspaces where shared_at is not null) or ${MULTIPLE_MEMBERS} then 'shared' else 'never' end;
\\else
select case when ${MULTIPLE_MEMBERS} then 'shared' else 'never' end;
\\endif
SQL
`

async function sharingState(env) {
  try {
    const result = await railway([...POSTGRES, remoteScript(SHARING)], { env, timeoutMs: 2 * MINUTE })
    if (result.timedOut) return 'the database check timed out'
    if (result.code !== 0) return 'the database query failed'
    const answer = result.stdout.trim()
    return ['shared', 'never'].includes(answer) ? answer : 'the database answer was unclear'
  } catch {
    return 'the database check could not start'
  }
}

export function keepsOneMember(git, commit) {
  if (!commit) return false
  try {
    const sql = git('grep', '-h', '-e', '^', commit, '--', 'server/src/modules/identity/migrations/*.sql')
    if (sql.includes('"')) return false
    const statements = sql.replace(/\s+/g, ' ').toLowerCase()
    const about = statements.split(';').map(s => s.trim()).filter(s => /\bidentity_members|\bexecute\b/.test(s))
    const creates = about.filter(s => s.startsWith('create table'))
    return creates.length === 1 && !about.some(s => /\b(alter|drop)\b/.test(s)) &&
      /^create table identity_members \(.*constraint identity_members_one_per_workspace unique \(account_id\)/.test(creates[0]) &&
      about.every(s => s === creates[0] || s.startsWith('insert into identity_members ') ||
        /^create (unique )?index (concurrently )?(if not exists )?\w+ on identity_members\b/.test(s))
  } catch {
    return false
  }
}

export function stillOneMember(root, git, live) {
  const backend = live.backend.commit ?? live.deployed
  return knowsCommit(root, backend) && keepsOneMember(git, backend) && keepsOneMember(git, 'origin/main')
}

export async function checkSharing({ targets, option, io, git, values, refusals }) {
  const state = await sharingState(io.env)
  if (state === 'never') return
  if (state !== 'shared') {
    const reason = `could not tell whether a workspace was ever shared because ${state}`
    if (values[ACCEPT_SHARING]) io.out(`note    ${reason}. Proceeding without this answer by agreement of the person responsible for the release`)
    else refusals.push(`${reason}. Check access to Postgres and try again. Pass --${ACCEPT_SHARING} only when the person responsible for the release has agreed`)
    return
  }
  for (const { name, target } of targets) {
    const build = `the ${name} at ${target.slice(0, 7)}`
    try {
      const entry = git('ls-tree', target, '--', SHARED_WORKSPACES_MARKER)
      if (!entry.startsWith('100644 blob ')) refusals.push(`${build} was not checked for shared workspaces. Choose a commit with ${SHARED_WORKSPACES_MARKER} using ${option}`)
    } catch {
      refusals.push(`Git could not read the tree of ${build} to check for shared workspaces. Try again from a checkout with that commit`)
    }
  }
}
