import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseSync } from 'oxc-parser'
import type { WorkSpec } from '../../shared/index.ts'
import { calledIn, nameOf, nodesOf, visit, type Node } from './testing/moduleKeys.ts'

const ROOT = join(import.meta.dirname, '../..')
const RUNNER = join(ROOT, 'runner')
const FACTORY = join(import.meta.dirname, 'modules/factory')
const DELIVER = 'deliver.mjs'
const REACHES_OUT: ReadonlySet<string> = new Set(['push', 'fetch', 'pull', 'ls-remote', 'clone', 'send-pack', 'request-pull', 'remote', 'submodule', 'credential'])

function nodesIn(file: string, text: string): { node: Node; above: readonly Node[] }[] {
  const { program, errors } = parseSync(file, text)
  assert.deepEqual(errors, [], file)
  const nodes: { node: Node; above: readonly Node[] }[] = []
  visit(program as unknown as Node, [], (node, above) => nodes.push({ node, above }))
  return nodes
}

const isText = (node: Node | undefined): boolean => node?.type === 'Literal' && typeof node['value'] === 'string'
const wordOf = (node: Node): string => {
  if (isText(node)) return String(node['value'])
  if (node.type !== 'TemplateLiteral') return '…'
  return nodesOf(node['quasis']).map(part => (part['value'] as { raw: string }).raw).join('…')
}
const wordsOf = (list: Node): string => nodesOf(list['elements']).map(wordOf).join(' ')

const GH_WAYS: Readonly<Record<string, number>> = { askingGh: 1, runGh: 0, askGh: 0 }

function commandsOf(file: string, text: string): { gh: string[]; git: string[]; passes: string[]; starts: string[] } {
  const all = nodesIn(file, text)
  const said = (node: Node) => text.slice(node.start, node.end)
  const listed = { gh: [] as string[], git: [] as string[], passes: [] as string[], starts: [] as string[] }
  for (const { node } of all) {
    if (node.type === 'ArrayExpression') {
      const [verb] = nodesOf(node['elements'])
      if (verb && isText(verb) && REACHES_OUT.has(String(verb['value']))) listed.git.push(wordsOf(node))
    }
    if (node.type !== 'CallExpression') continue
    const called = nodesOf(node['callee']).map(nameOf)[0] ?? ''
    const given = nodesOf(node['arguments'])
    if (called === 'exec' || called === 'spawn') listed.starts.push(given.slice(0, 2).map(said).join(', '))
    const at = GH_WAYS[called]
    const list = at === undefined ? undefined : given[at]
    if (at === undefined) continue
    if (list?.type === 'ArrayExpression') listed.gh.push(wordsOf(list))
    else listed.passes.push(said(node).split(' {')[0]!)
  }
  return listed
}

