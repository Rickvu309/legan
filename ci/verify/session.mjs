import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { readAccount, saveAccount } from './core/runs.mjs'
import { alias, client, localRun, readSessionFile, signInLocal, whoami, writeSessionFile } from './core/session.mjs'

export const summary = 'sign in a fresh account on a local run and save its session to a file, or say whose a session file is'

const USAGE = `Usage:
  node ci/verify.mjs session new <run> [--workspace <name>] --out <file> [--json]
  node ci/verify.mjs session check --site <origin> --cookie-file <file> [--json]

new signs in a fresh account on a local run with the code from the run's captured mail, creates its workspace,
writes the session to <file> with mode 600 and makes it the run's account, so drive, runner and run use it.
It works on a local run only: nothing here signs in on legan.app.
check prints the account alias and the workspace slug a session file signs in as (the lead's live check).
Neither prints the cookie or the code.`

export async function run(argv, io) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options: { workspace: { type: 'string' }, out: { type: 'string' }, site: { type: 'string' }, 'cookie-file': { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean' } } })
  } catch (error) {
    io.err(`${error.message}\n\n${USAGE}`)
    return 2
  }
  const { values, positionals: [action, runId, ...extra] } = parsed
  if (values.help) {
    io.out(USAGE)
    return 0
  }
  const show = (value, line) => io.out(values.json ? JSON.stringify(value) : line)
  if (action === 'new' && runId && values.out && !extra.length && !values.site) {
    let state
    try {
      state = localRun(runId)
    } catch (error) {
      io.err(error.message)
      return 2
    }
    try {
      const signed = await signInLocal(state, { workspace: values.workspace })
      const out = resolve(io.cwd, values.out)
      writeSessionFile(out, signed.token)
      saveAccount(runId, { ...readAccount(runId), email: signed.email, slug: signed.slug, session: signed.token })
      show({ run: runId, account: signed.account, alias: alias(signed.email), slug: signed.slug, file: out }, `signed in ${alias(signed.email)} with workspace ${signed.slug} on run ${runId}\nsession saved to ${out} (mode 600) and kept as the run's account`)
      return 0
    } catch (error) {
      io.err(`session new failed: ${error.message}`)
      return 1
    }
  }
  if (action === 'check' && !runId && values.site && values['cookie-file']) {
    let token, site
    try {
      site = new URL(values.site).origin
      token = readSessionFile(resolve(io.cwd, values['cookie-file']))
    } catch (error) {
      io.err(error.message)
      return 2
    }
    try {
      const who = await whoami(client(site, token))
      show({ site, ...who }, `signed in at ${site} as ${who.alias} (${who.account}), workspace ${who.slug ?? 'none yet'}`)
      return 0
    } catch (error) {
      io.err(error.message)
      return 1
    }
  }
  io.err(USAGE)
  return 2
}
