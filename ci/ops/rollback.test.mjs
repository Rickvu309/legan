import assert from 'node:assert/strict'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { run as deployRun } from './deploy.mjs'
import { HISTORY } from '../../site/scripts/carry.mjs'
import { BEFORE_FORM, FORM } from './release/unsent.mjs'
import { collect, fakeTools, makeRepo, sharingQuestion, startPlatform } from './release/harness.mjs'
import { RAILWAY } from './release/platform.mjs'
import { checkSharing, keepsOneMember } from './release/sharing.mjs'
import { ROUTING_SAYS, run } from './rollback.mjs'
import { run as statusRun } from './status.mjs'

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0)
const MUTATING = c =>
  (c.name === 'railway' && !['whoami', 'deployment', 'api'].includes(c.args[0]) && !sharingQuestion(c.args)) ||
  (c.name === 'railway' && c.args[0] === 'api' && c.args[1].includes('deploymentRollback')) ||
  (c.name === 'bun' && c.args[0] !== '--version') || c.name === 'npm' ||
  (c.name === 'npx' && c.args.at(-1) !== 'whoami' && !c.args.includes('auth'))
const BACKUP = 'legan-20261218T110000Z.dump'

async function setup(t, { tools = {}, message = 'the bad release', change = { 'app/src/App.jsx': 'export const a = 2\n', 'server/src/main.ts': 'export const s = 2\n' } } = {}) {
  const platform = await startPlatform()
  const repo = makeRepo({ backendOrigin: platform.backend })
  const good = repo.first
  const bad = repo.commit(change, message)
  platform.seed([good, bad])
  platform.state.site = { commit: bad, dirty: false }
  platform.state.siteHistory = [{ commit: good, replaced: '2026-12-18T09:00:00.000Z' }]
  const fakes = fakeTools(platform, tools)
  t.after(async () => { await platform.close(); repo.remove(); fakes.remove() })
  const call = async (command, ...args) => {
    const out = collect(repo.work, fakes.env)
    const code = await command(['--site-url', platform.site, ...(command === statusRun ? [] : ['--poll', '0.02', '--wait', '5']), ...args], out.io, { now: () => NOW })
    return { code, text: out.text() }
  }
  const rollback = (...args) => call(run, ...args)
  const worktrees = () => repo.git('worktree', 'list', '--porcelain').split('\n').filter(line => line.startsWith('worktree ')).length
  return { platform, repo, fakes, good, bad, rollback, call, worktrees }
}

const migrations = 'server/src/modules/identity/migrations'
const one = { [`${migrations}/013_members.sql`]: 'create table identity_members (account_id text, constraint identity_members_one_per_workspace unique (account_id));' }
const later = `${migrations}/014_members.sql`
const drop = { [later]: 'ALTER TABLE identity_members DROP CONSTRAINT IF EXISTS\n  "identity_members_one_per_workspace";' }
const sharingAsked = fakes => fakes.calls().filter(c => c.name === 'railway' && c.args[0] === 'ssh').length

