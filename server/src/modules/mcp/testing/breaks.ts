import { execFile } from 'node:child_process'
import { appendFileSync, cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const server = join(import.meta.dirname, '../../../..')
const told = (line: string) => {
  process.stdout.write(`${line}\n`)
  if (process.env['REMOTE_OUT']) appendFileSync(`${process.env['REMOTE_OUT']}/breaks.txt`, `${line}\n`)
}
const SCOPE = 'modules/mcp/scope.ts', CALL = 'modules/mcp/call.ts', ANSWERS = 'modules/mcp/answers.ts', LINKS = 'modules/mcp/links.ts', RUNS = 'modules/runs/store.ts', WATCHED = 'modules/workspace/watched.ts', PEOPLE = 'modules/grants/people.ts'
const mcp = ['leaks', 'scope', 'call', 'answers', 'work', 'numbers', 'realFactory'].map(one => `modules/mcp/${one}.test.ts`)
const people = ['modules/grants/people.test.ts', 'modules/grants/tokens.test.ts']
const watched = ['modules/workspace/watched.test.ts']
const many = ['modules/runs/manyRuns.test.ts'], still = ['modules/runs/still.test.ts'], counted = ['modules/workspace/issueNumbers.test.ts', 'modules/channels/numbers.test.ts', 'modules/mcp/numbers.test.ts'], NUMBERS = 'modules/workspace/issueNumbers.ts', DB = 'platform/db.ts', WORK = 'modules/runs/index.ts'
type Break = [name: string, file: string, from: string, to: string, tests?: string[]]
export const breaks: Break[] = [
  ['an id must be free', SCOPE, "if (!(await records.isFree(tx, workspace, collection, id))) throw new ToolRefused(MADE_BEFORE)", ''],
  ['a deleted id is not free', WATCHED, 'and id = $3', 'and id = $3 and not deleted'],
  ['ids belong to the connection', SCOPE, "1, grant.id, requestId, collection, n]", "1, requestId, collection, n]"],
  ['ids belong to the request', SCOPE, "1, grant.id, requestId, collection, n]", "1, grant.id, collection, n]"],
  ['a work record written must be named', SCOPE, 'if (isWork && !isNamed && (byPerson || !isNew)) throw', 'if (false) throw'],
  ['other new records take their id from the path', SCOPE, 'if (isNew && byPerson && !isNamed) throw new ToolRefused(MISSING)', ''],
  ['what was written is judged', SCOPE, 'await judge(named)\n', ''],
  ['places of other records are judged', SCOPE, "names.push(placeOf(collection, state))", 'placeOf(collection, state)'],
  ['places before the write are judged', SCOPE, 'for (const state of [data, before]) if', 'for (const state of [data]) if'],
  ['new links are judged', SCOPE, 'if (links.length && !links.every(await linksOpen(links))) throw new ToolRefused(MISSING)', ''],
  ['new links are named', SCOPE, 'if (unnamed) throw', 'if (false) throw'],
  ['links that were there can stay', SCOPE, '.filter(link => !earlier.has(keyOf(...link)))', ''],
  ['a change that does nothing is a fault', SCOPE, 'if (!named.size && judged.size === earlier) throw', 'if (false) throw'],
  ['named before is asked first', SCOPE, 'if (named.size) await require([before])', ''],
  ['workspace lock before the look', SCOPE, "await records.mutate(workspace, 'server:mcp', [], { tx })", ''],
  ['Factory lock first', CALL, "if (tool.app === 'factory') await factory.lock(tx, now.workspace)", ''],
  ['listed records lose links', SCOPE, 'rows.map(row => shown(row, isOpen))', 'rows.map(row => shown(row, () => true))'],
  ['withheld fields', LINKS, 'without: () => undefined, isWithheld', 'without: value => value, isWithheld'],
  ['turns held to the scope', SCOPE, 'isChosen ? sourcesInside : undefined', 'undefined'],
  ['every turn', RUNS, 'turns.length > 0 && turns.every(sourcesOpen)', 'turns.length > 0 && sourcesOpen(turns.at(-1)!)'],
  ['a turn needs a place', RUNS, '(hasPlace(row) && (!row.saw_chats', '((!row.saw_chats'],
  ['the project of a turn', RUNS, "(row.project_id === null || open(row.project_id, 'projects')) &&", ''],
  ['read only', CALL, 'repeatable read, read only', 'repeatable read'],
  ['one moment', CALL, 'isolation level repeatable read, read only', 'read only'],
  ['an answer reads the connection again', CALL, "await stillOffered(tx, tool, await grants.look(tx, grant.id), 'This connection has ended.')", "(tool.writes ? grant : await stillOffered(tx, tool, await grants.look(tx, grant.id), 'This connection has ended.'))"],
  ['inner ZodError', CALL, 'if (error instanceof z.ZodError) return null', ''],
  ['cursor by key', ANSWERS, 'compare(place, last) > 0', 'compare(place, last) >= 0'],
  ['rows in the order of their key', ANSWERS, '.toSorted((one, other) => compare(one.place, other.place))', ''],
  ['equal keys', ANSWERS, 'if (ordered.some(({ place }, at) => at && !compare(place, ordered[at - 1]!.place))) throw', 'if (false) throw'],
  ['room for the cursor', ANSWERS, 'size + seal(place, about).length > MOST', 'size > MOST'],
  ['refusal length', ANSWERS, "refused(fitted(text, MOST - lengthOf(refused(''))))", 'refused(text)'],
  ['own Factory asked in the transaction', CALL, "(tool.app === 'factory' && !(await identity.opensOwn(tx, now)))", 'false'],
  ['a team that is archived', SCOPE, "!place.data['archived'] && ", ''],
  ['numbers of one call', SCOPE, 'nextIssueId(tx, workspace, team, numbered)', 'nextIssueId(tx, workspace, team)'],
  ['web tells no records', LINKS, 'return value && { by, at }', 'return value'],
  ['reading of other chats', RUNS, 'for (const read of turn.read_runs) behind.add(read)', '', many],
  ['chats nobody noted', RUNS, ' && (!row.saw_chats || row.read_runs.length > 0)', '', many],
  ['one narrower rule', RUNS, '(within ? behindOf(rows, row.id) : [row.id])', '[row.id]', many],
  ['a run is told: new', RUNS, 'return doneWith(tx, inserted, input.done, null)', 'return view(inserted)', [...still, 'modules/mcp/work.test.ts']],
  ['a run is told: build', RUNS, 'return doneWith(tx, inserted, done, null)', 'return view(inserted)', still],
  ['a run is told: build again', RUNS, 'if (repeat) return doneWith(tx, repeat, done)', 'if (repeat) return view(repeat)', still],
  ['a run is told: again', RUNS, "if (repeat) return doneWith(tx, repeat, input.done)", 'if (repeat) return view(repeat)', still],
  ['a run is told: stop', RUNS, 'return doneWith(tx, row, done, rev)', 'return view(row)', still],
  ['a run is told: answer of a build', RUNS, '{ answers: asked.id, done }', '{ answers: asked.id }', still],
  ['a run is told: answer', WORK, '...(done && { done }),', '', still],
  ['a run is told: start', WORK, '...(options.done && { done: options.done }),', '', still],
  ['lock of the numbers', NUMBERS, 'await lockAccount(tx, accountId)', '', counted],
  ['numbers besides', NUMBERS, ', ...besides]', ']', counted],
  ['large numbers', NUMBERS, ' && Number.isSafeInteger(Number(number) + 1)', '', counted],
  ['no number left', NUMBERS, 'if (used.has(next)) throw', 'if (false) throw', counted],
  ['erase tokens', PEOPLE, '_tokens: ofGrant,', "_asks: { person: 'person_id' },", people],
  ['erase codes', PEOPLE, '_codes: ofGrant,', "_asks: { person: 'person_id' },", people],
  ['looked at before the commit', DB, 'await beforeCommit?.(tx)\n', '', ['platform/db.test.ts', 'modules/mcp/leaks.test.ts']],
  ['work after the commit is its own', DB, 'around.run(undefined, hook)', 'hook()', ['platform/db.test.ts']],
  ['savepoints are own', WATCHED, "pg_xact_status(greatest(own.id + (xmin::text::bigint - (own.id & 4294967295) + 6442450944) % 4294967296 - 2147483648, 3)::text::xid8) = 'in progress'", 'xmin::text::bigint = (own.id & 4294967295)', [...watched, 'modules/mcp/leaks.test.ts']],
  ['rows of others are not own', WATCHED, 'and seq > $2 and ${IS_OWN}', 'and seq > $2', watched],
  ['no write before the scope', SCOPE, 'if (await records.hasWritten(tx, workspace)) throw', 'if (false) throw'],
  ['a transaction without a scope is judged', CALL, ': await parts.records.hasWritten(tx, grant.workspace)', ': false'],
  ['a missing word is a fault', CALL, 'if (hasWritten && !word) throw', 'if (false) throw'],
  ['a word needs a scope', CALL, 'if (!opened.has(tx)) throw', 'if (false) throw'],
  ['one word per transaction', CALL, 'if (told.has(tx)) throw', 'if (false) throw'],
  ['the rest is judged', CALL, "writing ? await writing.judgeRest(word?.records.flatMap(({ kind, id }) => (kind === 'run' ? [id] : [])))", 'writing ? !void writing.judgeRest'],
  ['told runs are judged', CALL, "(kind === 'run' ? [id] : [])", '(kind === id ? [id] : [])'],
  ['a run is asked about first', CALL, '[...before.runs ?? [], ...about]', '[...before.runs ?? []]'],
  ['named before the action', CALL, '.require({ ...before, runs: [...before.runs ?? [], ...about] })', '.require({ runs: about })'],
  ['a Factory action names its records', CALL, "if (tool.app === 'factory' && namesNothing(before)) throw", 'if (false) throw'],
  ['a Factory record is placed by its project', SCOPE, 'open.projects.has(String(behind.get(keyOf(kind, id))))', 'behind.has(keyOf(kind, id))'],
  ['refused in a change', SCOPE, '      refuse(tried())\n', ''],
  ['refused beside a change', SCOPE, '      refuse(tried().filter(({ byPerson }) => byPerson))\n', ''],
  ['a refused comment outside looks missing', SCOPE, "isNamed || !one.byPerson || refusal === TOO_LARGE ? refusal : MISSING", 'refusal'],
  ['a refused unnamed record is a fault', SCOPE, "if (!isNamed && (isCollection(one.collection) || (one.byPerson && one.collection !== 'activity'))) throw unnamedWrite(one.collection)", ''],
  ['a refused link or file is named', SCOPE, 'if (one.byPerson) requireNamed(one.collection, one.data, place, true)', ''],
  ['unknown fields', SCOPE, 'if (strange) throw', 'if (false) throw'],
  ['unknown fields of a reply', LINKS, 'find(name => !REPLY.includes(name))', 'find(() => false)'],
  ['unknown fields that were there', LINKS, ' && JSON.stringify(data[name]) !== JSON.stringify(before?.[name])', ''],
  ['replies that were there', LINKS, '.filter(reply => !earlier.has(JSON.stringify(reply)))', ''],
  ['files are named', SCOPE, '!held.has(file) && !allNamed', 'false && !allNamed'],
  ['files hang on an open record', SCOPE, '(known[kind].has(id) ? [file] : [])', '[file]'],
  ['pictures of a project', SCOPE, "(collection === 'projects' ? ", "(collection === '' ? "],
  ['milestones without numbers', LINKS, '    milestones, activity', '    milestones: own, activity'],
  ['a new run is judged', SCOPE, "if (collection === 'agentRuns' && isNew) names.push({ runs: [id] })", ''],
  ['beside a build', RUNS, '    await also?.(tx, view(inserted))\n', '', still],
  ['beside a build: passed on', WORK, 'done: options.done, also: options.also }', 'done: options.done }', still],
  ['a team that is closed', SCOPE, '(!!place?.data && !place.data[\'archived\'] && await records.canReadProposedIssue(tx, grant, { team, project: null }))', '!place?.data?.[\'archived\']'],
]

type Result = { code: unknown; pass: string | undefined; fail: string | undefined; red: string[] }
const run = (dir: string, files: readonly string[]) => new Promise<Result>(done => {
  const env = { ...process.env }
  delete env['NODE_TEST_CONTEXT']
  execFile(process.execPath, ['--test', '--test-reporter=tap', ...files.map(file => `${dir}/${file}`)], { cwd: server, env, maxBuffer: 1e9, timeout: 240_000 }, (error, stdout) => {
    const red = [...stdout.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map(found => found[1]!.slice(0, 110))
    done({ code: error ? error.code ?? 'killed' : 0, pass: /^# pass (\d+)/m.exec(stdout)?.[1], fail: /^# fail (\d+)/m.exec(stdout)?.[1], red: red.slice(0, 6) })
  })
})

export async function runLane(lane: number, lanes: number): Promise<string[]> {
  const dir = `src-lane-${lane}`
  const green: string[] = []
  cpSync(join(server, 'src'), join(server, dir), { recursive: true })
  try {
    const plain = await run(dir, [...mcp, ...people, ...many, ...still, ...counted, ...watched, 'platform/db.test.ts'])
    told(`@@ plain ${JSON.stringify(plain)}`)
    if (plain.code) return ['plain']
    for (const [name, file, from, to, tests = mcp] of breaks.filter(([name]) => ['what was written is judged', 'own Factory asked in the transaction', 'refused in a change', 'a word needs a scope', 'a team that is closed'].includes(name)).filter((_, at) => at % lanes === lane)) {
      const path = join(server, dir, file)
      const whole = readFileSync(path, 'utf8')
      if (whole.split(from).length !== 2) {
        told(`@@ NOT APPLIED ${name} ${whole.split(from).length - 1}`)
        green.push(name)
        continue
      }
      writeFileSync(path, whole.replace(from, () => to))
      const result = await run(dir, tests)
      if (!result.code) green.push(name)
      told(`@@ ${result.code ? 'red  ' : 'GREEN'} ${name} ${JSON.stringify(result)}`)
      writeFileSync(path, whole)
    }
  } finally {
    rmSync(join(server, dir), { recursive: true, force: true })
  }
  return green
}
