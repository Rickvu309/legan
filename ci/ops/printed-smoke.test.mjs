import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'
import { run as deployRun } from './deploy.mjs'
import { collect, fakeTools, listed, makeRepo, startPlatform } from './release/harness.mjs'

const ROOT = join(import.meta.dirname, '../..')

const start = args => new Promise(resolve => {
  execFile(process.execPath, args, { cwd: ROOT }, (error, stdout, stderr) => resolve({ ended: error ? error.signal ?? error.code : 0, said: stdout + stderr }))
})

test('the smoke check that a plan prints passes as printed, in every state of the switch', async t => {
  const platform = await startPlatform()
  const repo = makeRepo({ backendOrigin: platform.backend })
  const fakes = fakeTools(platform)
  t.after(async () => { await platform.close(); repo.remove(); fakes.remove() })
  const commit = repo.commit(listed(platform, { next: 'known', open: ['task', 'factory'], ready: ['room'] }))
  repo.commit({ 'app/src/App.jsx': 'export const a = 2\n' })
  platform.seed([commit])
  Object.assign(platform.state, { site: { commit, dirty: false }, runner: '0.2.2', move: 'split', roomWaits: true })
  for (const state of ['never', 'back', 'on']) {
    platform.state.switch = state
    const plan = collect(repo.work, fakes.env)
    await deployRun(['--site-url', platform.site, '--site', '--dry-run'], plan.io)
    const [, printed] = plan.text().match(/^ {2}smoke {4}node (.*)$/m)
    const { ended, said } = await start(printed.replace('<backend commit>', commit).replace('<site commit>', commit).split(' '))
    assert.equal(ended, 0, `${state}: ended with ${ended}\n${said}`)
  }
})