const files = globSync('**/*.mjs', { cwd: RUNNER }).filter(file => !/(?:^|\/)(?:test|bench|fixtures|node_modules)\//.test(file)).toSorted()
const read = (file: string) => readFileSync(join(RUNNER, file), 'utf8')

const GH = [
  'auth token --hostname github.com',
  'pr create -R github.com/… --head … --base … --title=… --body-file -',
  'pr list -R github.com/… --head … --state all --json …',
  'pr view … -R github.com/… --json …',
  'repo view github.com/… --json nameWithOwner,defaultBranchRef',
]

const GIT: Record<string, string[]> = {
  'code.mjs': ['fetch -q --no-tags --no-recurse-submodules --no-write-fetch-head --depth=1 … …'],
  'copy.mjs': ['fetch -q --no-tags --no-recurse-submodules --no-write-fetch-head … +refs/heads/…:…'],
  [DELIVER]: [
    'fetch --quiet --no-tags --no-write-fetch-head --no-auto-maintenance --no-recurse-submodules … refs/pull/…/head',
    'ls-remote --heads … refs/heads/…',
    'push --porcelain --no-verify --no-follow-tags --recurse-submodules=no … …:refs/heads/…',
  ],
  'newest.mjs': ['fetch -q --refmap= --no-tags --no-recurse-submodules --no-write-fetch-head … …', 'ls-remote --exit-code … …'],
  'repos.mjs': ['ls-remote --symref … HEAD', 'remote', 'remote get-url …'],
  'work.mjs': ['fetch -q --no-tags --no-recurse-submodules --no-write-fetch-head … +refs/heads/…:…', 'fetch -q --no-tags --no-recurse-submodules --no-write-fetch-head … refs/heads/out'],
}

test('these are all the commands a computer sends to GitHub, and none of them merges', () => {
  assert.ok(files.length > 50)
  const { gh, passes, starts } = commandsOf(DELIVER, read(DELIVER))
  assert.deepEqual(gh.toSorted(), GH)
  assert.deepEqual(passes.toSorted(), ['askingGh(commands, args,', 'runGh(args)'])
  assert.deepEqual(starts.toSorted(), ["commands.gh ?? 'gh', args", "git, ['-c', 'core.hooksPath=/dev/null', '-c', helper, ...args]", 'resolved.file, [...resolved.prefix, ...args]'])
  const git = files.map(file => [file, commandsOf(file, read(file)).git.toSorted()] as const).filter(([, list]) => list.length)
  assert.deepEqual(Object.fromEntries(git), GIT)
})

test('only the part that delivers starts gh, and nothing talks to the address of GitHub past it', () => {
  const naming = files.filter(file => nodesIn(file, read(file)).some(({ node }) => (isText(node) && node['value'] === 'gh') || (node.type === 'MemberExpression' && nameOf(node['property']) === 'gh')))
  assert.deepEqual(naming, ['cli.mjs', DELIVER, 'reach.mjs'])
  for (const file of files) assert.doesNotMatch(read(file), /api\.github\.com|enablePullRequestAutoMerge|mergePullRequest/, file)
})

const JOBS: Record<WorkSpec['action'], string[]> = {
  build: ['attempts.ts'],
  checks: ['press.ts', 'tries.ts'],
  compare: ['compares.ts'],
  deliver: ['deliveries.ts'],
  test: ['agentTests.ts'],
}

const STEPS_OF_A_TEST = {
  longText: ['results.ts', 'tests.ts'],
  "filled.describe('Exactly what to do.')": ['agentTools.ts'],
}

test('the Factory sends a computer these jobs only, asks for one delivery in one place, and reaches GitHub in no other way', () => {
  const sent: Record<string, string[]> = {}
  for (const file of globSync('**/*.ts', { cwd: FACTORY }).filter(one => !/\.test\.ts$|(?:^|\/)testing\//.test(one)).toSorted()) {
    const text = readFileSync(join(FACTORY, file), 'utf8')
    for (const { node, above } of nodesIn(file, text)) {
      if (node.type === 'CallExpression') assert.notEqual(calledIn(node), 'fetch', file)
      if (node.type === 'ImportDeclaration') assert.doesNotMatch(String((node['source'] as Node)['value']), /^node:(?:child_process|https?|net|tls)$|^undici/, file)
      const [key] = nodesOf(node['key'])
      const [value] = nodesOf(node['value'])
      if (node.type !== 'Property' || above.at(-1)?.type !== 'ObjectExpression' || !key || !value || (nameOf(key) || wordOf(key)) !== 'action') continue
      ;(sent[isText(value) ? wordOf(value) : text.slice(value.start, value.end)] ??= []).push(file)
    }
  }
  assert.deepEqual(sent, { ...JOBS, ...STEPS_OF_A_TEST })
})

const found = (text: string) => commandsOf('a.mjs', text)

test('a new command is found in whatever way it is written', () => {
  assert.deepEqual(found("runGh(['pr', 'merge', String(n), '--auto'])").gh, ['pr merge … --auto'])
  assert.deepEqual(found("askGh(['api', `repos/${name}/pulls/${n}/merge`, '-X', 'PUT'])").gh, ['api repos/…/pulls/…/merge -X PUT'])
  assert.deepEqual(found("runGh(MERGE, { input })").passes, ['runGh(MERGE,'])
  assert.deepEqual(found("exec(gh, ['pr', 'merge'])").starts, ["gh, ['pr', 'merge']"])
  assert.deepEqual(found("run(['push', remote, `${head}:refs/heads/main`])").git, ['push … …:refs/heads/main'])
})