describe('rollback keeps to builds that know shared workspaces', () => {
  const accept = '--i-accept-unverified-workspace-sharing'

  test('the one-member shortcut accepts known statements and asks about other membership changes', () => {
    const original = one[`${migrations}/013_members.sql`]
    const quoted = 'create table identity_members (account_id text, "ACCOUNT_ID" text, constraint identity_members_one_per_workspace unique ("ACCOUNT_ID"));'
    assert.equal(keepsOneMember(() => quoted, 'HEAD'), false)
    const quiet = sql => keepsOneMember(() => original + '\n' + sql, 'HEAD')
    assert.equal(quiet('create index by_person on identity_members (account_id);'), true)
    for (const sql of [
      'alter table identity_members rename constraint identity_members_one_per_workspace to single_member; alter table identity_members drop constraint single_member;',
      'alter table identity_members rename to previous_members; create table identity_members (account_id text);',
      'drop table identity_members; create table identity_members (account_id text);',
      "do $$ begin execute 'alter table identity_members ' || 'drop constraint identity_members_one_per_workspace'; end $$;",
      'alter table identity_members drop constraint /* rule */ identity_members_one_per_workspace;',
      "insert into identity_members (account_id) values ('a')\nalter table identity_members drop constraint identity_members_one_per_workspace",
      'create index by_person on identity_members (account_id)\ndrop index identity_members_one_per_workspace',
    ]) assert.equal(quiet(sql), false, sql)
  })

  test('identity migrations and the checked build agree with the sharing check', () => {
    const root = join(import.meta.dirname, '../..')
    const folder = join(root, migrations)
    const files = readdirSync(folder).filter(name => name.endsWith('.sql')).sort()
    const sql = files.map(name => readFileSync(join(folder, name), 'utf8'))
    if (!keepsOneMember(() => sql.join('\n'), 'HEAD')) {
      assert.ok(sql.some(text => /alter table identity_workspaces[^;]*add (column )?(if not exists )?shared_at\b/i.test(text.replace(/\s+/g, ' '))), 'Add shared_at to identity_workspaces before the sharing check needs it')
    }
    if (files.some((name, i) => name !== '013_members.sql' && /\bidentity_members_one_per_workspace\b/i.test(sql[i]))) {
      assert.ok(lstatSync(join(root, 'server/shared-workspaces-v1'), { throwIfNoEntry: false })?.isFile(), 'Use a build with server/shared-workspaces-v1 before changing the one-member rule')
    }
  })

  test('the read-only question counts current members with or without sharing history', async t => {
    const { rollback, fakes } = await setup(t)
    await rollback('--previous', '--dry-run')
    const questions = fakes.calls().filter(c => c.name === 'railway' && sharingQuestion(c.args))
    assert.equal(questions.length, 1)
    const script = Buffer.from(questions[0].args.at(-1).split(' ')[1], 'base64').toString()
    assert.match(script, /ON_ERROR_STOP=1/)
    const [withHistory, withoutHistory] = script.split('\\if :has_column')[1].split('\\endif')[0].split('\\else')
    for (const branch of [withHistory, withoutHistory]) {
      assert.match(branch, /exists \(select 1 from identity_members group by account_id having count\(\*\) > 1\) then 'shared' else 'never' end;/i)
    }
    assert.match(withHistory, /shared_at is not null\) or exists/i)
    assert.doesNotMatch(withoutHistory, /shared_at/i)
  })

  test('both trees keeping one member means no database question', async t => {
    const { rollback, fakes, repo } = await setup(t, { change: one, tools: { sharingFails: true } })
    repo.commit({ [later]: 'select 1;' })
    const plan = await rollback('--previous', '--site', '--dry-run')
    assert.equal(plan.code, 0, plan.text)
    assert.doesNotMatch(plan.text, /workspace/i)
    assert.equal(fakes.calls().some(c => c.args[0] === 'ssh'), false)
  })

  test('either tree allowing more members, or an unknown live commit, calls for an answer', async t => {
    const { rollback, repo, platform, bad } = await setup(t, { change: one, tools: { sharing: 'shared' } })
    const allows = repo.commit(drop)
    const check = async backend => {
      platform.state.backend = backend
      const plan = await rollback('--previous', '--site', '--dry-run')
      assert.equal(plan.code, 1, plan.text)
      assert.match(plan.text, /was not checked for shared workspaces/)
    }
    await check(bad)
    repo.commit({ [later]: 'select 1;' })
    await check(allows)
    await check('d'.repeat(40))
  })

  test('a live version that is not a commit never reaches Git as an option', async t => {
    const { rollback, call, repo, platform, good, fakes } = await setup(t, { change: { ...one, 'app/src/App.jsx': 'export const a = 2\n' }, tools: { sharing: 'shared' } })
    const ran = join(repo.dir, 'ran')
    platform.state.backend = `--open-files-in-pager=touch ${ran} #`
    for (const [site, plan] of [[repo.git('rev-parse', 'HEAD'), () => rollback('--to', good, '--site', '--dry-run')], [good, () => call(deployRun, '--site', '--dry-run')]]) {
      platform.state.site = { commit: site, dirty: false }
      const { code, text } = await plan()
      assert.equal(existsSync(ran), false, text)
      assert.equal(code, 1, text)
      assert.match(text, /^refuse  the site at \w{7} was not checked for shared workspaces/m)
    }
    assert.equal(sharingAsked(fakes), 2)
  })

  test('while Postgres and the health answer are down, the last commit Railway served decides', async t => {
    const { rollback, platform, repo, good, bad, fakes } = await setup(t, { change: { ...one, 'app/src/App.jsx': 'export const a = 2\n' }, tools: { sharingFails: true } })
    platform.state.backend = null
    for (const flags of [[], ['--site'], ['--backend']]) {
      const plan = await rollback('--previous', '--dry-run', '--backup-taken', BACKUP, ...flags)
      assert.equal(plan.code, 0, plan.text)
      assert.doesNotMatch(plan.text, /shared/)
    }
    assert.equal(sharingAsked(fakes), 0)
    platform.seed([good, bad, repo.commit(drop)])
    repo.commit({ [later]: 'select 1;' })
    platform.state.backend = null
    const allows = await rollback('--previous', '--site', '--dry-run')
    assert.equal(allows.code, 1, allows.text)
    assert.match(allows.text, /^refuse  could not tell whether a workspace was ever shared because the database query failed/m)
  })

  test('a database check that hangs or cannot start is no answer', async t => {
    const hangs = mkdtempSync(join(tmpdir(), 'legan-ops-hangs-'))
    writeFileSync(join(hangs, 'railway'), `#!${process.execPath}\nprocess.stdout.write('never')\nsetInterval(() => {}, 1000)\n`)
    chmodSync(join(hangs, 'railway'), 0o755)
    const empty = mkdtempSync(join(tmpdir(), 'legan-ops-empty-'))
    t.mock.timers.enable({ apis: ['setTimeout'] })
    for (const [PATH, why] of [[hangs, 'the database check timed out'], [empty, 'the database check could not start']]) {
      for (const accepted of [false, true]) {
        const refusals = []
        const notes = []
        const checked = checkSharing({
          targets: [{ name: 'backend', target: 'a'.repeat(40) }], option: '--to', io: { env: { PATH }, out: line => notes.push(line) },
          git: () => assert.fail('an unknown answer needs no tree'), values: { [accept.slice(2)]: accepted }, refusals,
        })
        t.mock.timers.tick(120_000)
        await checked
        const [said, silent] = accepted ? [notes, refusals] : [refusals, notes]
        assert.equal(said.length, 1, why)
        assert.ok(said[0].includes(`could not tell whether a workspace was ever shared because ${why}`), said[0])
        assert.deepEqual(silent, [])
      }
    }
  })

  test('only a regular file marks a build as checked', async t => {
    const { rollback, repo, platform, fakes } = await setup(t, { tools: { sharing: 'shared' } })
    const marker = 'server/shared-workspaces-v1'
    const folder = repo.commit({ [`${marker}/notes.md`]: 'notes' })
    repo.git('rm', '--quiet', '-r', marker)
    symlinkSync('main.ts', join(repo.work, marker))
    const link = repo.commit({})
    repo.git('rm', '--quiet', marker)
    const live = repo.commit({ 'docs/notes.md': 'later' })
    platform.state.site = { commit: live, dirty: false }
    for (const target of [folder, link]) {
      const { code, text } = await rollback('--to', target, '--site', '--dry-run')
      assert.equal(code, 1, text)
      assert.ok(text.includes(`refuse  the site at ${target.slice(0, 7)} was not checked for shared workspaces`), text)
    }
    assert.equal(sharingAsked(fakes), 2)
  })

  test('the release operator can accept an unknown answer only', async t => {
    const { rollback, fakes } = await setup(t)
    for (const tools of [{ sharingFails: true }, { sharingFails: false, sharing: 'unclear' }]) {
      fakes.set(tools)
      const refused = await rollback('--previous', '--dry-run')
      assert.equal(refused.code, 1, refused.text)
      assert.ok(refused.text.includes(accept), refused.text)
      const accepted = await rollback('--previous', '--dry-run', accept)
      assert.equal(accepted.code, 0, accepted.text)
      assert.match(accepted.text, /^note    could not tell whether a workspace was ever shared/m)
    }
    fakes.set({ sharing: 'shared' })
    const shared = await rollback('--previous', accept)
    assert.equal(shared.code, 1, shared.text)
    assert.match(shared.text, /was not checked for shared workspaces/)
    assert.doesNotMatch(shared.text, new RegExp(accept))
    assert.deepEqual(fakes.calls().filter(MUTATING), [])
  })

  test('a shared workspace requires the marker for the site and the backend, including a dry run', async t => {
    const { rollback, good, fakes } = await setup(t, { tools: { sharing: 'shared' } })
    for (const [part, ...flags] of [['site', '--dry-run'], ['backend', '--backup-taken', BACKUP]]) {
      const { code, text } = await rollback('--to', good, '--' + part, ...flags)
      assert.equal(code, 1, text)
      assert.ok(text.includes(`refuse  the ${part} at ${good.slice(0, 7)} was not checked for shared workspaces`), text)
    }
    assert.deepEqual(fakes.calls().filter(MUTATING), [])
  })

  test('--previous checks each part at its own commit before either goes live', async t => {
    const { rollback, repo, platform, good, fakes } = await setup(t, { tools: { sharing: 'shared' } })
    const marked = repo.commit({ 'server/shared-workspaces-v1': '' }, 'checked for shared workspaces')
    const live = repo.commit({ 'docs/notes.md': 'later' }, 'later')
    for (const [site, backend, refused] of [[marked, good, 'backend'], [good, marked, 'site']]) {
      platform.seed([backend, live])
      platform.state.site = { commit: live, dirty: false }
      platform.state.siteHistory = [{ commit: site, replaced: '2026-12-18T09:00:00.000Z' }]
      const { code, text } = await rollback('--previous')
      assert.equal(code, 1, text)
      assert.ok(text.includes(`refuse  the ${refused} at ${good.slice(0, 7)} was not checked for shared workspaces`), text)
      assert.match(text, /Not rolled back: 1 check refused/)
    }
    assert.deepEqual(fakes.calls().filter(MUTATING), [])
    const plan = await rollback('--to', marked, '--dry-run')
    assert.equal(plan.code, 0, plan.text)
  })

  test('only a shared workspace calls for a tree check', async t => {
    const { rollback, fakes } = await setup(t)
    const plan = await rollback('--previous', '--dry-run')
    assert.equal(plan.code, 0, plan.text)
    assert.doesNotMatch(plan.text, /shared workspace/)
    const questions = fakes.calls().filter(c => c.name === 'railway' && c.args[0] === 'ssh')
    assert.equal(questions.length, 1)
    assert.deepEqual(questions[0].args.slice(0, 8), ['ssh', '--project', RAILWAY.project, '--environment', RAILWAY.environment, '--service', 'postgres', '--'])
  })

  test('the plan needs a clear database answer before checking the target tree', async t => {
    for (const tools of [{ sharingFails: true }, { sharing: '' }, { sharing: 'shared\nnever' }]) {
      const { rollback, fakes } = await setup(t, { tools })
      const { code, text } = await rollback('--previous', '--dry-run')
      assert.equal(code, 1, text)
      assert.match(text, /^refuse  could not tell whether a workspace was ever shared/m)
      assert.ok(text.includes(tools.sharingFails ? 'query failed' : 'answer was unclear'), text)
      assert.deepEqual(fakes.calls().filter(MUTATING), [])
    }
  })

  test('an unreadable target tree has its own refusal', async t => {
    const { rollback, good, repo } = await setup(t, { tools: { sharing: 'shared' } })
    const tree = repo.git('rev-parse', `${good}:server`)
    const object = repo.git('rev-parse', '--git-path', `objects/${tree.slice(0, 2)}/${tree.slice(2)}`)
    renameSync(join(repo.work, object), join(repo.dir, 'offline'))
    const { code, text } = await rollback('--previous', '--site', '--dry-run')
    assert.equal(code, 1, text)
    assert.match(text, /^refuse  Git could not read the tree of the site at \w{7}/m)
    assert.doesNotMatch(text, /was not checked for shared workspaces/)
  })
})

