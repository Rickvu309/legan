import assert from 'node:assert/strict'
import test from 'node:test'
import { collect, fakeTools, makeRepo, startPlatform } from './release/harness.mjs'
import { partsAt } from './release/state.mjs'
import { run } from './status.mjs'

async function setup(t, tools = {}) {
  const platform = await startPlatform()
  const repo = makeRepo({ backendOrigin: platform.backend })
  platform.state.site = { commit: repo.first, dirty: false }
  platform.state.backend = repo.first
  const fakes = fakeTools(platform, tools)
  t.after(async () => { await platform.close(); repo.remove(); fakes.remove() })
  const status = async (...args) => {
    const out = collect(repo.work, fakes.env)
    const code = await run(['--site-url', platform.site, ...args], out.io)
    return { code, text: out.text() }
  }
  return { platform, repo, fakes, status }
}

test('everything at origin/main says nothing to deploy and exits 0', async t => {
  const { repo, status } = await setup(t)
  const { code, text } = await status()
  assert.equal(code, 0)
  assert.match(text, new RegExp(`^origin/main  ${repo.first.slice(0, 7)}, ci success$`, 'm'))
  assert.match(text, /^site {9}\w{7}, up to date$/m)
  assert.match(text, /^backend {6}\w{7}, up to date$/m)
  assert.match(text, /Nothing to deploy/)
})

test('matching revisions still need a real commit and a clean build', t => {
  const repo = makeRepo({ backendOrigin: 'https://example.invalid' })
  t.after(repo.remove)
  const both = commit => partsAt(repo.work, { site: { commit }, backend: { commit, dirty: true } }, commit)
  const { site, backend } = both(repo.first)
  assert.equal(site.needs, false)
  assert.equal(backend.needs, true)
  assert.deepEqual(backend.judged, { runtime: [], other: [] })
  for (const part of [site, backend]) {
    assert.equal(part.behind, 0)
    assert.deepEqual(part.touched, [])
    assert.deepEqual(part.migrations, [])
    assert.equal(part.runnerChanged, false)
  }
  for (const part of Object.values(both('e'.repeat(40)))) assert.equal(part.known, false)
})

test('only an added backend migration counts when a migration was also edited', t => {
  const repo = makeRepo({ backendOrigin: 'https://example.invalid' })
  t.after(repo.remove)
  const live = { commit: repo.first }
  const first = 'server/src/modules/files/migrations/001_files.sql'
  const second = 'server/src/modules/files/migrations/002_more.sql'
  const head = repo.commit({ [first]: 'select 1', [second]: 'select 2' })
  const { site, backend } = partsAt(repo.work, { site: live, backend: live }, head)
  assert.deepEqual(site.migrations, [])
  assert.deepEqual(backend.migrations, [second])
})

test('commits since the live ones show what they touch, new migrations, and what to deploy', async t => {
  const { repo, status } = await setup(t)
  repo.commit({ 'app/src/App.jsx': 'export const a = 1\n' })
  repo.commit({ 'server/src/modules/files/migrations/002_more.sql': 'alter table files add column n int;\n' })
  const { code, text } = await status()
  assert.equal(code, 1)
  assert.match(text, /^site {9}\w{7}, 2 commits behind, touching server\/ app\/$/m)
  assert.match(text, /^backend {6}\w{7}, 2 commits behind, touching server\/ app\/, 1 new migration: server\/src\/modules\/files\/migrations\/002_more\.sql$/m)
  assert.match(text, /^To deploy: site and backend\./m)
})

test('commits that touch nothing a part serves leave it with nothing to deploy', async t => {
  const { repo, status } = await setup(t)
  repo.commit({ 'docs/notes.md': 'more notes\n' })
  repo.commit({ 'server/src/main.ts': 'export const b = 2\n' })
  const { code, text } = await status()
  assert.equal(code, 1)
  assert.match(text, /^site {9}\w{7}, 2 commits behind, touching server\/, nothing to deploy, no change it serves$/m)
  assert.match(text, /^To deploy: backend\./m)
})

test('a Worker with no version answer, a dirty build or a commit off main must be deployed', async t => {
  const { platform, repo, status } = await setup(t)
  platform.state.site = null
  platform.state.backend = '0.1.0'
  let { code, text } = await status()
  assert.equal(code, 1)
  assert.match(text, /^site {9}unknown, \/version\.json answered 404$/m)
  assert.match(text, /^backend {6}0\.1\.0, 0\.1\.0 is not a commit this checkout knows$/m)
  platform.state.site = { commit: repo.first, dirty: true }
  platform.state.backend = 'f'.repeat(40)
  ;({ code, text } = await status())
  assert.match(text, /^site {9}\w{7}, 0 commits behind, it was built from a checkout with uncommitted changes$/m)
  assert.match(text, /^backend {6}ffffffffffff, f{40} is not a commit this checkout knows$/m)
  assert.match(text, /^To deploy: site and backend\./m)
})

test('--json prints one object, and status only reads: no platform tool runs and nothing is posted', async t => {
  const { platform, repo, fakes, status } = await setup(t, { ci: 'failure' })
  repo.commit({ 'runner/cli.mjs': 'export const r = 1\n' })
  const { code, text } = await status('--json')
  assert.equal(code, 1)
  const state = JSON.parse(text)
  assert.equal(state.main, repo.git('rev-parse', 'HEAD'))
  assert.deepEqual(state.ci, { green: false, text: 'ci failure' })
  assert.deepEqual(state.due, ['site'])
  assert.equal(state.site.runnerChanged, true)
  assert.deepEqual(fakes.calls().map(c => `${c.name} ${c.args.slice(0, 2).join(' ')}`).sort(), ['gh run list', 'gh run list', 'railway deployment list'])
  assert.deepEqual(platform.state.writes, [])
})

test('the newest green commit on main is named with the command that deploys it', async t => {
  const { repo, fakes, status } = await setup(t)
  const green = repo.commit({ 'app/src/App.jsx': 'export const a = 20\n' })
  const tip = repo.commit({ 'server/src/main.ts': 'export const s = 20\n' })
  fakes.set({ runs: { [repo.first]: 'success', [green]: 'success', [tip]: 'in_progress' } })
  let { text } = await status()
  assert.match(text, /^origin\/main  \w{7}, ci in_progress$/m)
  assert.match(text, new RegExp(`^newest green ${green.slice(0, 7)}, 1 commit behind origin/main, ahead of the live site: git switch --detach ${green} && node ci/ops\\.mjs deploy --commit ${green}$`, 'm'))
  fakes.set({ runs: { [tip]: 'success' } })
  ;({ text } = await status())
  assert.match(text, new RegExp(`^newest green ${tip.slice(0, 7)}, the tip of origin/main, ahead of the live site and backend: git switch --detach ${tip} && `, 'm'))
  fakes.set({ runs: { [repo.first]: 'success' }, ci: null })
  ;({ text } = await status())
  assert.match(text, new RegExp(`^newest green ${repo.first.slice(0, 7)}, 2 commits behind origin/main, nothing to deploy at it$`, 'm'))
})
