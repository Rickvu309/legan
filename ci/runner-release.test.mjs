import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { generateKeyPairSync, verify } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const require = createRequire(new URL('../app/package.json', import.meta.url))
const { parse } = require('yaml')
const workflows = new URL('../.github/workflows/', import.meta.url)
const workflow = () => parse(readFileSync(new URL('runner-release.yml', workflows), 'utf8'))
const bytes = Buffer.from('{"format":1,"version":"1.2.3"}\n')
const list = bytes.toString('base64')

test('Runner releases start from a checked main commit', () => {
  const { on, jobs: { build }, concurrency, permissions } = workflow()
  assert.deepEqual(on, { workflow_dispatch: null })
  assert.deepEqual(permissions, {})
  assert.equal(concurrency, 'runner-release')
  assert.equal(build.if, "github.repository == 'Rickvu309/legan' && !github.event.repository.fork && github.ref == 'refs/heads/main' && github.ref_protected")
  assert.deepEqual(build.permissions, { contents: 'read', actions: 'read' })
  const [checkout, , retry, fallback, ci, setup, make] = build.steps
  assert.match(ci.run, /actions\/workflows\/ci.yml\/runs\?branch=main&event=push&head_sha=\$GITHUB_SHA/)
  assert.match(ci.run, /\.workflow_runs\[0\].conclusion[^]*= success/)
  for (const conclusion of ['success', 'failure', 'cancelled', '']) {
    const env = { GITHUB_SHA: 'abc', GITHUB_REPOSITORY: 'Rickvu309/legan', conclusion }
    const result = spawnSync('bash', ['-ec', 'gh() { echo "$conclusion"; }\n' + ci.run], { env })
    assert.equal(result.stdout.toString().trim(), 'CI abc: ' + (conclusion || 'missing'))
    assert.equal(result.status, conclusion === 'success' ? 0 : 1)
  }
  assert.deepEqual(checkout.with, { ref: '${{ github.sha }}', 'persist-credentials': false })
  assert.deepEqual(retry.with, checkout.with)
  assert.deepEqual(fallback.env, { REF: checkout.with.ref })
  assert.equal(setup.with['node-version'], '24')
  assert.equal(make.env, undefined)
  assert.match(make.run, /node runner\/install\/build.mjs/)
})

test('the release environment is checked before the list is signed', async t => {
  const { build, sign } = workflow().jobs
  assert.equal(sign.needs, 'build')
  const step = build.steps.find(step => step.id === 'environment')
  assert.equal(step.shell, 'bash')
  assert.deepEqual(step.env, { GH_TOKEN: '${{ github.token }}' })
  const endpoint = 'repos/Rickvu309/legan/environments/runner-signing'
  const stub = `gh() {
    test "$1" = api || return 1
    if [ "$2" = "$empty" ]; then return 0; fi
    case "$2" in
      ${endpoint}) echo "$settings" ;;
      ${endpoint}/deployment-branch-policies) echo "$rules" ;;
      *) return 1 ;;
    esac
    if [ "$2" = "$missing" ]; then echo '404' >&2; return 1; fi
  }`
  const main = { type: 'branch', name: 'main' }
  const run = ({ admin = { can_admins_bypass: false }, custom = true, policies = [main], count = policies.length, missing, empty, ok = false }) => {
    const settings = JSON.stringify({ ...admin, deployment_branch_policy: { custom_branch_policies: custom } })
    const rules = JSON.stringify({ total_count: count, branch_policies: policies })
    const env = { settings, rules, missing, empty, GITHUB_REPOSITORY: 'Rickvu309/legan' }
    const result = spawnSync('bash', ['-eo', 'pipefail', '-c', stub + '\n' + step.run], { env, encoding: 'utf8' })
    assert.equal(result.status, ok ? 0 : 1)
    assert.equal(result.stderr, '')
    assert.equal(result.stdout.trim(), ok ? '' : 'Runner release stopped: check the settings of the release environment.')
  }
  run({ ok: true })
  await t.test('the release rules apply to everyone', () => run({ admin: { can_admins_bypass: true } }))
  await t.test('the release settings are complete', () => run({ admin: {} }))
  run({ missing: endpoint })
  run({ missing: endpoint + '/deployment-branch-policies' })
  run({ empty: endpoint })
  run({ empty: endpoint + '/deployment-branch-policies' })
  run({ custom: false })
  run({ custom: null })
  run({ policies: [] })
  run({ policies: [{ ...main, type: 'tag' }] })
  run({ policies: [{ ...main, name: '*' }] })
  run({ policies: [main, main] })
  run({ count: 2 })
})