describe('deploy checks shared workspaces when the release order is uncertain', () => {
  const accept = '--i-accept-unverified-workspace-sharing'
  const questions = fakes => fakes.calls().filter(c => c.name === 'railway' && c.args[0] === 'ssh')
  const plan = (call, ...args) => call(deployRun, '--dry-run', '--backup-taken', BACKUP, ...args)

  test('a forward release asks nothing about sharing', async t => {
    const { platform, good, call, fakes } = await setup(t, { tools: { sharingFails: true } })
    platform.seed([good])
    platform.state.site = { commit: good, dirty: false }
    for (const flags of [[], ['--site'], ['--backend']]) {
      const result = await plan(call, ...flags)
      assert.equal(result.code, 0, result.text)
      assert.doesNotMatch(result.text, /workspace/i)
    }
    assert.deepEqual(questions(fakes), [])
  })

  test('either missing live commit calls for the check, including a single part', async t => {
    const { platform, good, bad, call, fakes } = await setup(t, { tools: { sharing: 'shared' } })
    for (const part of ['site', 'backend']) {
      platform.state.backend = part === 'site' ? null : good
      platform.state.site = part === 'backend' ? null : { commit: good, dirty: false }
      const result = await plan(call, '--commit', bad, '--' + part)
      assert.equal(result.code, 1, result.text)
      assert.ok(result.text.includes(`the ${part} at ${bad.slice(0, 7)} was not checked for shared workspaces`), result.text)
      assert.match(result.text, /using --commit/)
    }
    assert.equal(questions(fakes).length, 2)
  })

  test('an unknown live commit takes the database answer and checks the selected build', async t => {
    const { platform, call, repo, bad, fakes } = await setup(t)
    const marked = repo.commit({ 'server/shared-workspaces-v1': '' })
    platform.state.backend = 'd'.repeat(40)
    repo.git('switch', '--quiet', '--detach', bad)
    const never = await plan(call, '--commit', bad, '--backend')
    assert.equal(never.code, 0, never.text)
    assert.equal(questions(fakes).length, 1)
    fakes.set({ sharing: 'shared' })
    const refused = await call(deployRun, '--commit', bad, '--backend', '--backup-taken', BACKUP, accept)
    assert.equal(refused.code, 1, refused.text)
    assert.match(refused.text, /was not checked for shared workspaces/)
    assert.deepEqual(fakes.calls().filter(MUTATING), [])
    repo.git('switch', '--quiet', '--detach', marked)
    const checked = await plan(call, '--commit', marked, '--backend')
    assert.equal(checked.code, 0, checked.text)
    assert.equal(questions(fakes).length, 3)
  })

  test('a live site outside main calls for the same check and the same release decision', async t => {
    const { platform, repo, good, bad, call, fakes } = await setup(t, { tools: { sharing: 'unclear' } })
    const side = repo.git('commit-tree', repo.git('rev-parse', `${good}^{tree}`), '-p', good, '-m', 'side release')
    platform.state.site = { commit: side, dirty: false }
    const args = ['--site', '--commit', bad]
    const unclear = await plan(call, ...args)
    assert.equal(unclear.code, 1, unclear.text)
    assert.ok(unclear.text.includes(accept + ' only when the person responsible for the release has agreed'), unclear.text)
    const accepted = await plan(call, ...args, accept)
    assert.equal(accepted.code, 0, accepted.text)
    assert.match(accepted.text, /^note    could not tell whether a workspace was ever shared/m)
    fakes.set({ sharing: 'shared' })
    const shared = await plan(call, ...args, accept)
    assert.equal(shared.code, 1, shared.text)
    assert.match(shared.text, /was not checked for shared workspaces/)
  })

  test('a target between the live site and the live backend calls for the check', async t => {
    const { platform, good, repo, call, fakes } = await setup(t, { tools: { sharing: 'shared' } })
    platform.state.site = { commit: good, dirty: false }
    const between = repo.commit({ 'app/src/App.jsx': 'export const a = 3\n' }, 'between')
    platform.state.backend = repo.commit({ 'server/src/main.ts': 'export const s = 3\n' }, 'the live backend')
    repo.git('switch', '--quiet', '--detach', between)
    const result = await plan(call, '--site', '--commit', between)
    assert.equal(result.code, 1, result.text)
    assert.ok(result.text.includes(`the site at ${between.slice(0, 7)} was not checked for shared workspaces`), result.text)
    assert.equal(questions(fakes).length, 1)
    fakes.set({ sharing: 'never' })
    const never = await plan(call, '--site', '--commit', between)
    assert.equal(never.code, 0, never.text)
  })

  test('while Postgres is down, a live backend and main that keep one member need no answer', async t => {
    const { platform, good, bad, call, fakes } = await setup(t, { change: { ...one, 'app/src/App.jsx': 'export const a = 2\n', 'server/src/main.ts': 'export const s = 2\n' }, tools: { sharingFails: true } })
    platform.state.site = { commit: good, dirty: false }
    platform.state.backend = null
    const healthDown = await plan(call, '--site')
    assert.equal(healthDown.code, 0, healthDown.text)
    platform.state.site = null
    for (const flags of [['--site'], ['--backend'], []]) {
      const bothDown = await plan(call, ...flags)
      assert.doesNotMatch(bothDown.text, /shared/, flags.join())
    }
    platform.state.backend = bad
    const stampDown = await plan(call, '--site')
    assert.equal(stampDown.code, 0, stampDown.text)
    assert.equal(questions(fakes).length, 0)
  })

  test('a live part that was rolled back calls for the check', async t => {
    const { platform, repo, good, bad, call, fakes } = await setup(t, { tools: { sharing: 'shared' } })
    const marked = repo.commit({ ...drop, 'server/shared-workspaces-v1': '', 'app/src/App.jsx': 'export const a = 3\n' }, 'checked for shared workspaces')
    repo.git('switch', '--quiet', '--detach', bad)
    const history = (...commits) => commits.map(commit => ({ commit, replaced: '2026-12-18T09:00:00.000Z' }))
    for (const [part, deployments, siteHistory] of [['backend', [good, marked, good], []], ['site', [good], history(marked, good)]]) {
      platform.seed(deployments)
      platform.state.site = { commit: good, dirty: false }
      platform.state.siteHistory = siteHistory
      const refused = await plan(call, '--commit', bad, '--' + part)
      assert.equal(refused.code, 1, refused.text)
      assert.ok(refused.text.includes(`the ${part} at ${bad.slice(0, 7)} was not checked for shared workspaces`), refused.text)
    }
    assert.equal(questions(fakes).length, 2)
    repo.git('switch', '--quiet', '--detach', marked)
    const checked = await plan(call, '--commit', marked, '--site')
    assert.equal(checked.code, 0, checked.text)
  })

  test('a newer live part keeps its own refusal even with the sharing flag', async t => {
    const { good, repo, call, fakes } = await setup(t, { tools: { sharingFails: true } })
    repo.git('switch', '--quiet', '--detach', good)
    const result = await plan(call, '--backend', '--commit', good, accept)
    assert.equal(result.code, 1, result.text)
    assert.match(result.text, /deploy never rolls back/)
    assert.equal(questions(fakes).length, 1)
  })
})

