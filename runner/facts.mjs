import { basename, matchesGlob } from 'node:path'
import { git } from './git.mjs'

const TEST_FOLDER = /(?:^|\/)(?:tests?|__tests__|specs?|e2e|fixtures?|__fixtures__|mocks?|__mocks__)\//i
const TEST_FILE = /(?:\.|_|-)(?:test|spec)s?\.[^/]+$|(?:^|\/)test_[^/]*$|(?:^|\/)[^/]+(?:Test|Tests|Spec)\.(?:java|kt|kts|scala|cs|fs|swift|php|groovy)$/
const DECIDES = new RegExp([
  String.raw`(?:^|/)(?:AGENTS|CLAUDE)\.md$`, String.raw`^\.github/(?:workflows|actions)/`, String.raw`(?:^|/)\.gitlab-ci\.ya?ml$`, String.raw`^\.circleci/`, String.raw`^\.buildkite/`, String.raw`(?:^|/)(?:Jenkinsfile|azure-pipelines\.ya?ml|bitbucket-pipelines\.yml|\.travis\.yml)$`,
  String.raw`(?:^|/)(?:Makefile|makefile|GNUmakefile|[Jj]ustfile|Taskfile\.ya?ml|noxfile\.py|tox\.ini|pytest\.ini|conftest\.py|setup\.cfg|pyproject\.toml|ruff\.toml|\.ruff\.toml|\.flake8|mypy\.ini|\.coveragerc)$`,
  String.raw`(?:^|/)(?:eslint|jest|vitest|vite|playwright|cypress|karma|babel|stylelint|prettier|webpack|nx|turbo)\.(?:config|setup|workspace)\.[^/]+$`, String.raw`(?:^|/)\.(?:eslintrc|stylelintrc|prettierrc|mocharc|oxlintrc|swiftlint|rubocop|golangci|nycrc|c8rc)[^/]*$`,
  String.raw`(?:^|/)(?:biome\.jsonc?|nx\.json|turbo\.json|tsconfig[^/]*\.json|\.rspec|phpunit\.xml(?:\.dist)?|clippy\.toml|\.clippy\.toml)$`, String.raw`^\.cargo/config(?:\.toml)?$`, String.raw`^\.husky/`,
].join('|'))
const SWITCHES_OFF = new RegExp([
  String.raw`\b(?:it|test|describe|context|suite|bench)(?:\.\w+)?\.(?:skip|skipIf|todo|fixme|only)\b`, String.raw`\b[xf](?:it|describe|test|context)\s*\(`, String.raw`\bskip:\s*(?:true|['"\x60])`, String.raw`\btodo:\s*true`,
  String.raw`@(?:pytest\.mark|unittest)\.(?:skip\w*|xfail)`, String.raw`\bpytest\.(?:skip|xfail)\s*\(`, String.raw`\bself\.skipTest\s*\(`, String.raw`\b[tb]\.Skip(?:f|Now)?\s*\(`, String.raw`#\[ignore\b`,
  String.raw`@(?:Disabled|Ignore|Ignored)\b`, String.raw`\[(?:Ignore|Skip)\b`, String.raw`\bSkip\s*=\s*"`, String.raw`\bXCTSkip`, String.raw`\bmarkTest(?:Skipped|Incomplete)\s*\(`, String.raw`^[^\S\n\r\u2028\u2029]*(?:pending|skip)\b(?:\s*$|\s*[('"])`,
].join('|'), 'gm')
const WEIGHT = ['decides', 'switched_off', 'deleted', 'changed', 'added']
const MAX_BYTES = 40 * 1024

const words = command => command.split(/[\s;&|()<>"'`=]+/).map(word => word.replace(/^\.\//, '')).filter(Boolean)

export function rulesOf(commands, patterns = []) {
  const named = new Set(commands.flatMap(words))
  return {
    isTest: path => TEST_FOLDER.test(path) || TEST_FILE.test(path) || patterns.some(pattern => matchesGlob(path, pattern)),
    decides: path => named.has(path) || DECIDES.test(path),
  }
}

const scriptsOf = text => {
  try {
    return JSON.stringify(JSON.parse(text)?.scripts ?? {})
  } catch {
    return text
  }
}
const switchedOff = text => text.match(SWITCHES_OFF)?.length ?? 0

const removedTest = ({ path, from, change }, isTest) => (change === 'deleted' || (from && !isTest(path))) && isTest(from ?? path)

async function testBlobs(names, options) {
  const texts = new Map()
  const batch = names.filter(name => !/[\r\n]/.test(name))
  if (batch.length < 2) return texts
  const input = batch.map(name => `${name}\n`).join('')
  const { ok, stdout } = await git(['cat-file', '--batch'], { ...options, input, encoding: 'buffer', maxBuffer: 8 * 1024 * 1024 })
  options.signal?.throwIfAborted()
  if (!ok) return texts
  let at = 0
  for (const name of batch) {
    const start = stdout.indexOf(10, at) + 1
    if (!start) break
    const header = /^[0-9a-f]+ blob (\d+)$/.exec(stdout.toString('latin1', at, start - 1))
    if (!header) break
    const end = start + Number(header[1])
    if (stdout[end] !== 10) break
    texts.set(name, stdout.toString('utf8', start, end).trim())
    at = end + 1
  }
  return texts
}

export async function touchedIn(files, rules, { base, head }, { mine, own, env }, options) {
  const names = []
  for (const file of files) {
    if (removedTest(file, rules.isTest)) continue
    const { path, from, change } = file
    if (!rules.isTest(path) && basename(path) !== 'package.json') continue
    if (change !== 'added') names.push(`${base}:${from ?? path}`)
    if (change !== 'deleted') names.push(`${head}:${path}`)
  }
  const texts = await testBlobs(names, { cwd: own, env, ...options })
  const textAt = commit => path => texts.get(`${commit}:${path}`) ?? mine(['cat-file', 'blob', `${commit}:${path}`]).catch(() => {
    options.signal?.throwIfAborted()
    return ''
  })
  return touchedBy(files, rules, { before: textAt(base), after: textAt(head) })
}

export async function touchedBy(files, { isTest, decides }, { before, after }) {
  const touched = []
  for (const file of files) {
    const { path, from, change } = file
    const old = from ?? path
    if (removedTest(file, isTest)) touched.push({ path: old, how: 'deleted' })
    else if (isTest(path)) {
      const off = switchedOff(await after(path)) > (change === 'added' ? 0 : switchedOff(await before(old)))
      touched.push({ path, how: off ? 'switched_off' : change === 'added' ? 'added' : 'changed' })
    } else if (basename(path) === 'package.json' ? scriptsOf(change === 'added' ? '{}' : await before(old)) !== scriptsOf(change === 'deleted' ? '{}' : await after(path)) : decides(path) || decides(old)) touched.push({ path, how: 'decides' })
  }
  let room = MAX_BYTES
  return touched.sort((a, b) => WEIGHT.indexOf(a.how) - WEIGHT.indexOf(b.how)).filter(item => (room -= Buffer.byteLength(JSON.stringify(item)) + 1) > 0)
}

export const newTests = (files, { isTest }) => files.filter(({ path, change }) => change !== 'deleted' && isTest(path)).map(({ path }) => path)
