import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const TOOL = '/mcp/tools/issues.ts', RULES = '/workspace/agent/issues.ts', LISTED = '/mcp/kinds/listed.ts', HISTORY = '/workspace/agent/history.ts'
const M: [string, string, string, string][] = [
  ['control', RULES, 'const isPrivate =', 'const isPrivate ='],
  ['labels twice', RULES, '[...new Set(labels)]', '[...(labels ?? [])]'],
  ['private teams not checked', RULES, '&& (!isPrivate(data) || (data.members && data.joined))', ''],
  ['archived teams open', RULES, '!data.archived && ', ''],
  ['anyone can be given it', RULES, 'return person => readers.has(person)', 'return () => true'],
  ['storeOrder ignored', RULES, 'listed.indexOf(id)', '0'],
  ['joined not preferred', RULES, 'teams.find(({ data }) => data?.joined) ?? ', ''],
  ['always followed', RULES, '!(await people.isShared(tx, reader.workspace)) &&', 'true &&'],
  ['time zone ignored', RULES, "String(settings?.value?.workspace?.timeZone ?? '')", "''"],
  ['no first line', RULES, "entryPut(parts, reader, { key: `${key}:line`, id: line }, { issue: id, kind: 'event', text: 'created the issue' }),", ''],
  ['openRows shows all', RULES, 'await visibleIn(tx, reader, people.membershipIn, await readList<string>(tx, reader.workspace, collection, options))', 'await readList<string>(tx, reader.workspace, collection, options)'],
  ['suggest: status let through', TOOL, 'status: isSuggested ? FIRST : status', 'status: status ?? (isSuggested ? FIRST : undefined)'],
  ['suggest: no refusal', TOOL, 'if (isSuggested && status && status !== FIRST) throw new ToolRefused(ONLY_TRIAGE)', ''],
  ['limited: every team named', TOOL, "scope.grant.projects === 'all' ? teams : teams.filter(({ id }) => projects.some(project => teamOf.get(project.id) === id))", 'teams'],
  ['limited: no project needed', TOOL, "if (grant.projects !== 'all' && !issue.project)", 'if (false)'],
  ['project of another team', TOOL, 'inTeam ? places.projects.filter(({ id }) => places.teamOf.get(id) === inTeam) : places.projects', 'places.projects'],
  ['people who can not read it listed', TOOL, '.filter(({ id }) => mayRead(id))', ''],
  ['parent not asked first', TOOL, "if (parent !== undefined && !(await scope.keep([parent], id => ({ issues: [id] }))).length) throw new ToolRefused(noSuch('parent', parent))", ''],
  ['title of two lines', TOOL, ".regex(/^[^\\r\\n]*$/, 'Give the title on one line.')", ''],
  ['eleven named', TOOL, 'const LISTED = 10', 'const LISTED = 11'],
  ['comment answered although closed', TOOL, "await keep(await records.list(grant.workspace, 'activity', { ids: [id], tx }), () => ({ issues: [issue] }))", "await records.list(grant.workspace, 'activity', { ids: [id], tx })"],
  ['names of outside not marked', LISTED, "name: String(data?.['name'] ?? id), outside: isOutside(data ?? {})", "name: String(data?.['name'] ?? id), outside: false"],
  ['issue of a parent that is not linked', TOOL, 'issues: parent ? [parent] : []', 'issues: []'],
  ['parent team ignored', RULES, 'above?.team, ', ''],
  ['no within', RULES, '!within || within.has(id)', 'true'],
  ['within falls back', RULES, 'const [place] = within', 'const [place] = false'],
  ['no longest name', TOOL, '.min(1).max(LONGEST_NAME)', '.min(1)'],
  ['empty name', TOOL, '.min(1).max(LONGEST_NAME)', '.max(LONGEST_NAME)'],
  ['title unseen', TOOL, ".refine(canBeSeen, 'Give the issue a title.')", ''],
  ['text unseen', TOOL, ".refine(canBeSeen, 'Write something in the comment.')", ''],
  ['no mark by a comment', HISTORY, 'isMarked ? null', 'true ? null'],
  ['web not looked at', HISTORY, ' && !about.web', ''],
  ['always marked anew', HISTORY, 'const isMarked = !about ||', 'const isMarked = !about || false &&'],
  ['mark not logged', TOOL, "marked?.status === 'applied'", 'false'],
  ['no list of teams', TOOL, "if (!issue && (parent || !places.teams.length))", 'if (false)'],
  ['51 labels', TOOL, 'z.array(named).max(50)', 'z.array(named)'],
  ['comment not trimmed', HISTORY, 'text: text.trim()', 'text'],
]

test('mutants', { timeout: 3_000_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'mut-'))
  const hook = join(dir, 'hook.mjs')
  writeFileSync(hook, `import { registerHooks } from 'node:module'
const [end, from, to] = JSON.parse(process.env.MUT)
registerHooks({ load(url, context, next) { const got = next(url, context); if (!url.endsWith(end)) return got; const s = String(typeof got.source === 'string' ? got.source : Buffer.from(got.source)); if (!s.includes(from)) { console.log('NOT FOUND ' + from); return got } return { ...got, source: s.replace(from, () => to) } } })
`)
  const lines = M.map(([name, end, from, to]) => {
    const env: NodeJS.ProcessEnv = { ...process.env, MUT: JSON.stringify([end, from, to]), NODE_OPTIONS: `--import ${hook}` }
    delete env['NODE_TEST_CONTEXT']
    const { stdout, status } = spawnSync(process.execPath, ['--test', '--test-reporter=spec', 'src/modules/mcp/tools/issues.test.ts', 'src/modules/workspace/issueRules.test.ts'], { env, encoding: 'utf8', timeout: 170_000 })
    const summary = stdout.slice(stdout.indexOf('failing tests:') < 0 ? stdout.length : stdout.indexOf('failing tests:'))
    const red = [...summary.matchAll(/^✖ (.*) \(/gm)].map(m => m[1]!.slice(0, 90))
    return `${status === 0 ? 'GREEN' : 'red'} | ${name} | ${red.length} | ${red.slice(0, 3).join(' ; ')} ${stdout.includes('NOT FOUND') ? 'NOT FOUND' : ''} ${/ℹ pass (\d+)/.exec(stdout)?.[0] ?? stdout.slice(-300)}`
  })
  assert.fail(`REPORT\n${lines.map(line => line.slice(0, 230)).join('\n')}\nEND`)
})
