import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { walkNpm } from '../../app/scripts/npm-walk.mjs'
import { check } from './bun-cwd.mjs'
import { repo } from './fixtures/repo.mjs'

const EARLY = ['bun', '--cwd'].join(' ')
const r = repo({
  'good.mjs': "run('bun run --cwd site check')\nstep('bun', ['run', '--cwd', 'site', 'check'])\nrun('bun install --frozen-lockfile --cwd site')\n",
})
after(r.cleanup)

const lanes = [...new Map([...readFileSync(join(import.meta.dirname, '../run.mjs'), 'utf8').matchAll(/(atRoot|inApp)\('[^']+', (['`])(bun .*?)\2\)/g)]
  .map(([, at, , command]) => [command, { folder: at === 'inApp' ? 'app' : '.', args: command.replace(/\$\{.*/, 'one.test.ts').split(' ').slice(1) }])).values()]
const place = ({ folder, args }) => args.includes('--cwd') ? args[args.indexOf('--cwd') + 1] : folder
const script = ({ args }) => args.find((arg, i) => !arg.startsWith('-') && arg !== 'run' && args[i - 1] !== '--cwd')

test('a script that fails also fails its lane, for every bun command ci/run.mjs starts', () => {
  for (const folder of ['server', 'site', 'cli', 'runner', 'docs-site', '.railway', 'app']) {
    assert.ok(lanes.some(lane => place(lane) === folder), `no bun command for ${folder} was read from ci/run.mjs`)
    const scripts = Object.fromEntries(lanes.filter(lane => place(lane) === folder).map(lane => [script(lane), 'exit 3']))
    r.write(join(folder, 'package.json'), JSON.stringify({ scripts }))
  }
  for (const lane of lanes) {
    const walk = walkNpm(lane.args, { cwd: join(r.root, lane.folder) })
    assert.equal(walk.status, 3, `bun ${lane.args.join(' ')} ended with ${walk.status} without running its script\n${walk.output}`)
  }
})

test('the walk ends well and runs nothing when the folder comes before run, as bun 1.4.2 does', () => {
  r.write('early/package.json', JSON.stringify({ scripts: { check: 'exit 3' } }))
  const walk = walkNpm(['--cwd', 'early', 'run', 'check'], { cwd: r.root })
  assert.equal(walk.status, 0)
  assert.match(walk.output, /^Usage: bun run/)
})

test('the folder after run passes, and the folder before run is named in a script, a workflow, a package file, a page and a list of arguments', () => {
  assert.deepEqual(check(r), [])
  r.write('a.mjs', `const ok = 1\nrun('${EARLY} site run check')\n`)
  r.write('.github/workflows/b.yml', `- run: ${EARLY} site run check\n`)
  r.write('c/package.json', JSON.stringify({ scripts: { check: `${EARLY}=../site run check` } }))
  r.write('d.md', `Run \`${EARLY.replace(' ', ' --silent ')} site run check\`.\n`)
  r.write('e.mjs', `step('${EARLY.replace(' ', "', ['")}', 'site', 'run', 'check'])\n`)
  assert.deepEqual(check(r), ['.github/workflows/b.yml:1', 'a.mjs:2', 'c/package.json:1', 'd.md:1', 'e.mjs:1'].map(at => `${at} puts --cwd before run.`))
})
