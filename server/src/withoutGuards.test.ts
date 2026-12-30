import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'

const at = (path: string) => new URL(`./${path}`, import.meta.url).pathname
const [scope, call, answers, check] = ['modules/mcp/scope.ts', 'modules/mcp/call.ts', 'modules/mcp/answers.ts', 'modules/grants/check.ts'].map(at) as [string, string, string, string]
const [scopeTest, callTest, answersTest] = ['scope', 'call', 'answers'].map(name => at(`modules/mcp/${name}.test.ts`)) as [string, string, string]

const cases: [name: string, file: string, tests: string, ...swaps: [string, string][]][] = [
  ['no look at the person', scope, scopeTest, ["isReadable(id, 'issues') && ", ''], ["isReadable(id, 'documents') && ", ''], ["listed.filter(id => isReadable(id, 'projects'))", 'listed']],
  ['no look at Legan for issues', scope, scopeTest, ['!privateIssues.has(id) && ', '']],
  ['no look at Legan for documents', scope, scopeTest, ['!privateDocuments.has(id) && ', '']],
  ['no look at Legan for runs', scope, scopeTest, [' && !closed.has(id)', '']],
  ['no look at the person for runs', scope, scopeTest, ['readable.has(id) && ', '']],
  ['no chosen projects for issues and documents', scope, scopeTest, ['if (!isChosen || !ids.length) return new Set(ids)', 'if (ids) return new Set(ids)']],
  ['no chosen projects for runs', scope, scopeTest, ['if (!isChosen) return open', 'if (open) return open']],
  ['the project of a run not asked', scope, scopeTest, ['...(project ? [records.projectSource(project)] : [])', '']],
  ['a record without a project stays', scope, scopeTest, ['const isPlaced = !isChosen ||', 'const isPlaced = isChosen || !isChosen ||']],
  ['lists not filtered', scope, scopeTest, ['keep(await sources.records.list(grant, collection, { ...options, tx }), ({ id }) => ({ [collection]: [id] }))', 'sources.records.list(grant, collection, { ...options, tx })']],
  ['no look at the stored record', scope, scopeTest, ['      await require(before)\n', '']],
  ['no look at the new record', scope, scopeTest, ['      await require(after(written))\n', '      after(written)\n']],
  ['no lock before the look', scope, scopeTest, ["      await sources.records.mutate(grant.workspace, 'server:mcp', [], { tx })\n", '']],
  ['no single moment for a read', call, scopeTest, ["        await tx.query('set transaction isolation level repeatable read, read only')\n", '']],
  ['a read takes the lock of a write', call, scopeTest, ["repeatable read, read only'", "repeatable read'"], ['grants.look(tx', 'grants.hold(tx']],
  ['Factory for everybody', scope, scopeTest, ["(tool.app === 'office' || workspace === person)", 'workspace !== null && person !== null']],
  ['no levels', scope, callTest, ['LEVELS[level] >= LEVELS[tool.level] && ', '']],
  ['the level is not in the call, only in the list', call, callTest, ['const tool = list(grant).find(', 'const tool = tools.find(']],
  ['the level is not read again', call, callTest, ['  if (!isOffered(tool, now)) throw new ToolRefused(NO_TOOL)\n', '']],
  ['a missing thing keeps the sentence of its module', call, callTest, ['  if (error instanceof HttpError && error.status === 404) return MISSING\n', '']],
  ['an unknown fault keeps its words', call, callTest, ['known(error) ??', 'known(error) ?? (error as Error).message ??']],
  ['served also after a cut', call, callTest, ['if (isWhole) await served', 'await served']],
  ['the length without what sending adds', answers, answersTest, ['const lengthOf = (value: unknown): number => JSON.stringify(value).length', "const lengthOf = (value: unknown): number => (typeof value === 'string' ? value.length + 2 : JSON.stringify(value).replaceAll('\\\\\\\\', '').length)"]],
  ['a plain cut', answers, answersTest, ['return cut(text, fits)', 'return text.slice(0, fits)']],
  ['a cursor for every question', answers, answersTest, ['.setAAD(about)\n    return', '.setAAD(Buffer.from([]))\n    return'], ['.setAAD(about)\n      cipher', '.setAAD(Buffer.from([]))\n      cipher']],
  ['a cursor by place alone', answers, answersTest, ['found < 0 ? at : found + 1', 'found < -1 ? found : at']],
  ['ended connections still read', check, at('modules/grants/check.test.ts'), ['row && !row.ended_at ?', 'row ?']],
]

const { NODE_TEST_CONTEXT: _nested, ...env } = process.env

test('each guard is missed by a test when it is taken away', () => {
  const lines: string[] = []
  for (const [name, file, tests, ...swaps] of cases.filter(([one]) => ['no look at Legan for runs', 'ended connections still read'].includes(one))) {
    const kept = readFileSync(file, 'utf8')
    let changed = kept
    for (const [from, to] of swaps) {
      assert.ok(changed.includes(from), `${name}: ${from}`)
      changed = changed.replace(from, to)
    }
    writeFileSync(file, changed)
    const { stdout } = spawnSync(process.execPath, ['--test', '--test-reporter=tap', tests], { encoding: 'utf8', env })
    writeFileSync(file, kept)
    const red = [...new Set([...stdout.matchAll(/^\s*not ok \d+ - (.+)$/gm)].map(([, title]) => String(title)))].filter(title => !title.endsWith('.ts'))
    lines.push(`${red.length ? 'RED ' : 'GREEN'} ${name}: ${red.length ? red.join(' | ') : stdout.slice(-200)}`)
  }
  assert.fail(`\n${lines.join('\n')}\n`)
})
