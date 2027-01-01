import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, matchesGlob, normalize, posix } from 'node:path'
import { UI_TEST_FILES } from '../remote/ui-tests.mjs'
import { GROUPS, stackTests } from '../tests.mjs'

export const summary = 'every test file is run by some lane'
export const fix = 'a lane runs a test only when one of its globs matches the path. Put the test where a glob already reaches, or widen the glob where the lane reads it: GROUPS or stackTests in ci/tests.mjs, UI_TEST_FILES in ci/remote/ui-tests.mjs, the node --test script in the package.json of that package, or the default list in server/scripts/test.mjs.'

export const isTest = file => /\.(?:ui-)?(?:test|spec)\.[cm]?[jt]sx?$/.test(file)

export function testArgs(command) {
  const at = command.lastIndexOf('node --test')
  if (at < 0) return []
  const args = []
  for (const [, single, double, bare] of command.slice(at + 'node --test'.length).matchAll(/'([^']*)'|"([^"]*)"|(\S+)/g)) {
    if (bare && /^(?:&&|\|\|?|;)$/.test(bare)) break
    const arg = single ?? double ?? bare
    if (!arg.startsWith('-')) args.push(arg)
  }
  return args
}

export function runnerDefaults(text) {
  const list = text.match(/\[\s*'--test'\s*,[^\n]*?:\s*\[([^\]]*)\]/)
  return list ? [...list[1].matchAll(/'([^']+)'|"([^"]+)"/g)].map(m => m[1] ?? m[2]) : []
}

function packageLanes(root, pkg) {
  const file = join(root, pkg, 'package.json')
  if (!existsSync(file)) return []
  const scripts = JSON.parse(readFileSync(file, 'utf8')).scripts ?? {}
  return Object.entries(scripts).flatMap(([name, command]) => {
    const runner = command.match(/^node (\S+\.mjs)$/)?.[1]
    const globs = command.includes('node --test') ? testArgs(command)
      : runner && existsSync(join(root, pkg, runner)) ? runnerDefaults(readFileSync(join(root, pkg, runner), 'utf8'))
        : []
    return globs.length ? [{ name: `${pkg}/package.json ${name}`, globs: globs.map(glob => normalize(join(pkg, glob))) }] : []
  })
}

const NOT_PACKAGES = /(^|\/)node_modules\/|^ci\/nx\//

export const packageDirs = files => [...new Set(files
  .filter(f => posix.basename(f) === 'package.json' && f.includes('/') && !NOT_PACKAGES.test(f))
  .map(f => posix.dirname(f)))].sort()

export const ownPackage = (packages, file) => packages.filter(pkg => file.startsWith(`${pkg}/`)).sort((a, b) => b.length - a.length)[0] ?? null

export function lanes(root, packages) {
  return [
    ...GROUPS.map(group => ({ name: `ci/tests.mjs ${group.name}`, globs: group.globs })),
    { name: 'ci/tests.mjs stackTests', globs: stackTests(root) },
    { name: 'ci/remote/ui-tests.mjs UI_TEST_FILES', globs: [UI_TEST_FILES] },
    ...packages.flatMap(pkg => packageLanes(root, pkg)),
  ]
}

export function check({ root }) {
  const listed = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' }).split('\0')
    .filter(f => f && !/(^|\/)node_modules\//.test(f) && existsSync(join(root, f)))
    .sort()
  const packages = packageDirs(listed)
  const files = listed.filter(isTest)
  const all = lanes(root, packages)
  return files
    .filter(file => !all.some(lane => lane.globs.some(glob => matchesGlob(file, glob))))
    .map(file => {
      const pkg = ownPackage(packages, file)
      const own = pkg ? all.filter(lane => lane.name.startsWith(`${pkg}/package.json `)).map(lane => lane.name) : []
      return `${file} is run by no lane: no glob in ${own.length ? own.join(', ') : 'ci/tests.mjs or ci/remote/ui-tests.mjs'} matches it.`
    })
}
