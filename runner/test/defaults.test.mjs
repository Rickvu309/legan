import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { fakeGitHub } from './fake-github.mjs'
import { deliver as previous } from './previous.mjs'
import { deliver } from '../deliver.mjs'
import { invalidJob } from '../work.mjs'

async function result(t, fn, base, mode, remote = 'up.stream') {
  const h = fakeGitHub(t)
  h.git('push', '-q', 'origin', h.base + ':refs/heads/' + base)
  h.set(() => ({ base }))
  h.repo.defaultBranch = base
  if (mode === 'resolve') {
    const first = await fn(h.work, { repo: h.repo, commands: { gh: h.gh } })
    assert.equal(first.type, 'done', first.error)
    h.work.onto = { number: 1, head: h.head, resolve: true }
    h.work.head = h.commit('Resolved', h.base)
    h.git('update-ref', 'refs/heads/' + h.branch, h.work.head)
  }
  if (mode === 'shared') Object.assign(h.work, { shared: { starter: 'a'.repeat(64) }, requestedBy: 'Member' })
  if (mode === 'chosen') h.work.options = { target: 'main', draft: true, reviewers: ['a'.repeat(39)] }
  h.git('remote', 'rename', 'origin', remote)
  h.repo.remote = remote
  assert.equal(invalidJob(h.work), null)
  const r = await fn(h.work, { repo: h.repo, commands: { gh: h.gh } })
  return r.error ?? r.type
}

for (const base of ['release/v1.2', 'release#2', 'v1+fix', '日本語', 'a'.repeat(201)]) {
  for (const mode of ['shared', 'resolve', 'personal', 'chosen']) test(mode + ' default ' + base.slice(0, 16), async t => {
    assert.equal(await result(t, previous, base, mode), 'done')
    assert.equal(await result(t, deliver, base, mode), 'done')
  })
}
for (const remote of ['team/a+#', '上流', 'up\u2028stream', 'up\u2029stream']) test('remote ' + JSON.stringify(remote), async t => {
  assert.equal(await result(t, previous, 'next', 'personal', remote), 'done')
  assert.equal(await result(t, deliver, 'next', 'personal', remote), 'done')
})
