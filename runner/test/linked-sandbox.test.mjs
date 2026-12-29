import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { capture } from '../checks.mjs'
import { claimFolder, keepPackages } from '../place.mjs'
import { contained, sandboxProblem } from '../sandbox.mjs'
import { checkout } from '../work.mjs'
import { repository } from './git-fixture.mjs'
import { linkedHome } from './harness.mjs'

const problem = process.platform === 'win32' ? 'Legan tests on Linux and macOS' : await sandboxProblem()

const options = { skip: problem ? `needs a sandbox: ${problem.slice(0, 60)}` : false }

const buildThrough = link => async t => {
  const { root, home } = linkedHome(t, link)
  const { folder, first } = repository(root, 'app', { '.gitignore': 'installed\n' })
  const signal = AbortSignal.timeout(60000)
  const context = { id: 'run_00000000000000000000000001', home, repo: { install: 'true' }, contained, signal, log: assert.fail }
  const { dir, kept, release } = await claimFolder({ repository: 'app', key: 'WO-1' }, context)
  try {
    const place = await checkout({ path: folder }, dir, { base: first, start: first }, 'main', { signal, contain: contained, reads: [] })
    const result = await capture(contained('touch installed && echo kept > "$HOME/package"', { folder: place.code, temp: place.temp, ownHome: place.ownHome }), { signal, timeout: 10000 })
    assert.ok(result.ok, result.stderr)
    await keepPackages(place, kept, { commit: first })
    place.setAside([place.ownHome])
    rmSync(join(place.code, 'installed'))
    await place.givePackages(kept)
    assert.ok(existsSync(join(place.code, 'installed')))
    const codex = await place.giveAgentHome(kept, 'codex')
    for (const path of [place.ownHome, codex]) assert.equal(readFileSync(join(path, 'package'), 'utf8'), 'kept\n')
  } finally {
    await release()
  }
  assert.ok(!existsSync(join(dir, 'code', 'installed')))
}

test("a build works when Legan's folder is reached through a link (inside)", options, buildThrough('inside'))
test("a build works when Legan's folder is reached through a link (.legan)", options, buildThrough('.legan'))
test("a build works when Legan's folder is reached through a link (outside)", options, buildThrough('outside'))
test("a build works when Legan's folder is reached through a link (home)", options, buildThrough('home'))
