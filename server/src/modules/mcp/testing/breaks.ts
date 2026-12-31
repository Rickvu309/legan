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
  ["try checks", "modules/factory/actions/builds.ts", "{ computers: [asked.machine] }", "{}", ["modules/mcp/realActions.test.ts"]],
  ["archive", "modules/factory/actions/plan.ts", "{ [COLLECTION[kind]]: [id] }", "{}", ["modules/mcp/realActions.test.ts"]],
  ["links", "modules/factory/actions/plan.ts", "id, links), { about: { workOrders: [id] } }", "id, links), { about: {} }", ["modules/mcp/realActions.test.ts"]],
  ["edit requirement", "modules/factory/actions/plan.ts", "id, edit), { about: { requirements: [id] } }", "id, edit), { about: {} }", ["modules/mcp/realActions.test.ts"]],
  ["edit blueprint", "modules/factory/actions/plan.ts", "id, edit), { about: { blueprints: [id] } }", "id, edit), { about: {} }", ["modules/mcp/realActions.test.ts"]],
  ["edit order", "modules/factory/actions/plan.ts", "{ about: { workOrders: [id], ...", "{ about: { ...", ["modules/mcp/realActions.test.ts"]],
  ["named stay named", "modules/mcp/scope.ts", "[...before[kind] ?? [], ...about[kind] ?? []]", "[...about[kind] ?? []]", ["modules/mcp/realFactory.test.ts", "modules/mcp/leaks.test.ts", "modules/mcp/realActions.test.ts"]],
  ["held elsewhere", "modules/mcp/writing.ts", "[...holding].some(one => one !== tx)", "false", ["modules/mcp/realActions.test.ts"]],
  ["held from the scope on", "modules/mcp/writing.ts", "if (isFactory) hold(tx)", "", ["modules/mcp/realActions.test.ts"]],
  ["held until the end", "modules/mcp/writing.ts", "tx.afterCommit(() => void holding.delete(tx))", "tx.afterCommit(() => {})", ["modules/mcp/realActions.test.ts"]],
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
