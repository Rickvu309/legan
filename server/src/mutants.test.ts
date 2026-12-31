import { spawn } from 'node:child_process'
import { cpSync, existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'

const MUTANTS = [
  [
    "asks nothing before expected",
    "src/modules/mcp/tools/issues.ts",
    "    await scope.require({ issues: [id] })\n    if (!held",
    "    if (!held"
  ],
  [
    "project of any team",
    "src/modules/mcp/tools/issues.ts",
    "!stored.team || one.id === stored.project || teamOf.get(one.id) === stored.team",
    "true"
  ],
  [
    "no project for an issue without a team",
    "src/modules/mcp/tools/issues.ts",
    "!stored.team || one.id === stored.project ||",
    "one.id === stored.project ||"
  ],
  [
    "present project not offered",
    "src/modules/mcp/tools/issues.ts",
    "one.id === stored.project || teamOf",
    "teamOf"
  ],
  [
    "may leave its projects",
    "src/modules/mcp/tools/issues.ts",
    "if (inProject === null && grant.projects !== 'all')",
    "if (false)"
  ],
  [
    "hidden parent is taken away",
    "src/modules/mcp/tools/issues.ts",
    "parent === null && stored.parent && !(await openIn(scope, [stored.parent])).size ? undefined : parent",
    "parent"
  ],
  [
    "hidden parent told by change",
    "src/modules/mcp/tools/issues.ts",
    "if (!(await openIn(scope, [parent])).size) throw new ToolRefused(noSuch('parent', parent))\n      if",
    "if"
  ],
  [
    "loop allowed",
    "src/modules/mcp/tools/issues.ts",
    "if (await forAgents.isAtOrUnder(tx, grant.workspace, parent, id)) throw new ToolRefused(LOOP)",
    ""
  ],
  [
    "both label lists",
    "src/modules/mcp/tools/issues.ts",
    "if (labelsAdded.some(label => labelsRemoved.includes(label)))",
    "if (false)"
  ],
  [
    "text without expected",
    "src/modules/mcp/tools/issues.ts",
    "if (change.replacesText && expected === undefined)",
    "if (false)"
  ],
  [
    "done for all below",
    "src/modules/mcp/tools/issues.ts",
    "openBelow(tx, grant, id, ids => openIn(scope, ids))",
    "openBelow(tx, grant, id, async ids => new Set(ids))"
  ],
  [
    "suggest may change",
    "src/modules/mcp/tools/issues.ts",
    "if (grant.level === 'suggest') throw new ToolRefused(ONLY_SUGGESTS)\n    if (team",
    "if (team"
  ],
  [
    "never tells it moved",
    "src/modules/mcp/tools/issues.ts",
    "const hasMoved = change !== undefined && row.rev !== outcome.records[0]?.after",
    "const hasMoved = false"
  ],
  [
    "assignee judged at the old place",
    "src/modules/mcp/tools/issues.ts",
    "project: inProject === undefined ? stored.project : inProject }",
    "project: stored.project }"
  ],
  [
    "expected ignored",
    "src/modules/mcp/tools/issues.ts",
    "if (expected !== undefined && differs)",
    "if (false)"
  ],
  [
    "unchanged writes",
    "src/modules/mcp/tools/issues.ts",
    "if (!Object.keys(change.data).length) return",
    "if (false) return"
  ],
  [
    "title needs no expected",
    "src/modules/workspace/agent/issues.ts",
    "data.title !== undefined || (data.description",
    "(data.description"
  ],
  [
    "description needs no expected",
    "src/modules/workspace/agent/issues.ts",
    "|| (data.description !== undefined && !!text.trim())",
    ""
  ],
  [
    "left counts what the person can’t open",
    "src/modules/workspace/agent/issues.ts",
    "others.length ? (await records().openIssues(tx, reader, others)).size : 0",
    "others.length"
  ],
  [
    "goes on under a closed child",
    "src/modules/workspace/agent/issues.ts",
    "one => inReach.has(one))\n      const others",
    "() => true)\n      const others"
  ],
  [
    "finishedAt not cleared",
    "src/modules/workspace/agent/issues.ts",
    ", ...(stored.finishedAt && !CLOSED.includes(status) && { finishedAt: null })",
    ""
  ],
  [
    "no lock before the read",
    "src/modules/workspace/agent/issues.ts",
    "      await lockAccount(tx, workspace)\n      return records()",
    "      return records()"
  ],
  [
    "due without a date",
    "src/modules/workspace/agent/issues.ts",
    " || (!due && stored.due)",
    ""
  ],
  [
    "description with spaces is new",
    "src/modules/workspace/agent/issues.ts",
    " && description.trim() !== text",
    ""
  ],
  [
    "goes on under done ones",
    "src/modules/workspace/agent/issues.ts",
    ".filter(({ data }) => data?.parent && !CLOSED.includes(data.status))",
    ".filter(({ data }) => data?.parent && data.status !== 'canceled')"
  ],
  [
    "first names",
    "src/modules/workspace/agent/issues.ts",
    "settings?.value?.preferences?.names === 'First name' && ",
    ""
  ],
  [
    "labels of others lost",
    "src/modules/workspace/agent/issues.ts",
    "[...labels.filter(label => !removed.includes(label)), ...added]",
    "[...added]"
  ],
  [
    "stamps told",
    "src/modules/workspace/agent/changedSince.ts",
    "const STAMPS = ['changedAt', AGENT_WORDS]",
    "const STAMPS: string[] = []"
  ],
  [
    "one page of batches",
    "src/modules/workspace/agent/issues.ts",
    "at += LIMITS.mutationsPerBatch",
    "at += 100_000"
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
      console.log(`MUTANT ${code ? 'RED  ' : 'GREEN'} ${name} | ${counts} | ${failed.slice(0, 6).join(' ;; ')}`)
      if (name === 'BASE' && code) console.log(out.slice(-3000))
      rmSync(dir, { recursive: true, force: true })
    }
  }
  await Promise.all([work(), work(), work()])
})
