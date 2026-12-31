import { spawn } from 'node:child_process'
import { cpSync, existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'

const MUTANTS = [
  [
    "project of any team",
    "src/modules/mcp/tools/issues.ts",
    "!stored.team || one.id === stored.project || teamOf.get(one.id) === stored.team",
    "true"
  ],
  [
    "hidden parent told by change",
    "src/modules/mcp/tools/issues.ts",
    "if (!(await openIn(scope, [parent])).size) throw new ToolRefused(noSuch('parent', parent))\n      if",
    "if"
  ],
  [
    "suggest may change",
    "src/modules/mcp/tools/issues.ts",
    "if (grant.level === 'suggest') throw new ToolRefused(ONLY_SUGGESTS)\n    if (team",
    "if (team"
  ],
  [
    "title needs no expected",
    "src/modules/workspace/agent/issues.ts",
    "data.title !== undefined || (data.description",
    "(data.description"
  ],
  [
    "no lock before the read",
    "src/modules/workspace/agent/issues.ts",
    "      await lockAccount(tx, workspace)\n      return records()",
    "      return records()"
  ],
  [
    "labels of others lost",
    "src/modules/workspace/agent/issues.ts",
    "[...labels.filter(label => !removed.includes(label)), ...added]",
    "[...added]"
  ]
] as [string, string, string, string][]
const FILES = ['src/modules/mcp/tools/changeIssue.test.ts', 'src/modules/workspace/issueRules.test.ts', 'src/modules/workspace/changedSince.test.ts']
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
