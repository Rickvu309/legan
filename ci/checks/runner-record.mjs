import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, normalize } from 'node:path'

export const summary = 'a part of the runner tests is skipped only when nothing its tests read has changed, and a run that left tests out is never taken for a whole one'
export const fix = 'name the same files in the git rev-parse line of the runner job in .github/workflows/ci.yml and in the inputs of the runner test in ci/nx/projects.json'

const OUTSIDE = /['"`]\.\.\/\.\.\/([^'"`]+)['"`]/g
const PIECES = /['"`]\.\.['"`]\s*,\s*['"`]\.\.['"`]|['"`]\.\.\/\.\.\/?['"`]/

const SWITCH = 'LEGAN_REAL_PROCESS_TESTS'

const differences = (where, named, needed) => [
  ...needed.filter(path => !named.includes(path)).map(path => `${where} does not name ${path}.`),
  ...named.filter(path => !needed.includes(path)).map(path => `${where} names ${path}, which no runner test reads.`),
]

export function check({ root }) {
  const read = path => readFileSync(join(root, path), 'utf8')
  const tests = readdirSync(join(root, 'runner/test')).filter(name => name.endsWith('.mjs')).sort().map(name => ({ name, text: read(`runner/test/${name}`) }))
  const outside = [...new Set(tests.flatMap(({ text }) => [...text.matchAll(OUTSIDE)].map(([, path]) => normalize(path))).filter(path => !path.startsWith('..') && existsSync(join(root, path))))]
  const key = read('.github/workflows/ci.yml').match(/\n {2}runner:\n(?: {4}.*\n|\n)*? {4}.*git rev-parse (.+)\)/)?.[1]
  if (!key) return ['The runner job in .github/workflows/ci.yml has no git rev-parse line for its record.']
  const job = read('.github/workflows/ci.yml').match(/\n {2}runner:(\n(?: {4}.*\n|\n)*)/)[1]
  const { inputs } = JSON.parse(read('ci/nx/projects.json')).projects.find(project => project.name === 'runner').targets.test
  return [
    ...tests.filter(({ text }) => PIECES.test(text)).map(({ name }) => `runner/test/${name} builds a path out of runner/ in pieces. Write it whole, as '../../shared/router.ts', so this check can read it.`),
    ...differences('The key of the runner job', key.split(' ').map(ref => ref.replace(/^HEAD:/, '')), ['runner', '.node-version', '.bun-version', 'ci/runner-tests.mjs', ...outside]),
    ...!job.includes(`\n    env:\n      ${SWITCH}: '1'\n`) ? [`The runner job does not set ${SWITCH}: '1' for the whole job, so tests would be left out.`] : [],
    ...!new RegExp(`sha256sum <<< "\\$trees [^"]*\\$${SWITCH}"`).test(job) ? [`The key of the runner job does not name $${SWITCH}, so a run that left tests out would count as a whole one.`] : [],
    ...!inputs.some(input => input.env === SWITCH) ? [`The input list of the runner test does not name { "env": "${SWITCH}" }, so a run that left tests out would count as a whole one.`] : [],
    ...differences('The input list of the runner test', inputs.filter(input => typeof input === 'string'), ['toolchain', '{workspaceRoot}/runner/**/*', ...outside.map(path => `{workspaceRoot}/${path}`)]),
  ]
}