describe('ops rollback', { concurrency: 4 }, () => {
  test('when Railway puts the variables back, the plan names every one that main leaves to people, also one that is new there, and goes on without the list', async t => {
    const { repo, good, bad, rollback } = await setup(t)
    const named = /^note {4}set by hand on api: (.*), and the ones that railway config apply sets, such as (.*), if they changed since$/m
    const unread = await rollback('--to', good, '--backend', '--dry-run')
    assert.equal(unread.code, 0, unread.text)
    assert.match(unread.text, /^note {4}their names cannot be read from \.railway\/railway\.ts at \w{7}: look at every variable of api$/m)
    assert.doesNotMatch(unread.text, named)

    const list = readFileSync(join(import.meta.dirname, '../../.railway/railway.ts'), 'utf8')
    repo.commit({ '.railway/railway.ts': list.replace("'api/HUB',", "'api/HUB',\n        'api/BRAND_NEW',") }, 'a new variable')
    repo.git('switch', '--quiet', '--detach', bad)
    const { code, text } = await rollback('--to', good, '--backend', '--dry-run')
    assert.equal(code, 0, text)
    assert.match(text, /^note {4}Railway puts back the variables .* set by hand is undone\. Look at each of them afterwards$/m)
    const names = text.match(named)[1].split(', ')
    for (const name of ['BRAND_NEW', 'HUB', 'BOT_THREAD', 'EDGE_SECRET', 'S3_*']) assert.ok(names.includes(name), `${name}: ${text}`)
    assert.equal(names.includes('LEGAN_VERSION'), false)
    assert.equal(names.length, list.match(/'api\//g).length)
    for (const name of ['DECK_ENGINE', 'ROUTER']) assert.ok(text.match(named)[2].split(' and ').includes(name), `${name}: ${text}`)
  })

  test('--previous rolls the site back to the release before it and the backend to the deployment before it, site first', async t => {
    const { platform, fakes, good, bad, rollback, worktrees } = await setup(t)
    const { code, text } = await rollback('--previous')
    assert.equal(code, 0, text)
    assert.match(text, new RegExp(`^site {9}${bad.slice(0, 7)} \\(/version\\.json\\) -> ${good.slice(0, 7)}, the previous release in /version\\.json$`, 'm'))
    assert.match(text, new RegExp(`^backend {6}${bad.slice(0, 7)} \\(/api/health\\) -> ${good.slice(0, 7)}, the previous deployment in Railway's list$`, 'm'))
    assert.match(text, /^Plan: site, then backend \(the runner did not change, so the site goes first: the older app only calls endpoints the newer backend still has\)\.$/m)
    assert.match(text, /^ {2}backend {2}railway api deploymentRollback for deployment dep-1, which ran \w{7} \(Railway restores its image and variables\)$/m)
    assert.deepEqual(fakes.calls().filter(MUTATING).map(c => [c.name, ...c.args].join(' ')), [
      'bun install --frozen-lockfile --cwd app', 'bun install --frozen-lockfile --cwd site', 'bun run --cwd site build', 'npx --yes wrangler@4.173.1 deploy',
      'railway api mutation($id: String!) { deploymentRollback(id: $id) } --var id=dep-1',
    ])
    const build = fakes.calls().find(c => c.args.join(' ') === 'run --cwd site build')
    assert.match(build.cwd, /legan-rollback-/)
    assert.match(text, /^ok {6}Carried 0 files \(0 KB\) from \w{7}; 0 hashed files in this release$/m)
    assert.match(text, /^All 8 checks passed\.$/m)
    assert.match(text, new RegExp(`^live {4}site {5}${good.slice(0, 7)}$`, 'm'))
    assert.match(text, new RegExp(`^live {4}backend {2}${good.slice(0, 7)}$`, 'm'))
    assert.match(text, new RegExp(`^Rolled back the site to ${good.slice(0, 7)} and the backend to ${good.slice(0, 7)}\\.$`, 'm'))
    assert.deepEqual(platform.state.site, { commit: good, dirty: false })
    assert.equal(platform.state.backend, good)
    assert.equal(platform.state.siteHistory[0].commit, bad, 'the carry step records the bad release as the one before')
    assert.equal(worktrees(), 1, 'the worktree is removed')

    const before = fakes.calls().length
    const again = await rollback('--previous')
    assert.equal(again.code, 0, again.text)
    assert.match(again.text, new RegExp(`^skip {4}the site was already rolled back from ${bad.slice(0, 7)} to ${good.slice(0, 7)}\\. To go further back, use --to <sha>$`, 'm'))
    assert.match(again.text, new RegExp(`^skip {4}the backend was already rolled back from ${bad.slice(0, 7)} to ${good.slice(0, 7)}\\.`, 'm'))
    assert.match(again.text, /^Nothing to roll back: the site and the backend already serve what was asked\.$/m)
    assert.deepEqual(fakes.calls().slice(before).filter(MUTATING), [])
  })

  test('after a rollback, status names it and deploy says it moves forward past the rolled-back commit', async t => {
    const { platform, good, bad, rollback, call } = await setup(t)
    assert.equal((await rollback('--previous')).code, 0)
    const status = await call(statusRun)
    assert.match(status.text, new RegExp(`^rolled back  the site was rolled back: it serves ${good.slice(0, 7)}, older than ${bad.slice(0, 7)}, which it served before\\. A deploy puts ${bad.slice(0, 7)} or newer live again: fix it on main first\\.$`, 'm'))
    assert.match(status.text, new RegExp(`^rolled back  the backend was rolled back: it serves ${good.slice(0, 7)}, older than ${bad.slice(0, 7)}`, 'm'))
    const deploy = await call(deployRun, '--backup-taken', BACKUP, '--settle-answers', '3', '--settle-gap', '0.02')
    assert.equal(deploy.code, 0, deploy.text)
    assert.match(deploy.text, new RegExp(`^note {4}the site was rolled back from ${bad.slice(0, 7)}; this deploy moves it forward to ${bad.slice(0, 7)}, the commit it was rolled back from$`, 'm'))
    assert.match(deploy.text, new RegExp(`^note {4}the backend was rolled back from ${bad.slice(0, 7)};`, 'm'))
    assert.equal(platform.state.backend, bad)
    const settled = await call(statusRun)
    assert.doesNotMatch(settled.text, /rolled back/)
  })

  test('--to an ancestor with a runner change rolls the backend back first, and redeploys it when Railway no longer keeps the image', async t => {
    const { platform, fakes, good, rollback, worktrees } = await setup(t, { change: { 'runner/package.json': JSON.stringify({ version: '0.2.3' }), 'server/src/main.ts': 'export const s = 3\n' } })
    for (const d of platform.state.deployments) d.canRollback = false
    const { code, text } = await rollback('--to', good.slice(0, 9))
    assert.equal(code, 0, text)
    assert.match(text, /^Plan: backend, then site \(the runner changed, so the backend goes first: it stops offering the newer runner before the site stops serving it\)\.$/m)
    assert.match(text, /^ {2}backend {2}Railway no longer keeps the image of deployment dep-1, so redeploy \w{7} as deploy does$/m)
    assert.match(text, /^ {2}site {5}wait until .*\/runner\/manifest\.json answers the version in runner\/package\.json at \w{7}$/m)
    const mutating = fakes.calls().filter(MUTATING)
    assert.deepEqual(mutating.map(c => `${c.name} ${c.args[0]}`), ['railway variable', 'railway up', 'bun install', 'bun install', 'bun run', 'npx --yes'])
    assert.ok(mutating.slice(0, 2).every(c => c.args.join(' ').includes('--project 47929477-d4e1-42a9-98ef-73442ccab8e7 --environment production --service api')))
    assert.match(mutating[1].cwd, /legan-rollback-/)
    assert.equal(mutating[1].args.at(-1), good)
    assert.match(text, /^ok {6}the site serves runner 0\.2\.2 after \d+s$/m)
    assert.equal(platform.state.backend, good)
    assert.equal(platform.state.runner, '0.2.2')
    assert.equal(worktrees(), 1)
  })

  test('a migration added after the target that drops, renames or is marked destructive refuses, and says to restore instead', async t => {
    const { fakes, good, rollback } = await setup(t, {
      message: 'the bad release\n\nDestructive-migration: server/src/platform/migrations/009_x.sql',
      change: {
        'server/src/modules/files/migrations/002_drop.sql': 'alter table files drop column id;\n',
        'server/src/modules/files/migrations/003_rename.sql': 'alter table files rename to stored_files;\n',
        'server/src/platform/migrations/009_x.sql': 'create table x (id int);\n',
        'server/src/modules/files/migrations/004_add.sql': 'alter table files add column n int;\n',
        'server/src/modules/files/migrations/005_need.sql': 'alter table files add column m int not null;\n',
      },
    })
    const { code, text } = await rollback('--previous', '--backend')
    assert.equal(code, 1)
    assert.match(text, new RegExp(`^refuse {2}server/src/modules/files/migrations/002_drop\\.sql was added after ${good.slice(0, 7)} and drops a column: the old backend cannot run on that schema\\. Restore the database from a backup instead \\(docs/LEGAN-DEPLOY\\.md section 4\\.4\\)$`, 'm'))
    assert.match(text, /^refuse {2}server\/src\/modules\/files\/migrations\/003_rename\.sql was added after \w{7} and renames a table or column: /m)
    assert.match(text, /^refuse {2}server\/src\/platform\/migrations\/009_x\.sql was added after \w{7} and is marked Destructive-migration: /m)
    assert.match(text, /^note {4}2 migrations added after \w{7} stay applied: server\/src\/modules\/files\/migrations\/004_add\.sql server\/src\/modules\/files\/migrations\/005_need\.sql\. The old backend runs on the newer schema, which the add-only rule makes safe \(docs\/LEGAN-DEPLOY\.md section 2\)$/m)
    assert.match(text, /^note {4}server\/src\/modules\/files\/migrations\/005_need\.sql adds a NOT NULL column with no default: the old backend's inserts into that table fail until the column gets a default$/m)
    assert.match(text, /^refuse {2}the rollback crosses a migration: take one with node ci\/ops\.mjs backup db, then pass --backup-taken <the dump name it printed>$/m)
    assert.match(text, /^Not rolled back: 4 checks refused\.$/m)
    assert.deepEqual(fakes.calls().filter(MUTATING), [])
  })

  test('an additive migration needs a fresh backup named, then rolls back with it applied', async t => {
    const { platform, repo, fakes, good, rollback } = await setup(t, { change: { 'server/src/modules/files/migrations/002_more.sql': 'alter table files add column n int;\n' } })
    let { code, text } = await rollback('--previous', '--backend')
    assert.equal(code, 1)
    assert.match(text, /^refuse {2}the rollback crosses a migration: take one with node ci\/ops\.mjs backup db/m)
    ;({ code, text } = await rollback('--previous', '--backend', '--backup-taken', 'legan-20261216T220405Z.dump'))
    assert.match(text, /^refuse {2}--backup-taken legan-20261216T220405Z\.dump is more than 24 hours old: take a new backup$/m)
    assert.deepEqual(fakes.calls().filter(MUTATING), [])
    ;({ code, text } = await rollback('--previous', '--backend', '--backup-taken', BACKUP))
    assert.equal(code, 0, text)
    assert.match(text, /^note {4}1 migration added after \w{7} stays applied: server\/src\/modules\/files\/migrations\/002_more\.sql\./m)
    assert.equal(platform.state.backend, good)
    assert.equal(platform.state.site.commit, repo.git('rev-parse', 'HEAD'), '--backend leaves the site alone')
  })

  test('a commit not on main, an unknown commit, and a commit newer than the live one are refused, and nothing changes', async t => {
    const { repo, fakes, bad, rollback } = await setup(t)
    repo.git('switch', '--quiet', '-c', 'side')
    const side = repo.commit({ 'docs/notes.md': 'side\n' }, 'side')
    repo.git('reset', '--quiet', '--hard', bad)
    repo.git('push', '--quiet', '--force', 'origin', `${bad}:main`)
    repo.git('switch', '--quiet', 'main')
    let { code, text } = await rollback('--to', side)
    assert.equal(code, 1)
    assert.match(text, new RegExp(`^refuse {2}${side.slice(0, 7)} is not on origin/main$`, 'm'))
    ;({ code, text } = await rollback('--to', 'f'.repeat(40)))
    assert.equal(code, 1)
    assert.match(text, /^refuse {2}f{40} is not a commit this checkout knows: run git fetch origin$/m)
    const newer = repo.commit({ 'app/src/App.jsx': 'export const a = 9\n' })
    ;({ code, text } = await rollback('--to', newer, '--site'))
    assert.equal(code, 1)
    assert.match(text, new RegExp(`^refuse {2}the site serves ${bad.slice(0, 7)}, older than ${newer.slice(0, 7)}: rollback never moves forward\\. Use node ci/ops\\.mjs deploy --commit ${newer} --site$`, 'm'))
    ;({ code, text } = await rollback('--to', newer))
    assert.equal(code, 0)
    assert.match(text, /^skip {4}the site serves \w{7}, older than \w{7}: rollback never moves forward\./m)
    assert.deepEqual(fakes.calls().filter(MUTATING), [])
  })

  test('a part already at the target is skipped, and a second --to run does nothing', async t => {
    const { fakes, good, rollback } = await setup(t)
    assert.equal((await rollback('--to', good)).code, 0)
    const before = fakes.calls().length
    const { code, text } = await rollback('--to', good)
    assert.equal(code, 0)
    assert.match(text, new RegExp(`^skip {4}the site already serves ${good.slice(0, 7)}$`, 'm'))
    assert.match(text, new RegExp(`^skip {4}the backend already serves ${good.slice(0, 7)}$`, 'm'))
    assert.match(text, /^Nothing to roll back: the site and the backend already serve what was asked\.$/m)
    assert.deepEqual(fakes.calls().slice(before).filter(MUTATING), [])
  })

  test('a failed step in the middle stops with what each part serves, removes the worktree, and a second run finishes', async t => {
    const { platform, fakes, good, bad, rollback, worktrees } = await setup(t, { tools: { upFails: true } })
    for (const d of platform.state.deployments) d.canRollback = false
    let { code, text } = await rollback('--previous')
    assert.equal(code, 1)
    assert.match(text, /^failed {2}railway up exited 1, its output is in .*backend-up\.log$/m)
    assert.match(text, new RegExp(`^Rollback stopped at the backend: the site serves ${good.slice(0, 7)} \\(rolled back\\); the backend serves ${bad.slice(0, 7)} \\(not rolled back, ${good.slice(0, 7)} was wanted\\)\\. Logs are in .+\\.$`, 'm'))
    assert.match(text, /^Run the same command again to finish: parts already rolled back are skipped\.$/m)
    assert.match(text, /^ok {6}removed the worktree .*legan-rollback-/m)
    assert.equal(worktrees(), 1)
    fakes.set({ upFails: false })
    const before = fakes.calls().length
    ;({ code, text } = await rollback('--previous'))
    assert.equal(code, 0, text)
    assert.match(text, /^skip {4}the site was already rolled back/m)
    assert.deepEqual(fakes.calls().slice(before).filter(MUTATING).map(c => `${c.name} ${c.args[0]}`), ['railway variable', 'railway up'])
    assert.equal(platform.state.backend, good)
  })

  test('a dry run prints the plan and every refusal, and changes nothing', async t => {
    const { platform, fakes, rollback, worktrees } = await setup(t, { tools: { wrangler: false } })
    const { code, text } = await rollback('--previous', '--dry-run')
    assert.equal(code, 2)
    assert.match(text, /^ {2}site {5}git worktree add --detach <worktree of \w{7}> \w{40}$/m)
    assert.match(text, /^ {2}cleanup {2}git worktree remove, for each worktree it made, also when a step fails$/m)
    assert.match(text, /^refuse {2}wrangler is not signed in: /m)
    fakes.set({ wrangler: true })
    const ok = await rollback('--previous', '--dry-run')
    assert.equal(ok.code, 0, ok.text)
    assert.match(ok.text, /^Dry run: nothing was changed\.$/m)
    assert.deepEqual(fakes.calls().filter(MUTATING), [])
    assert.deepEqual(platform.state.controls, [])
    assert.deepEqual(platform.state.writes, [])
    assert.equal(worktrees(), 1)
  })

  test('--previous refuses a site whose /version.json lists no earlier release, and a backend Railway cannot list', async t => {
    const { platform, fakes, rollback } = await setup(t, { tools: { railwayListFails: true } })
    platform.state.siteHistory = []
    const { code, text } = await rollback('--previous')
    assert.equal(code, 1)
    assert.match(text, /^refuse {2}no commit before \w{7} is known for the site: \/version\.json lists no earlier release \(releases before the history was added list none\)\. Use --to <sha>$/m)
    assert.match(text, /^refuse {2}the backend's earlier commits are unknown: railway deployment list exited 1\. Use --to <sha>$/m)
    assert.deepEqual(fakes.calls().filter(MUTATING), [])
  })

  test('rolling back to a pre-Bun commit without app/bun.lock plans and runs npm commands', async t => {
    const { platform, repo, fakes, rollback } = await setup(t)
    repo.git('rm', '-q', 'app/bun.lock', 'site/bun.lock')
    const preBun = repo.commit({ 'app/package-lock.json': '{}\n', 'site/package-lock.json': '{}\n' }, 'pre-bun')
    const postBun = repo.commit({ 'app/bun.lock': '{}\n', 'site/bun.lock': '{}\n', 'app/src/App.jsx': 'export const a = 9\n' }, 'post-bun')
    platform.seed([preBun, postBun])
    platform.state.site = { commit: postBun, dirty: false }
    platform.state.siteHistory = [{ commit: preBun, replaced: '2026-12-18T10:00:00.000Z' }]
    const dry = await rollback('--to', preBun, '--site', '--dry-run')
    assert.equal(dry.code, 0, dry.text)
    assert.match(dry.text, /^ {2}site {5}npm ci --prefix app, npm ci --prefix site, npm --prefix site run build, in the worktree$/m)
    const before = fakes.calls().length
    const rolled = await rollback('--to', preBun, '--site')
    assert.equal(rolled.code, 0, rolled.text)
    assert.deepEqual(fakes.calls().slice(before).filter(MUTATING).map(c => [c.name, ...c.args].join(' ')), [
      'npm ci --prefix app', 'npm ci --prefix site', 'npm --prefix site run build', 'npx --yes wrangler@4.173.1 deploy',
    ])
  })

  describe('a commit that checks which files start the Worker', () => {
    const NOT_RUN = 'The routing check could not run. This is not a routing fault. npm could not fetch wrangler, so no file was asked for'
    const WRONG = 'Which files start the Worker is wrong in 1 place(s):\n  /assets/app/Old.js is a free file and starts the Worker'
    const checker = (says, code) => ({ 'site/scripts/check-routing.mjs': `import { readFileSync } from 'node:fs'\nif (!JSON.parse(readFileSync('dist/version.json', 'utf8')).history) throw new Error('asked before the carry')\nconsole.error(${JSON.stringify(says)})\nprocess.exitCode = ${code}\n` })
    const DEPLOY = 'npx --yes wrangler@4.173.1 deploy'
    const RUNS = 'node scripts/check-routing.mjs'
    const stage = async (t, files, tools) => {
      const at = await setup(t, { tools })
      const to = at.repo.commit(files, 'checks its routing')
      const live = at.repo.commit({ 'app/src/App.jsx': 'export const a = 3\n' }, 'newer')
      at.platform.seed([to, live])
      at.platform.state.site = { commit: live, dirty: false }
      return { ...at, to, live, back: (...flags) => at.rollback('--to', to, '--site', ...flags) }
    }
    const deployed = fakes => fakes.calls().some(c => [c.name, ...c.args].join(' ') === DEPLOY)

    test('is asked again after the carry and before the deploy, and the plan names it', async t => {
      const { platform, to, back } = await stage(t, checker('Routing: fine', 0))
      const dry = await back('--dry-run')
      assert.equal(dry.code, 0, dry.text)
      assert.match(dry.text, /carry the live release's files .*\n {2}site {5}node scripts\/check-routing\.mjs, in the worktree: .*\n {2}site {5}npx --yes <wrangler/)
      const { code, text } = await back()
      assert.equal(code, 0, text)
      const order = ['ok      Carried ', `run     ${RUNS}`, `run     ${DEPLOY}`].map(line => text.indexOf(line))
      assert.ok(order[0] >= 0 && order[0] < order[1] && order[1] < order[2], text)
      assert.equal(platform.state.site.commit, to)
    })

    test('stops before the deploy when the build itself has wrong files, and says what to do', async t => {
      for (const says of [WRONG, `${NOT_RUN}\n${WRONG}`]) {
        const { platform, fakes, live, back, worktrees } = await stage(t, checker('Routing: fine', 0), { siteBuildSays: says })
        const { code, text } = await back()
        assert.equal(code, 1, text)
        assert.match(text, /^failed {2}the build would start or skip the Worker for the wrong files, so the site was not deployed\. .*site-build\.log names them$/m)
        assert.match(text, /^The same command would stop here again\. Roll back to another commit with --to <commit>, or repair main and run node ci\/ops\.mjs deploy\.$/m)
        assert.doesNotMatch(text, /Run the same command again/)
        assert.equal(deployed(fakes), false)
        assert.equal(platform.state.site.commit, live)
        assert.equal(worktrees(), 1)
      }
    })

    test('goes on after the carry whatever the check says there, and names the files a bad release brought', async t => {
      const many = Array.from({ length: 7 }, (_, at) => `  /new-${at}.js skips the Worker and is not one of the free files`).join('\n')
      for (const [says, line] of [
        [`${WRONG}\n  /assets/app/Old.js has another body without the Worker\n  /new.js skips the Worker`, /^note {4}with the live release's files carried in, these would start or skip the Worker wrongly: \/assets\/app\/Old\.js, \/new\.js\. The rollback goes on\. .*site-routing\.log says more$/m],
        [`Which files start the Worker is wrong in 7 place(s):\n${many}`, /wrongly: \/new-0\.js, .*\/new-4\.js and 2 more\. The rollback goes on\./],
        [NOT_RUN, /^note {4}the routing check could not run, which is not a routing fault: the rollback goes on without it$/m],
        ['TypeError: something else', /^note {4}the routing check after the carry broke: the rollback goes on without it\. .*site-routing\.log says why$/m],
      ]) {
        const { platform, fakes, to, back } = await stage(t, checker(says, 1))
        const { code, text } = await back()
        assert.equal(code, 0, text)
        assert.match(text, line)
        assert.equal(deployed(fakes), true)
        assert.equal(platform.state.site.commit, to)
      }
    })

    test('goes on when the check in the build could not run, and stops when the build breaks for another reason', async t => {
      const unread = await stage(t, checker('Routing: fine', 0), { siteBuildSays: NOT_RUN })
      const went = await unread.back()
      assert.equal(went.code, 0, went.text)
      assert.match(went.text, /^note {4}the routing check could not run, which is not a routing fault: the rollback goes on without it$/m)
      assert.equal(unread.platform.state.site.commit, unread.to)
      const broken = await stage(t, checker('Routing: fine', 0), { siteBuildSays: 'TypeError: something else' })
      const stopped = await broken.back()
      assert.equal(stopped.code, 1, stopped.text)
      assert.match(stopped.text, /^Run the same command again to finish/m)
      assert.equal(deployed(broken.fakes), false)
    })

    test('says the sentences and lists the files the way a rollback reads them', () => {
      const script = readFileSync(join(import.meta.dirname, '../../docs-site/scripts/ask-wrangler.mjs'), 'utf8')
      const printed = script.split('\n').filter(line => line.includes('console.error('))
      assert.equal(printed.filter(line => ROUTING_SAYS.wrong.test(line)).length, 1, printed.join('\n'))
      assert.equal(printed.filter(line => ROUTING_SAYS.notRun.test(line)).length, 1, printed.join('\n'))
      assert.ok(printed.some(line => ROUTING_SAYS.wrong.test(line) && line.includes("place(s):\\n  ${problems.join('\\n  ')}")), 'one file on each line, after two spaces')
      assert.ok(readFileSync(join(import.meta.dirname, '../../site/scripts/check-routing.mjs'), 'utf8').includes("from '../../docs-site/scripts/ask-wrangler.mjs'"))
    })

    test('is not mentioned when the commit has no such check', async t => {
      const { back } = await stage(t, { 'docs/notes.md': 'no check\n' })
      const { code, text } = await back()
      assert.equal(code, 0, text)
      assert.doesNotMatch(text, /routing/)
    })
  })

  test('a live site that cannot be read is replaced with the files and the history this computer kept', async t => {
    const { platform, repo, fakes, good, bad, rollback } = await setup(t)
    const old = '/assets/app/Kept-0123abcd.js'
    const store = join(fakes.env.HOME, 'legan-releases')
    mkdirSync(join(store, 'files/assets/app'), { recursive: true })
    mkdirSync(join(store, 'releases'), { recursive: true })
    writeFileSync(join(store, 'files', old), 'export {}')
    writeFileSync(join(store, 'releases', `${bad}.json`), JSON.stringify({ commit: bad, own: [old], files: { [old]: '2026-12-18T09:00:00.000Z' }, history: [] }))
    platform.state.site = null
    const { text } = await rollback('--to', good, '--site')
    assert.match(text, new RegExp(`^note {4}could not read the live release \\(/version\\.json answered 404, although a release from this computer is live\\): using the copy of ${bad.slice(0, 7)} on this computer$`, 'm'), text)
    assert.match(text, new RegExp(`^ok {6}Carried 1 files \\(0 KB\\) from ${bad.slice(0, 7)}; 1 hashed files in this release$`, 'm'))
    assert.equal(repo.git('status', '--porcelain'), '')
  })

  test('a rollback never goes on from the site to the backend once an answer is a 429', async t => {
    const { platform, fakes, good, bad, rollback } = await setup(t)
    let site = platform.state.site
    Object.defineProperty(platform.state, 'site', { get: () => site, set: next => {
      site = next
      platform.state.limitAfter = platform.state.asked
    } })
    const { code, text } = await rollback('--previous')
    assert.equal(code, 1, text)
    assert.equal(platform.state.site.commit, good, 'the site is back')
    assert.equal(platform.state.backend, bad, 'the backend is untouched')
    assert.equal(fakes.calls().some(c => c.args[1]?.includes('deploymentRollback')), false)
    assert.match(text, new RegExp(`^stopped .*Error 1027.*\\. The rollback stopped at the site: the site was sent back to ${good.slice(0, 7)}, which is not confirmed; the backend is not rolled back and still at ${bad.slice(0, 7)}, ${good.slice(0, 7)} was wanted\\. After 00:00 UTC run the same command again to finish: node ci/ops\\.mjs rollback .*--previous\\. Parts already rolled back are skipped\\.`, 'm'))
    Object.defineProperty(platform.state, 'site', { value: site, writable: true })
    platform.state.limitAfter = Infinity
    const again = await rollback('--previous')
    assert.equal(again.code, 0, again.text)
    assert.match(again.text, new RegExp(`^skip {4}the site was already rolled back from ${bad.slice(0, 7)} to ${good.slice(0, 7)}`, 'm'))
    assert.match(again.text, new RegExp(`^Rolled back the backend to ${good.slice(0, 7)}\\.`, 'm'))
  })

  test('the daily limit after the site is confirmed, and after both parts are, says what is back without asking again', async t => {
    for (const [mark, said] of [
      [/^ok .*the site serves/, good => `The rollback stopped at the backend: the site is back at ${good}; the backend was sent back to ${good}, which is not confirmed. After 00:00 UTC run the same command again to finish`],
      [/^ok .*the backend answers/, good => `The checks after the rollback did not finish: the site is back at ${good}; the backend is back at ${good}. After 00:00 UTC look with node ci/ops.mjs status`],
    ]) {
      const { platform, repo, fakes, good } = await setup(t)
      const out = collect(repo.work, fakes.env)
      const io = { ...out.io, out: line => {
        out.io.out(line)
        if (mark.test(line)) platform.state.limitAfter = platform.state.asked
      } }
      assert.equal(await run(['--site-url', platform.site, '--poll', '0.02', '--wait', '5', '--previous'], io, { now: () => NOW }), 1, out.text())
      assert.ok(out.text().match(/^stopped .*/m)[0].includes(said(good.slice(0, 7))), out.text())
      assert.equal(out.text().match(/^sent {4}/gm).length, 1)
    }
  })

  test('the daily limit stops a rollback in one line, says how many requests went out, and removes its worktree', async t => {
    for (const limitAfter of [0, 5]) {
      const { platform, fakes, rollback, worktrees } = await setup(t)
      platform.state.limitAfter = limitAfter
      const { code, text } = await rollback('--previous')
      assert.equal(code, 1, text)
      assert.equal(text.match(/Error 1027/g).length, 1, text)
      assert.match(text, /^sent {4}\d+ requests? to public addresses: /m)
      assert.equal(worktrees(), 1)
      if (!limitAfter) assert.deepEqual(fakes.calls().filter(MUTATING), [])
    }
  })
})

const STORED = 'app/src/lib/remote/stored.ts'
const formWith = more => JSON.stringify({ ...BEFORE_FORM, ...more })

async function setupForms(t) {
  const at = await setup(t)
  const { repo, platform, good: before } = at
  const comments = repo.commit({ [STORED]: 'deletedComments\n' }, 'deleted comments are kept')
  const keeps = repo.commit({ [STORED]: 'deletedComments asideOf\n' }, 'unread text is kept')
  const listed = repo.commit({ [FORM]: formWith() }, 'the list of forms')
  const newer = repo.commit({ [FORM]: formWith({ fields: [...BEFORE_FORM.fields, 'brandNew'] }) }, 'a new form')
  const newest = repo.commit({ 'docs/notes.md': 'later\n' }, 'later')
  const live = (commit, past, filled = true) => {
    platform.state.site = { commit, dirty: false }
    const all = [...past, ...(filled ? Array(HISTORY).fill(before) : [])].slice(0, HISTORY)
    platform.state.siteHistory = all.map(one => ({ commit: one, replaced: '2026-12-18T09:00:00.000Z' }))
  }
  const plan = (to, ...args) => at.rollback('--to', to, '--site', '--dry-run', ...args)
  return { ...at, before, comments, keeps, listed, newer, newest, live, plan }
}

const LOSS = (kind, from, to, sure) => `${kind}people ${sure === true ? 'would' : 'may'} lose unsent text on their device: the drafts, waiting changes and document text in the newer form that ${from.slice(0, 7)} writes. ${sure === true ? 'That version was live' : `Whether that version was live is unknown, because ${sure}`}, and the app at ${to.slice(0, 7)} deletes unsent text it cannot read`
const NOTE = to => `note    at ${to.slice(0, 7)}, a comment deleted without a connection can come back. A comment or an edit that couldn't be saved shows there without its words, and "Dismiss" there deletes them. Until then they stay on the device, unless the browser's storage is full: then a change made there can push them out.`
const has = (text, line) => assert.ok(text.split('\n').includes(line), `${line}\n\n${text}`)
const PASS = '. Pass --lose-unsent-text if you accept that'

describe('ops rollback and unsent text', { concurrency: 4 }, () => {
  test('a site from before the app kept unread text is refused after a newer form was live, and goes on only with the flag', async t => {
    const { comments, newer, live, plan, rollback, fakes } = await setupForms(t)
    live(newer, [])
    for (const { code, text } of [await plan(comments), await rollback('--to', comments, '--site')]) {
      assert.equal(code, 1, text)
      has(text, LOSS('refuse  ', newer, comments, true) + PASS)
      has(text, 'Not rolled back: 1 check refused.')
    }
    assert.deepEqual(fakes.calls().filter(MUTATING), [])
    const accepted = await plan(comments, '--lose-unsent-text')
    assert.equal(accepted.code, 0, accepted.text)
    has(accepted.text, LOSS('note    ', newer, comments, true))
    assert.match(accepted.text, /^Plan: site\.$/m)
  })

  test('the newer form counts from every release that was live, also after a first rollback', async t => {
    const { comments, keeps, newer, live, plan } = await setupForms(t)
    live(keeps, [newer])
    const { code, text } = await plan(comments)
    assert.equal(code, 1, text)
    has(text, LOSS('refuse  ', newer, comments, true) + PASS)
  })

  test('a version that keeps unread text is no loss, with the list of forms or from just before it', async t => {
    const { keeps, listed, newer, live, plan } = await setupForms(t)
    live(newer, [])
    for (const to of [keeps, listed]) {
      const { code, text } = await plan(to)
      assert.equal(code, 0, text)
      assert.doesNotMatch(text, /unsent text on their device|can come back/)
    }
  })

  test('while no newer form was live nothing is refused, also when the release has the list or main has a newer form that is not live yet', async t => {
    const { before, listed, newer, live, plan } = await setupForms(t)
    live(listed, [])
    const { code, text } = await plan(before)
    assert.equal(code, 0, text)
    assert.doesNotMatch(text, /unsent text on their device/)
    assert.doesNotMatch(text, new RegExp(newer.slice(0, 7)))
    has(text, NOTE(before))
  })

  test('a history that cannot tell refuses only when main has a newer form, and says why it is unknown', async t => {
    const { platform, repo, comments, listed, newer, live, plan } = await setupForms(t)
    const strange = 'e'.repeat(40)
    const cases = [
      [() => live(listed, [], false), '/version.json lists 0 earlier releases, so older ones may be missing'],
      [() => live(listed, [strange]), `/version.json lists ${strange.slice(0, 12)}, which this checkout does not know`],
      [() => live(strange, []), `the live site's commit is ${strange.slice(0, 12)}, which this checkout does not know`],
      [() => { platform.state.site = null }, "the live site's commit is unknown"],
    ]
    for (const [put, why] of cases) {
      put()
      const { code, text } = await plan(comments)
      assert.equal(code, 1, text)
      has(text, LOSS('refuse  ', newer, comments, why) + PASS)
      const accepted = await plan(comments, '--lose-unsent-text')
      has(accepted.text, LOSS('note    ', newer, comments, why))
    }
    repo.git('push', '--quiet', '--force', 'origin', `${listed}:main`)
    live(listed, [], false)
    const { code, text } = await plan(comments)
    assert.equal(code, 0, text)
    assert.doesNotMatch(text, /unsent text on their device/)
  })

  test('a list that cannot be read counts as a newer form', async t => {
    const { repo, comments, live, plan } = await setupForms(t)
    const broken = repo.commit({ [FORM]: '{' }, 'a broken list')
    live(broken, [])
    has((await plan(comments)).text, LOSS('refuse  ', broken, comments, true) + PASS)
  })

  test('the backend alone carries no app, so nothing is refused or noted for unsent text', async t => {
    const { before, newer, live, rollback } = await setupForms(t)
    live(newer, [])
    const { code, text } = await rollback('--to', before, '--backend', '--dry-run')
    assert.equal(code, 0, text)
    assert.doesNotMatch(text, /unsent text on their device|can come back/)
  })

  test('going back past the release that keeps deleted comments and unsaved words is a note, never a refusal', async t => {
    const { before, comments, keeps, live, plan } = await setupForms(t)
    for (const [commit, past] of [[comments, []], [keeps, []], [before, [comments]]]) {
      live(commit, past)
      const { code, text } = await plan(before)
      assert.equal(code, 0, text)
      if (commit !== before) has(text, NOTE(before))
    }
    live(keeps, [])
    const { text } = await plan(comments)
    assert.doesNotMatch(text, /can come back/)
  })

  test('the list of forms in this checkout still has every name from before the list', () => {
    const form = JSON.parse(readFileSync(join(import.meta.dirname, '../..', FORM), 'utf8'))
    for (const [kind, names] of Object.entries(BEFORE_FORM)) for (const name of names) assert.ok(form[kind]?.includes(name), `${FORM} lacks ${kind} ${name}`)
  })
})