async function execute(step, env, fetch, file = bytes) {
  const output = []
  const log = []
  assert.equal(step.shell, 'node {0}')
  await runInNewContext(step.run, {
    process: { env: { ...env, GITHUB_OUTPUT: 'output' } }, Buffer, fetch,
    console: { log: message => log.push(message) },
    require(name) {
      if (name === 'node:crypto') return require(name)
      assert.equal(name, 'node:fs')
      return {
        readFileSync: path => path === 'out/runner/manifest.json' ? bytes : file,
        appendFileSync(path, value) {
          assert.equal(path, 'output')
          output.push(value)
        },
      }
    },
  })
  return { output: output.join(''), log }
}

test('A version keeps its original list', async () => {
  const { build, sign } = workflow().jobs
  const step = build.steps.at(-1)
  assert.equal(sign.needs, 'build')
  assert.equal(sign.if, "needs.build.outputs.list != ''")
  const check = (status, body, file) => execute(step, { GITHUB_REPOSITORY: 'Rickvu309/legan' }, async url => {
    assert.equal(url, 'https://api.github.com/repos/Rickvu309/legan/releases/tags/runner-1.2.3')
    return new Response(body, { status })
  }, file)
  assert.equal((await check(404)).output, 'list=' + list + '\n')
  await assert.rejects(check(403))
  await assert.rejects(check(404, null, Buffer.concat([bytes, Buffer.alloc(96000, 32)])))
  const existing = data => execute(step, { GITHUB_REPOSITORY: 'Rickvu309/legan' }, async url =>
    url === 'asset' ? new Response(data) : Response.json({ assets: [
      { name: 'list.json', url: 'asset' }, { name: 'signature.json' },
    ] }))
  assert.equal((await existing(bytes)).output, '')
  await assert.rejects(existing(bytes.subarray(0, -1)))
  await assert.rejects(check(200, '{"assets":[]}'))
})

test('Only the protected job signs the exact release list', async () => {
  const { sign } = workflow().jobs
  assert.equal(sign.environment, 'runner-signing')
  assert.deepEqual(sign.permissions, {})
  assert.equal(sign.steps.length, 1)
  const [step] = sign.steps
  assert.equal(step.uses, undefined)
  assert.deepEqual(step.env, { LIST: '${{ needs.build.outputs.list }}', KEY: '${{ secrets.RUNNER_SIGNING_KEY }}' })
  for (const name of readdirSync(workflows)) {
    const source = readFileSync(new URL(name, workflows), 'utf8')
    assert.equal(source.match(/runner-signing|RUNNER_SIGNING_KEY/gi)?.length ?? 0, name === 'runner-release.yml' ? 3 : 0)
  }
  const skip = await execute(step, { LIST: list })
  assert.equal(skip.output, '')
  assert.deepEqual(skip.log, ['Runner release skipped: not switched on.'])
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const KEY = privateKey.export({ format: 'pem', type: 'pkcs8' })
  const result = await execute(step, { LIST: list, KEY })
  assert.deepEqual(result.log, [])
  const [, signature] = /^signature=(.+)\n$/.exec(result.output)
  const { signatures } = JSON.parse(signature)
  assert.deepEqual(signatures.map(entry => entry.key), ['release-1'])
  assert.ok(verify(null, Buffer.concat([Buffer.from('legan-runner-list-v1\n'), bytes]), publicKey, Buffer.from(signatures[0].signature, 'base64')))
  const other = generateKeyPairSync('ed448').privateKey.export({ format: 'pem', type: 'pkcs8' })
  await assert.rejects(execute(step, { LIST: list, KEY: other }))
  await assert.rejects(execute(step, { LIST: list, KEY: 'invalid' }))
})

test('Publication creates one version with both release files', () => {
  const { publish } = workflow().jobs
  assert.deepEqual(publish.needs, ['build', 'sign'])
  assert.equal(publish.if, "needs.sign.outputs.signature != ''")
  assert.deepEqual(publish.permissions, { contents: 'write' })
  assert.equal(publish.environment, undefined)
  assert.equal(publish.steps.length, 1)
  const [{ run, env }] = publish.steps
  assert.equal(env.LIST, '${{ needs.build.outputs.list }}')
  assert.equal(env.SIGNATURE, '${{ needs.sign.outputs.signature }}')
  assert.deepEqual(run.match(/gh release \w+/g), ['gh release create'])
  assert.match(run, /gh release create "\$tag" list.json signature.json .*--target "\$GITHUB_SHA"/)
})
