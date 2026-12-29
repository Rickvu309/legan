import { basename, matchesGlob } from 'node:path'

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
const AT_ONCE = 200

const EDGE = String.raw`[\s;&|()<>"'\x60=]`
const HERE = String.raw`(?:\.|\$PWD|\$\{PWD\}|\$\(pwd\))/`

export function holds(command, path) {
  const name = path.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
  return [command, command.replace(/\\(.)/g, '$1')].some(text => text.includes(path) && new RegExp(`(?<=(?:^|${EDGE})(?:${HERE})?)${name}(?=$|${EDGE}|::)`).test(text))
}

export function rulesOf(commands, patterns = []) {
  return {
    isTest: path => TEST_FOLDER.test(path) || TEST_FILE.test(path) || patterns.some(pattern => matchesGlob(path, pattern)),
    decides: path => DECIDES.test(path) || commands.some(command => holds(command, path)),
  }
}

export const namesOf = ({ path, from }) => from ? [from, path] : [path]

const scriptsOf = text => {
  try {
    return JSON.stringify(JSON.parse(text)?.scripts ?? {})
  } catch {
    return text
  }
}
const offIn = text => text === null ? null : text.match(SWITCHES_OFF)?.length ?? 0

const sizeOf = item => Buffer.byteLength(JSON.stringify(item)) + 1
const startWithin = (items, room) => items.filter(item => sizeOf(item) < room && (room -= sizeOf(item)))

export const sharesOf = (touched, room) => new Set(WEIGHT.flatMap(kind => startWithin(touched.filter(({ how }) => how === kind), room / WEIGHT.length)))

export function withinRoom(touched, room) {
  const kept = sharesOf(touched, room)
  const left = room - [...kept].reduce((sum, item) => sum + sizeOf(item), 0)
  for (const item of startWithin(touched.filter(item => !kept.has(item)), left)) kept.add(item)
  return touched.filter(item => kept.has(item))
}

export async function touchedBy(files, { isTest, decides }, { before, after }) {
  async function scriptsChanged(file) {
    const { path, change } = file
    const [old, now] = await Promise.all([change === 'added' ? '{}' : before(path, file), change === 'deleted' ? '{}' : after(path, file)])
    return old === null || now === null || scriptsOf(old) !== scriptsOf(now)
  }

  function decidesHere(file) {
    if (file.from) return namesOf(file).some(name => decides(name) || basename(name) === 'package.json')
    return basename(file.path) === 'package.json' ? scriptsChanged(file) : decides(file.path)
  }

  async function testHere(file) {
    const { path, from, change } = file
    const [then, now] = (await Promise.all([change === 'added' ? '' : before(from ?? path, file), after(path, file)])).map(offIn)
    if (now === null || then === null) return { path, how: 'decides', unread: true }
    return { path, how: now > then ? 'switched_off' : change === 'added' ? 'added' : 'changed' }
  }

  async function howOf(file) {
    const { path, from, change } = file
    const old = from ?? path
    if (isTest(old) && change === 'deleted') return [{ path: old, how: 'deleted' }]
    if (isTest(path)) {
      const test = await testHere(file)
      const decidesToo = from && !isTest(from) && !test.unread && await decidesHere(file)
      return [...(decidesToo ? [{ path, how: 'decides' }] : []), ...(decidesToo && test.how !== 'switched_off' ? [] : [test])]
    }
    return [...(isTest(old) ? [{ path: old, how: 'deleted' }] : []), ...(await decidesHere(file) ? [{ path, how: 'decides' }] : [])]
  }

  const touched = []
  for (let at = 0; at < files.length; at += AT_ONCE) touched.push(...(await Promise.all(files.slice(at, at + AT_ONCE).map(howOf))).flat())
  return touched.sort((a, b) => WEIGHT.indexOf(a.how) - WEIGHT.indexOf(b.how))
}

export const newTests = (files, { isTest }) => files.filter(({ path, change }) => change !== 'deleted' && isTest(path)).map(({ path }) => path)
