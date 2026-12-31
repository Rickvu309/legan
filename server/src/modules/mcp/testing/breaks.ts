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
  ["start asks first", "modules/factory/attempts.ts", "    await store.askFor(tx, by, id)\n", "", ["modules/factory/refusedBuilds.test.ts"]],
  ["a press asks first", "modules/factory/presses.ts", "        await store.askFor(tx, by, id)\n", "", ["modules/factory/refusedBuilds.test.ts"]],
  ["leave line asks", "modules/factory/actions/builds.ts", "        await store.askFor(tx, by, id)\n", "", ["modules/factory/refusedBuilds.test.ts"]],
  ["stop asks", "modules/factory/actions/builds.ts", "        await by.mayBuild?.(tx, { order: attempt.order, project: attempt.project, repository: attempt.repository })\n", "", ["modules/factory/refusedBuilds.test.ts"]],
  ["stop names the order", "modules/factory/actions/builds.ts", ", ...(attempt && { workOrders: [attempt.order], projects: [attempt.project] })", "", ["modules/factory/refusedBuilds.test.ts"]],
  ["stop tells", "modules/factory/actions/builds.ts", "        await store.tellOrders(tx, by.workspace, stopped.map(one => one.order))\n", "", ["modules/factory/refusedBuilds.test.ts"]],
  ["go on asks", "modules/factory/actions/builds.ts", "        for (const { order, project, repository } of held) await by.mayBuild?.(tx, { order, project, repository })\n", "", ["modules/factory/refusedBuilds.test.ts"]],
  ["go on names", "modules/factory/actions/builds.ts", "return { projects: [...new Set(held.map(one => one.project))], workOrders: [...new Set(held.map(one => one.order))] }", "return {}", ["modules/factory/refusedBuilds.test.ts"]],
  ["stop all keeps builds", "modules/factory/presses.ts", "const allowed = await allowedOf(by, tx, last,", "const allowed = await allowedOf({}, tx, last,", ["modules/factory/refusedBuilds.test.ts"]],
  ["stop all keeps the line", "modules/factory/presses.ts", "allowedOf(by, tx, all.filter(", "allowedOf({}, tx, all.filter(", ["modules/factory/refusedBuilds.test.ts"]],
  ["stop all tells", "modules/factory/presses.ts", "    await store.tellOrders(tx, accountId, live.map(one => one.order))\n", "", ["modules/factory/refusedBuilds.test.ts"]],
  ["chat keeps builds", "modules/factory/chatBuilds.ts", "allowedOf(by, tx, all.builds", "allowedOf({}, tx, all.builds", ["modules/factory/refusedBuilds.test.ts"]],
  ["chat asks for the line", "modules/factory/chatBuilds.ts", "allowedOf(by, tx, all.waiting", "allowedOf({}, tx, all.waiting", ["modules/factory/refusedBuilds.test.ts"]],
  ["chat tells", "modules/factory/chatBuilds.ts", "  await store.tellOrders(tx, accountId, stopped.map(one => one.order))\n", "", ["modules/factory/refusedBuilds.test.ts"]],
  ["a fault is no refusal", "modules/factory/actor.ts", "      if (!isRefusal(error)) throw error\n", "", ["modules/factory/refusedBuilds.test.ts"]],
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
