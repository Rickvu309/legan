import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as v1 from '../../../runner/install/build-v1.mjs'
import { isVersion } from '../../../runner/restart.mjs'
import { provideList } from '../../../site/scripts/runner-list.mjs'

export async function checkRunner(root, sha, env, dryRun, refusals, say) {
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
  const blob = name => git('show', sha + ':runner/' + name)
  let temp
  try {
    if (!git('ls-tree', sha, '--', 'runner/package.json').length) return
    const { version, runnerKeys } = JSON.parse(blob('package.json'))
    if (!runnerKeys?.length) return say?.('Signed release list: not switched on.')
    if (!isVersion(version)) throw new Error()
    temp = mkdtempSync(join(tmpdir(), 'runner-proof-'))
    await provideList(join(temp, 'runner', version), version, runnerKeys, env, dryRun, format => {
      const builder = { 1: v1 }[format]
      if (!builder) throw new Error('unsupported format')
      const source = join(temp, 'source')
      mkdirSync(join(source, 'install'), { recursive: true })
      for (const name of git('ls-tree', '-r', '--name-only', sha + ':runner').toString().split('\n')) {
        if ((builder.shipped(name) && /^[\w.-]+$/.test(name)) || /^install\/(node\.json|install\.(sh|ps1))$/.test(name)) writeFileSync(join(source, name), blob(name))
      }
      builder.buildInstall(temp, { source })
    })
  } catch (error) {
    refusals.push(sha.slice(0, 7) + ' ' + (error.message.startsWith('Couldn’t verify runner') ? error.message : 'Couldn’t build the runner list. Check the target commit and the release store.'))
  } finally {
    if (temp) rmSync(temp, { recursive: true, force: true })
  }
}
