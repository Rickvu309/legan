import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { deliver } from '../deliver.mjs'
import { fakeGitHub } from './fake-github.mjs'

const found = spawnSync('gh', ['--version'], { encoding: 'utf8' })
const only = { skip: process.platform === 'win32' ? 'Windows keeps document work only' : found.error && !process.env.CI ? 'gh is not on this computer' : false }
const NOWHERE = 'http://127.0.0.1:9'

function ask(hub, args) {
  const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GH|GITHUB)_/.test(name)))
  const env = { ...own, GH_TOKEN: 'not-a-token', GH_CONFIG_DIR: hub.dir, HTTPS_PROXY: NOWHERE, https_proxy: NOWHERE, NO_PROXY: '', no_proxy: '', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' }
  const { stdout, stderr, error } = spawnSync('gh', args, { cwd: hub.dir, env, input: 'What was asked', encoding: 'utf8', timeout: 20_000 })
  assert.equal(error, undefined, String(error))
  return stdout + stderr
}

const understood = (hub, args) => assert.match(ask(hub, args), /proxyconnect|error connecting to/, `gh ${args.join(' ')}`)

test('the real gh knows every command, flag and field that a delivery uses', only, async t => {
  assert.equal(found.status, 0, found.stderr)
  const hub = fakeGitHub(t)
  const send = work => deliver({ ...hub.work, ...work }, { repo: hub.repo, commands: { gh: hub.gh } })
  assert.equal((await send({ options: { draft: true, reviewers: ['sue'] } })).type, 'done')
  assert.equal((await send({ options: { reviewers: ['sue'] } })).type, 'done')
  assert.equal((await send({ pullRequest: 1 })).type, 'done')
  const calls = hub.read().calls
  assert.deepEqual([...new Set(calls.map(call => call.slice(0, 2).join(' ')))].sort(), ['api graphql', 'api repos/acme/app/pulls/1/requested_reviewers', 'pr create', 'pr list', 'pr view', 'repo view'])
  for (const call of calls) understood(hub, call)
  assert.match(ask(hub, ['pr', 'list', '-R', 'github.com/acme/app', '--json', 'number,noSuchField']), /Unknown JSON field: "noSuchField"/)
  assert.match(ask(hub, ['pr', 'list', '-R', 'github.com/acme/app', '--no-such-flag']), /unknown flag: --no-such-flag/)
  assert.match(ask(hub, ['auth', 'token', '--hostname', 'github.com']), /not-a-token/)
})
