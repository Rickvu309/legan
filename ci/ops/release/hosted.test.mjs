import assert from 'node:assert/strict'
import test from 'node:test'
import { handOver } from './hosted.mjs'
import { programFor } from './run.mjs'

async function ask(command, argv, { set = 'on', going = '', code = 0, prebuilt } = {}) {
  const env = prebuilt ? { LEGAN_PREBUILT: prebuilt } : {}
  const started = []
  const lines = []
  programFor.set(env, (name, args) => {
    if (args[0] === 'workflow') started.push(args.join(' '))
    return { code, stdout: args[0] === 'api' ? set + '\n' : going }
  })
  const answer = await handOver(command, argv, { env, cwd: '.', out: line => lines.push(line), err: line => lines.push(line) })
  return { answer, started, text: lines.join('\n') }
}

test('while GitHub releases main, deploy asks GitHub and every other change from a computer is refused', async () => {
  const deploy = await ask('deploy', [])
  assert.equal(deploy.answer, 0)
  assert.deepEqual(deploy.started, ['workflow run deploy.yml --ref main -f component=product -f operation=release'])
  for (const [command, argv] of [['deploy', ['--site']], ['rollback', ['--previous']], ['restart', []], ['move', ['on']]]) {
    const { answer, started, text } = await ask(command, argv)
    assert.equal(answer, 1)
    assert.deepEqual(started, [])
    assert.match(text, /LEGAN_AUTO_DEPLOY is on/)
  }
})

test('a command runs here when GitHub is off and idle, inside the hosted release, or when GitHub does not answer', async () => {
  assert.equal((await ask('deploy', [], { set: 'off' })).answer, null)
  assert.equal((await ask('deploy', [], { prebuilt: '/assets' })).answer, null)
  const silent = await ask('rollback', ['--previous'], { code: 1 })
  assert.equal(silent.answer, null)
  assert.match(silent.text, /did not say/)
  const busy = await ask('deploy', [], { set: 'off', going: 'https://github.com/run/1' })
  assert.equal(busy.answer, 1)
  assert.match(busy.text, /a release runs on GitHub: https/)
})
