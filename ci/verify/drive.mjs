import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { writeProof } from './core/evidence.mjs'
import { appsOf, compareSides, compareText, driveSteps, liveTarget, localTarget, newDriveDir } from './core/drive.mjs'
import { head, readState, repo } from './core/runs.mjs'
import { resolveRef } from './core/source.mjs'
import { proof, stackDown, stackUp } from './core/stack-control.mjs'
import { forAgent, parseSteps, readSteps, stackNeeds, stepHelp, stepsFile } from './core/steps.mjs'

export const summary = 'drive the real screens with short steps found by role and name, alone or on the base and this change side by side'

export const USAGE = `Usage:
  node ci/verify.mjs drive <run> [--fresh] [--steps <file|journey>] [--agent real|stand-in] [--timeout <ms>] [--json] <step>...
  node ci/verify.mjs drive <run> --base [<ref>] [--base-run <run>] [--steps <file|journey>] <step>...
  node ci/verify.mjs drive --site <origin> --cookie-file <path> --slug <slug> [--app <name>=<origin>]... [--agent real|stand-in] [--model <model>] <step>...   (lead only)
  node ci/verify.mjs drive --site <origin> --new-email <address> --cookie-file <new file> [the same options] <step>...   (lead only)

Each drive adds a numbered evidence folder to the run's folder: proof.md, meta.json, report.json, network.jsonl,
steps.json, the pictures and their .aria.txt snapshots (ci/verify/EVIDENCE.md). Downloads stay in the run's scratch. A drive of the release walk (ci/verify/walk) ends with the requests that each walk step sent to public addresses. A drive starts signed in as the run's saved account; --fresh starts signed out. --steps reads one step per
line from a file, or from ci/verify/journeys/<journey>.steps. --timeout sets how long each wait looks (8000 ms).
A {stand-in:<marker>} in a step becomes the [stand-in:<marker>] tag for the stand-in agent, and nothing for a real
one, so one journey drives both. A {daytime-zone} becomes a time zone where it is between 08:00 and 20:00 now, for what
waits in quiet hours. A step that starts with {real} or {stand-in} runs only with that agent,
and one that starts with {live} or {local} only on a deployed site or only on a local stack; both marks can stand in one line. The agent is real
on a stack started with --claude, or with --agent real.

--base runs the same steps on a stack built from <ref> (origin/main when no ref follows) and on <run>, both signed out,
and writes the base side into before/ beside them, with compare.json. A step that fails on the base and passes on
this change is the proof of a fix. --base-run reuses a stack you started with stack up --ref; otherwise drive starts
one and stops it afterwards. Exit 0 when every step passed on <run>, 1 when one failed, 2 for a setup problem.

--app names another address of the deployed site, such as office=https://office.example, for the steps address, signed-out and
asks-for-sign-in and for {office} in a url step.

On a deployed site (lead only) the cookie comes from the file and is never printed or saved, and a bare
sign-in passes because the cookie is the signed-in account. With --new-email the drive starts signed out: {new-email} types that
address, {code} asks for the mailed code on the terminal, and signed-in writes the new session to the cookie file. sign-in <email>, email, email-reply, mail-sent,
telegram, telegram-start, telegram-sent and {bot-token} need the local stand-ins. connect-computer pairs a throwaway runner
there (real Claude Code with --agent real, capped at haiku or at --model), which node ci/verify.mjs runner down <id> --cookie-file <path> removes.

${stepHelp()}`

const OPTIONS = {
  fresh: { type: 'boolean' }, agent: { type: 'string' }, model: { type: 'string' }, steps: { type: 'string' }, timeout: { type: 'string' }, json: { type: 'boolean' },
  base: { type: 'string' }, 'base-run': { type: 'string' },
  'new-email': { type: 'string' }, site: { type: 'string' }, 'cookie-file': { type: 'string' }, slug: { type: 'string' }, app: { type: 'string', multiple: true }, help: { type: 'boolean' },
}

function agentOf(run) {
  try {
    return readState(run).agent === 'claude' ? 'real' : 'stand-in'
  } catch {
    return 'stand-in'
  }
}

export async function askCode({ input = process.stdin, output = process.stderr } = {}) {
  output.write('The sign-in code mailed to the new address, not shown as you type: ')
  const prompt = createInterface({ input, output: new Writable({ write: (chunk, encoding, done) => done() }), terminal: Boolean(input.isTTY) })
  try {
    return (await new Promise((done, fail) => {
      prompt.once('line', done)
      prompt.once('close', () => fail(new Error('the input closed before the code came')))
    })).trim()
  } finally {
    prompt.close()
    output.write('\n')
  }
}

const isCommit = ref => spawnSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: repo, stdio: 'ignore' }).status === 0

export function defaultBase(argv) {
  const at = argv.indexOf('--base')
  if (at < 0) return argv
  const next = argv[at + 1]
  if (next !== undefined && !next.startsWith('--') && isCommit(next)) return argv
  return [...argv.slice(0, at + 1), 'origin/main', ...argv.slice(at + 1)]
}

const setup = (io, message) => {
  io.err(message)
  return 2
}

const tally = results => `${results.filter(r => r.ok).length}`

