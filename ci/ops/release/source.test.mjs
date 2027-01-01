import assert from 'node:assert/strict'
import test from 'node:test'
import { programFor } from './run.mjs'
import { sourceProblem } from './source.mjs'

const ask = (node, code = 0) => {
  const env = {}
  const service = { name: 'api', repoTriggers: { edges: [] }, serviceInstances: { edges: [{ node: { rootDirectory: null, source: { repo: null }, ...node } }] }, ...(node.triggers && { repoTriggers: { edges: [{ node: { branch: 'main' } }] } }) }
  programFor.set(env, () => ({ code, stdout: JSON.stringify({ data: { project: { services: { edges: [{ node: { name: 'postgres' } }, { node: service }] } } } }) }))
  return sourceProblem({ root: '.', env })
}

test('a release stops when Railway has a source of its own, or would look for the folder inside the upload', async () => {
  for (const rootDirectory of [null, '', '/']) assert.equal(await ask({ rootDirectory }), null)
  assert.match(await ask({ rootDirectory: '/server' }), /looks for \/server inside/)
  assert.match(await ask({ source: { repo: 'a/b' } }), /Disconnect the repository/)
  assert.match(await ask({ triggers: true }), /Disconnect the repository/)
  assert.match(await ask({}, 1), /did not say/)
})
