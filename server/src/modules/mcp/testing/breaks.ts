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
  ['judged at the end', CALL, 'await writing.judgeRest(written', 'void (written'],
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
  ['judged before the commit', CALL, 'if (await writing.judgeRest() && !marked.has(tx)) throw', 'if (false) throw'],
  ['a write is told to the log', CALL, 'await writing.judgeRest() && !marked.has(tx)', 'await writing.judgeRest() && false'],
  ['the log hears only of asked transactions', CALL, 'if (!writing) throw', 'if (false) throw'],
  ['told runs are judged', CALL, "(kind === 'run' ? [id] : [])", '(kind === id ? [id] : [])'],
  ['a run is asked about first', CALL, 'if (about.length) await scope.require({ runs: about })', ''],
  ['own Factory asked in the transaction', CALL, "(tool.app === 'factory' && !(await identity.opensOwn(tx, now)))", 'false'],
  ['a team the person can’t see', SCOPE, '!!place?.data && ', ''],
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
  ['last thing before the commit', DB, 'for (const hook of last) await hook()', '', ['platform/db.test.ts', 'modules/mcp/leaks.test.ts']],
  ['erase tokens', PEOPLE, '_tokens: ofGrant,', "_asks: { person: 'person_id' },", people],
  ['erase codes', PEOPLE, '_codes: ofGrant,', "_asks: { person: 'person_id' },", people],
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
    if (!lane) told(`@@ plain ${JSON.stringify(await run(dir, [...mcp, ...people, ...many, ...still, ...counted]))}`)
    for (const [name, file, from, to, tests = mcp] of breaks.filter((_, at) => at % lanes === lane)) {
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
