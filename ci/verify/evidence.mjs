import { execFileSync } from 'node:child_process'
import { cpSync, existsSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { evidenceFolders, readEvidence, renderProof, verdictOf } from './core/evidence.mjs'
import { checkEvidence, describe } from './core/evidence-check.mjs'
import { postEvidence } from './core/evidence-post.mjs'
import { evidenceDir, repo } from './core/runs.mjs'

export const summary = 'check an evidence folder for a verdict, provenance and secrets, show it, or post it on a PR'

const USAGE = `Usage:
  node ci/verify.mjs evidence <dir|run>... [--json]          print each folder's proof, old drive folders too
  node ci/verify.mjs evidence <dir|run>... --check [--json]  exit 1 when meta is missing, a step has no result, or a file holds a secret
  node ci/verify.mjs evidence <dir|run>... --check --copy-to <out>  copy each folder that passes into <out>, refuse the rest
  node ci/verify.mjs evidence <dir|run>... --pr <n>          check, then post the proof as one comment on PR n and print its URL

A folder is one drive (NN-drive, with meta.json, report.json and proof.md) or a run folder that holds drives.
A run id stands for its folder under ~/tmp/legan-verify. The format is in ci/verify/EVIDENCE.md.
--pr puts pictures on the repository's proof prerelease, so only people with access to the repository see them,
and updates the comment it posted before instead of adding a new one. --check never prints a secret, only where it is.`

const where = (arg, cwd) => {
  const path = resolve(cwd, arg)
  if (existsSync(path)) return path
  if (/^v-[0-9a-f]{6}$/.test(arg) && existsSync(evidenceDir(arg))) return evidenceDir(arg)
  return path
}

export async function run(argv, io) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { check: { type: 'boolean' }, 'copy-to': { type: 'string' }, pr: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean' } } })
  } catch (error) {
    io.err(`${error.message}\n\n${USAGE}`)
    return 2
  }
  const { values, positionals } = parsed
  if (values.help) {
    io.out(USAGE)
    return 0
  }
  if (!positionals.length) {
    io.err(USAGE)
    return 2
  }
  const dirs = positionals.map(arg => where(arg, io.cwd))
  const missing = dirs.find(dir => !existsSync(dir))
  if (missing) {
    io.err(`no folder at ${missing}`)
    return 2
  }

  if (values['copy-to'] !== undefined) {
    if (!values.check || values.pr !== undefined) {
      io.err('--copy-to goes with --check, not with --pr')
      return 2
    }
    const out = resolve(io.cwd, values['copy-to'])
    let refused = 0
    let copied = 0
    for (const dir of dirs) {
      for (const folder of evidenceFolders(dir)) {
        const { problems } = checkEvidence(folder)
        const name = relative(dirname(dir), folder)
        if (problems.length) {
          refused++
          for (const p of problems) io.out(`FAIL ${name}: ${describe(p)}`)
          continue
        }
        cpSync(folder, join(out, name), { recursive: true })
        copied++
        io.out(`copy ${name}: the steps ${verdictOf(readEvidence(folder).steps).verdict}`)
      }
    }
    io.out(`copied ${copied} evidence folder${copied === 1 ? '' : 's'} to ${out}${refused ? `; refused ${refused} that failed the check` : ''}`)
    return refused ? 1 : 0
  }

  if (values.check || values.pr !== undefined) {
    const checks = dirs.map(dir => ({ dir, ...checkEvidence(dir) }))
    const problems = checks.flatMap(c => c.problems.map(p => ({ ...p, dir: c.dir })))
    if (values.check && values.json) io.out(JSON.stringify({ ok: !problems.length, folders: checks.flatMap(c => c.folders), problems }))
    else {
      for (const p of problems) io.out(`FAIL ${p.dir}: ${describe(p)}`)
      if (values.check) for (const c of checks) for (const folder of c.folders) io.out(`     ${folder}: the steps ${verdictOf(readEvidence(folder).steps).verdict}`)
    }
    if (problems.length) {
      io.err(`refused: ${problems.length} problem${problems.length === 1 ? '' : 's'}${values.pr !== undefined ? '; nothing was posted' : ''}`)
      return 1
    }
    if (values.pr === undefined) {
      if (!values.json) io.out('the evidence holds a result for every step, says where it ran, and holds no secret')
      return 0
    }
    const gh = args => execFileSync('gh', args, { cwd: repo, env: io.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 })
    try {
      const posted = postEvidence({ dirs: checks.flatMap(c => c.folders), pr: values.pr, gh })
      io.out(values.json ? JSON.stringify(posted) : `${posted.updated ? 'updated' : 'posted'} the evidence comment with ${posted.pictures} picture${posted.pictures === 1 ? '' : 's'}: ${posted.url}\nfor the PR body: ${posted.proofLine}`)
      return 0
    } catch (error) {
      if (error.code === 'ENOENT') {
        io.err('gh is not installed or not on PATH')
        return 2
      }
      io.err(String(error.stderr || error.message).trim())
      return 1
    }
  }

  const folders = dirs.flatMap(evidenceFolders)
  if (!folders.length) {
    io.err('no evidence folder there: no report.json or steps.json, and no numbered folder with one')
    return 2
  }
  const models = folders.map(readEvidence)
  if (values.json) io.out(JSON.stringify(models.map(m => ({ folder: m.dir, legacy: m.legacy, meta: m.meta, ...verdictOf(m.steps) }))))
  else io.out(models.map(m => renderProof(m, { heading: `## ${m.name}` })).join('\n'))
  return models.every(m => verdictOf(m.steps).verdict === 'passed') ? 0 : 1
}
