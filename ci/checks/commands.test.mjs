import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { resolve } from 'node:path'
import { check, commandsIn, words } from './commands.mjs'
import { repo } from './fixtures/repo.mjs'

test('main passes', () => {
  assert.deepEqual(check({ root: resolve(import.meta.dirname, '../..') }), [])
})

test('splits a command into words, keeping quotes and placeholders whole', () => {
  assert.deepEqual(words(' a --v "$(git rev-parse x)" <site origin> && echo'), ['a', '--v', '"$(git rev-parse x)"', '<site origin>'])
  assert.deepEqual(words(' all # comment'), ['all'])
})

test('reads commands only from code', () => {
  const md = 'Run node ci/x.mjs in prose.\n\nRun `node ci/run.mjs changed` first.\n\n```sh\nfor i in 1; do node ci/smoke.mjs a --version "$SHA" && break; done\n```\n'
  assert.deepEqual(commandsIn(md), [
    { line: 3, entry: 'ci/run.mjs', args: ['changed'] },
    { line: 6, entry: 'ci/smoke.mjs', args: ['a', '--version', '"$SHA"'] },
  ])
})

const r = repo({
  'ci/run.mjs': "const MODES = ['changed', 'all']\nparseArgs({ options: { json: { type: 'boolean' }, 'no-build': { type: 'boolean' } } })\n",
  'ci/smoke.mjs': "parseArgs({ options: { backend: { type: 'string' } } })\n",
  'ci/dev.mjs': "await import(`./dev/${name}.mjs`)\nif (argv.includes('--help')) help()\n",
  'ci/dev/land.mjs': "export function run(argv) { return argv.includes('--dry-run') }\n",
  'README.md': 'ok\n',
})
after(r.cleanup)
const problemsFor = text => {
  r.write('docs/RUN.md', text)
  return check(r)
}

test('passes commands that match their scripts', () => {
  assert.deepEqual(problemsFor('`node ci/run.mjs changed --json` and `node ci/run.mjs <lane>` and `node ci/smoke.mjs <origin> [--backend <url>]` and `node ci/dev.mjs land --dry-run` and `node ci/dev.mjs --help`\n'), [])
})

test('fails a missing entry point, mode, command or flag', () => {
  assert.deepEqual(problemsFor('`node ci/gone.mjs`\n'), ['docs/RUN.md:1 quotes "node ci/gone.mjs" but ci/gone.mjs does not exist.'])
  assert.deepEqual(problemsFor('`node ci/run.mjs chnaged`\n'), ['docs/RUN.md:1 quotes "node ci/run.mjs chnaged" but ci/run.mjs has no mode chnaged. It takes changed, all.'])
  assert.deepEqual(problemsFor('`node ci/dev.mjs lnad`\n'), ['docs/RUN.md:1 quotes "node ci/dev.mjs lnad" but ci/dev/lnad.mjs does not exist.'])
  assert.deepEqual(problemsFor('```sh\nnode ci/smoke.mjs https://legan.app --backnd "$B"\n```\n'), ['docs/RUN.md:2 quotes "node ci/smoke.mjs https://legan.app --backnd "$B"" but ci/smoke.mjs takes no --backnd.'])
  assert.deepEqual(problemsFor('`node ci/dev.mjs land --dry`\n'), ['docs/RUN.md:1 quotes "node ci/dev.mjs land --dry" but ci/dev.mjs takes no --dry.'])
})
