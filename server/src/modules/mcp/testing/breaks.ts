import { execFile } from 'node:child_process'
import { appendFileSync, cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const server = join(import.meta.dirname, '../../../..')
const told = (line: string) => {
  process.stdout.write(`${line}\n`)
  if (process.env['REMOTE_OUT']) appendFileSync(`${process.env['REMOTE_OUT']}/breaks.txt`, `${line}\n`)
}
type Break = [name: string, file: string, from: string, to: string, tests: string[]]
export const breaks: Break[] = [
  ["start", "modules/factory/actions/builds.ts", "{ by }), { about: { workOrders: [id] } }", "{ by }), { about: {} }", ["modules/mcp/realActions.test.ts"]],
  ["start many", "modules/factory/actions/builds.ts", "{ projects: [asked.project], workOrders: asked.orders }", "{}", ["modules/mcp/realActions.test.ts"]],
  ["run checks", "modules/factory/actions/builds.ts", "{ about: { workAttempts: [id] } }", "{ about: {} }", ["modules/mcp/realActions.test.ts"]],
  ["try checks", "modules/factory/actions/builds.ts", "{ computers: [asked.machine] }", "{}", ["modules/mcp/realActions.test.ts"]],
  ["stop", "modules/factory/actions/builds.ts", "id => ({ workAttempts: [id] })", "() => ({})", ["modules/mcp/realActions.test.ts"]],
  ["stop all", "modules/factory/actions/builds.ts", "id => ({ projects: [id] })", "() => ({})", ["modules/mcp/realActions.test.ts"]],
  ["stop chat", "modules/factory/actions/builds.ts", "id => ({ chats: [id] })", "() => ({})", ["modules/mcp/realActions.test.ts"]],
  ["leave line", "modules/factory/actions/builds.ts", "id => ({ workOrders: [id] })", "() => ({})", ["modules/mcp/realActions.test.ts"]],
  ["go on", "modules/factory/actions/builds.ts", "id => ({ holds: [id] })", "() => ({})", ["modules/mcp/realActions.test.ts"]],
  ["archive", "modules/factory/actions/plan.ts", "{ [COLLECTION[kind]]: [id] }", "{}", ["modules/mcp/realActions.test.ts"]],
  ["requirement parent", "modules/factory/actions/plan.ts", "...(fields.parent && { requirements: [fields.parent] })", "", ["modules/mcp/realActions.test.ts"]],
  ["blueprint parent", "modules/factory/actions/plan.ts", "...(fields.parent && { blueprints: [fields.parent] })", "", ["modules/mcp/realActions.test.ts"]],
  ["order from", "modules/factory/actions/plan.ts", "...(fields.from && { workAttempts: [fields.from.attempt] }), ", "", ["modules/mcp/realActions.test.ts"]],
  ["order phase", "modules/factory/actions/plan.ts", ", ...(fields.phase && { factoryPhases: [fields.phase] })", "", ["modules/mcp/realActions.test.ts"]],
  ["edit phase", "modules/factory/actions/plan.ts", ", ...(edit.phase && { factoryPhases: [edit.phase] })", "", ["modules/mcp/realActions.test.ts"]],
  ["approve", "modules/factory/actions/plan.ts", "id, marks), { about: { blueprints: [id] } }", "id, marks), { about: {} }", ["modules/mcp/realActions.test.ts"]],
  ["links", "modules/factory/actions/plan.ts", "id, links), { about: { workOrders: [id] } }", "id, links), { about: {} }", ["modules/mcp/realActions.test.ts"]],
  ["pins", "modules/factory/actions/plan.ts", "id, pins), { about: { workOrders: [id] } }", "id, pins), { about: {} }", ["modules/mcp/realActions.test.ts"]],
  ["move", "modules/factory/actions/plan.ts", "id, move), { about: { workOrders: [id] } }", "id, move), { about: {} }", ["modules/mcp/realActions.test.ts"]],
  ["edit requirement", "modules/factory/actions/plan.ts", "id, edit), { about: { requirements: [id] } }", "id, edit), { about: {} }", ["modules/mcp/realActions.test.ts"]],
  ["edit blueprint", "modules/factory/actions/plan.ts", "id, edit), { about: { blueprints: [id] } }", "id, edit), { about: {} }", ["modules/mcp/realActions.test.ts"]],
  ["edit order", "modules/factory/actions/plan.ts", "{ about: { workOrders: [id], ...", "{ about: { ...", ["modules/mcp/realActions.test.ts"]],
  ["once passes it on", "modules/factory/store.ts", "still?.(tx, about)", "still?.(tx)", ["modules/mcp/realActions.test.ts"]],
  ["unknown kind", "modules/mcp/scope.ts", "if (unknown !== undefined)", "if (unknown === '')", ["modules/mcp/realActions.test.ts"]],
  ["named stay named", "modules/mcp/scope.ts", "[...before[kind] ?? [], ...about[kind] ?? []]", "[...about[kind] ?? []]", ["modules/mcp/realFactory.test.ts", "modules/mcp/leaks.test.ts", "modules/mcp/realActions.test.ts"]],
  ["inside a change", "modules/mcp/writing.ts", "if (changing.size)", "if (changing.size > 9)", ["modules/mcp/realActions.test.ts"]],
  ["a change that ended", "modules/mcp/writing.ts", "tx.afterCommit(() => void changing.delete(tx))", "tx.afterCommit(() => {})", ["modules/mcp/realActions.test.ts"]],
  ["the line looks", "modules/factory/presses.ts", "by.still?.(tx, { workOrders: [id] })", "by.still?.(tx)", ["modules/factory/connectionLine.test.ts"]],
  ["the line starts", "modules/factory/presses.ts", "{ about: { workOrders: [id] } }", "{ about: {} }", ["modules/factory/connectionLine.test.ts"]],
  ["the line passes it on", "modules/factory/presses.ts", "by.still(tx, about)", "by.still(tx)", ["modules/factory/connectionLine.test.ts"]],
  ["stop of a run", "modules/runs/store.ts", "{ runs: [last.id] }", "{}", ["modules/runs/moves.test.ts"]],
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
    const plain = await run(dir, [...new Set(breaks.flatMap(one => one[4]))])
    told(`@@ plain ${JSON.stringify(plain)}`)
    if (plain.code) return ['plain']
    for (const [name, file, from, to, tests] of breaks.filter((_, at) => at % lanes === lane)) {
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