export async function run(argv, io) {
  let parsed
  try {
    parsed = parseArgs({ args: defaultBase(argv), allowPositionals: true, options: OPTIONS })
  } catch (error) {
    return setup(io, `${error.message}\n\n${USAGE}`)
  }
  const { values, positionals } = parsed
  if (values.help) {
    io.out(USAGE)
    return 0
  }
  const runId = values.site ? null : positionals.shift()
  if (!values.site && !runId) return setup(io, `name the run, as stack up printed it\n\n${USAGE}`)
  if (values.timeout !== undefined && !/^\d+$/.test(values.timeout)) return setup(io, '--timeout takes a number of milliseconds')
  const timeout = Number(values.timeout ?? 8000)
  const comparing = values.base !== undefined || values['base-run'] !== undefined
  if (comparing && values.site) return setup(io, '--base drives two local stacks; it does not run against a deployed site')
  if (values.agent !== undefined && !['real', 'stand-in'].includes(values.agent)) return setup(io, '--agent is real or stand-in')
  if (values.model !== undefined && !(values.site && values.agent === 'real')) return setup(io, '--model caps the real Claude Code of a deployed site; it goes with --site and --agent real')
  if (values['new-email'] !== undefined && !values.site) return setup(io, '--new-email names the account of a deployed site; on a local stack {new-email} makes one up')
  const agent = values.agent ?? (runId ? agentOf(runId) : 'stand-in')
  let steps
  try {
    steps = parseSteps(forAgent([...(values.steps ? readSteps(stepsFile(values.steps)) : []), ...positionals], agent === 'real', !!values.site))
  } catch (error) {
    return setup(io, error.message)
  }
  const say = line => !values.json && io.out(line)
  try {
    if (!comparing) {
      const target = { ...(values.site ? liveTarget({ site: values.site, cookieFile: values['cookie-file'], slug: values.slug, apps: appsOf(values.app), newEmail: values['new-email'] }) : localTarget(runId, { fresh: values.fresh })), agent, model: values.model ?? null, askCode: () => askCode() }
      const dir = newDriveDir(target.root)
      const { passed, results, requests } = await driveSteps(target, steps, { dir, timeout, say, open: io.open })
      if (!target.live) proof(runId, `- ${dir.split('/').at(-1)}: ${passed ? 'passed' : 'failed'} (${tally(results)}/${steps.length} steps), ${dir}`)
      if (values.json) io.out(JSON.stringify({ ok: passed, dir, steps: results, requests }))
      else io.out(`${passed ? 'passed' : 'failed'}: ${join(dir, 'steps.json')}`)
      return passed ? 0 : 1
    }
    return await compare({ runId, steps, values, timeout, say, io })
  } catch (error) {
    io.err(error.message)
    return error.code === 2 ? 2 : 1
  }
}

export function shotPairs(before, after, beforeDir, afterDir) {
  return after.flatMap((r, i) => {
    const was = before[i]
    if (!r.ok || !r.out?.shot || !was?.ok || !was.out?.shot) return []
    return [{ step: r.step, before: join(beforeDir, was.out.shot), after: join(afterDir, r.out.shot) }]
  })
}

export const baseStack = (ref, steps, up = stackUp) => up({ ref, ...stackNeeds(steps) })

async function compare({ runId, steps, values, timeout, say, io }) {
  const after = localTarget(runId, { fresh: true, keepAccount: false })
  if (after.commit && after.commit !== head()) say(`note: run ${runId} serves ${after.commit} and HEAD is ${head()}; the after side is ${after.commit}`)
  let baseRun = values['base-run'] ?? null
  let started = null
  const ref = baseRun ? null : resolveRef(repo, values.base ?? 'origin/main')
  try {
    if (!baseRun) {
      say(`starting a stack from ${values.base ?? 'origin/main'} (${ref.slice(0, 7)}); a first build takes a few minutes`)
      started = await baseStack(ref, steps)
      baseRun = started.run
      say(`base run ${baseRun} is up at ${started.site}`)
    }
    const before = localTarget(baseRun, { fresh: true, keepAccount: false })
    const dir = newDriveDir(after.root)
    const beforeDir = join(dir, 'before')
    mkdirSync(beforeDir)
    say(`before: ${before.commit} on ${baseRun}`)
    const baseRef = values.base ?? before.commit
    const b = await driveSteps(before, steps, { dir: beforeDir, timeout, base: baseRef, note: () => {}, say: line => say(`  ${line.replaceAll('\n', '\n  ')}`) })
    say(`after: ${after.commit} on ${runId}`)
    const a = await driveSteps(after, steps, { dir, timeout, base: baseRef, say: line => say(`  ${line.replaceAll('\n', '\n  ')}`) })
    const comparison = compareSides(steps, b.results, a.results)
    const base = { ref: values.base ?? (values['base-run'] ? 'base-run' : 'origin/main'), commit: before.commit, run: baseRun, passed: b.passed, dir: beforeDir }
    const pairs = shotPairs(b.results, a.results, beforeDir, dir)
    const report = { ok: a.passed, dir, base, after: { commit: after.commit, run: runId, passed: a.passed, dir }, ...comparison, pairs }
    writeFileSync(join(dir, 'compare.json'), JSON.stringify(report, null, 2) + '\n')
    writeProof(dir)
    proof(runId, `- ${dir.split('/').at(-1)}: ${a.passed ? 'passed' : 'failed'} (${tally(a.results)}/${steps.length} steps), ${dir}; before ${before.commit}: ${b.passed ? 'passed' : 'failed'} (${tally(b.results)}/${steps.length}), ${comparison.verdict}`)
    if (values.json) io.out(JSON.stringify({ ...report, before: b.results, steps: a.results }))
    else {
      for (const line of compareText({ base, after, comparison })) io.out(line)
      if (pairs.length) io.out(`pictures for the PR body: node ci/proof.mjs ${pairs.map(p => `--before ${p.before} --after ${p.after}`).join(' ')}`)
      io.out(`${a.passed ? 'passed' : 'failed'}: ${join(dir, 'compare.json')}`)
    }
    return a.passed ? 0 : 1
  } finally {
    if (started) {
      await stackDown(started.run).catch(error => io.err(`could not stop base run ${started.run}: ${error.message}`))
      say(`base run ${started.run} is down`)
    }
  }
}
