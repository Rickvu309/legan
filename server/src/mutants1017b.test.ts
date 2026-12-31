import { spawn } from 'node:child_process'
import { cpSync, existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'

const MUTANTS = [
 [
  "no early check",
  "src/modules/mcp/tools/projects.ts",
  "if (forAgents.endsEarly(project, { start, target })) throw new ToolRefused(EARLY)",
  ""
 ],
 [
  "no leaving check on a team move",
  "src/modules/mcp/tools/projects.ts",
  "if (left.length) {",
  "if (false) {"
 ],
 [
  "no lead check",
  "src/modules/mcp/tools/projects.ts",
  "throw new ToolRefused(LEAD_STAYS)",
  "{}"
 ],
 [
  "milestone with issues removed",
  "src/modules/mcp/tools/projects.ts",
  "if (one.remove && (stored.get(id)?.total ?? 0) > 0) throw",
  "if (false) throw"
 ],
 [
  "no lock for the id",
  "src/modules/workspace/agent/projects.ts",
  "await lockAccount(tx, workspace)\n      const base",
  "const base"
 ],
 [
  "updates not marked",
  "src/modules/workspace/index.ts",
  "words: ({ lines, summary }) => ({ lines, summary }), ",
  ""
 ],
 [
  "update mark not shown in read",
  "src/modules/mcp/kinds/office.ts",
  "outside: !!isMarked,",
  "outside: false,"
 ],
 [
  "lists of a page not judged",
  "src/modules/workspace/mutate.ts",
  "signedIn(rules.signsIn.list, line, remembered, rules.signsIn.text, agent)",
  "(agent ? signedIn(rules.signsIn.list, line, remembered, rules.signsIn.text, agent) : line)"
 ]
] as [string, string, string, string][]
const FILES = ['src/modules/mcp/tools/projects.test.ts', 'src/modules/workspace/projectRules.test.ts', 'src/modules/workspace/agentMarks.test.ts']
const root = new URL('../../', import.meta.url).pathname

const run = (dir: string) => new Promise<{ code: number | null; out: string }>(resolve => {
  const { NODE_TEST_CONTEXT: _, ...env } = process.env
  const child = spawn(process.execPath, ['--test', '--test-reporter=spec', ...FILES], { cwd: dir, env })
  let out = ''
  child.stdout.on('data', one => { out += one })
  child.stderr.on('data', one => { out += one })
  child.on('exit', code => resolve({ code, out }))
})

test('mutants', { timeout: 2_000_000 }, async () => {
  const queue = [['BASE', '', '', ''] as [string, string, string, string], ...MUTANTS].entries()
  const work = async () => {
    for (const [at, [name, file, from, to]] of queue) {
      const dir = `${root}m${at}`
      cpSync(`${root}server/src`, `${dir}/src`, { recursive: true })
      for (const more of ['package.json', 'tsconfig.json', 'node_modules', 'vendor', 'scripts']) if (existsSync(`${root}server/${more}`)) symlinkSync(`${root}server/${more}`, `${dir}/${more}`)
      if (file) writeFileSync(`${dir}/${file}`, readFileSync(`${dir}/${file}`, 'utf8').replace(from, () => to))
      const { code, out } = await run(dir)
      const failed = [...new Set([...out.matchAll(/^\s*✖ (.*?) \(/gm)].map(([, one]) => one))]
      const counts = [...out.matchAll(/ℹ (pass|fail|skipped) (\d+)/g)].map(([, a, b]) => `${a} ${b}`).join(', ')
      process.stdout.write(`MUTANT ${code ? 'RED  ' : 'GREEN'} ${name} | ${counts} | ${failed.slice(0, 6).join(' ;; ')}\n`)
      if (name === 'BASE' && code) process.stdout.write(out.slice(-3000))
      rmSync(dir, { recursive: true, force: true })
    }
  }
  await Promise.all([work(), work(), work()])
  throw new Error('Red on purpose, so that the lines above are printed')
})
