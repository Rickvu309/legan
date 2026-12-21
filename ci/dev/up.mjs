import { parseArgs } from 'node:util'
import { current, missingInstalls, signIn, start, stop, urls } from './core/home.mjs'

export const summary = 'start this worktree\'s own Legan: Postgres kept in .legan, the server restarting on change, the Worker, Vite with hot reload'

const USAGE = `Usage: node ci/dev.mjs up [--fresh] [--account <address>] [--json]

Starts, for this worktree only, embedded Postgres with its data in .legan/pg, the server (Node watch mode restarts it
when a file it loads changes), sign-in mail captured to .legan/mail.jsonl, a Telegram stand-in, the site Worker in front
and Vite with hot reload behind it. Every port is picked free. Open the login URL it prints.
--account <address> signs that address in and writes the session to .legan/cookie for curl -b .legan/cookie.
--fresh drops the database and stored files first, and restarts the stack when it is up.
A second up prints the URLs of the stack that is already up. Stop it with node ci/dev.mjs down.`

const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export async function run(argv, io) {
  let values
  try {
    ({ values } = parseArgs({ args: argv, options: { fresh: { type: 'boolean' }, account: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean' } } }))
  } catch (error) {
    io.err(`${error.message}\n\n${USAGE}`)
    return 2
  }
  if (values.help) {
    io.out(USAGE)
    return 0
  }
  if (values.account !== undefined && !ADDRESS.test(values.account)) {
    io.err(`--account takes an email address, not "${values.account}"`)
    return 2
  }
  const missing = missingInstalls()
  if (missing.length) {
    io.err(`Install first: ${missing.map(dir => `bun install --frozen-lockfile --cwd ${dir}`).join(' && ')}`)
    return 2
  }
  try {
    let state = current()
    if (state && values.fresh) {
      await stop()
      state = null
    }
    const already = Boolean(state)
    state ??= await start({ fresh: values.fresh })
    const signedIn = values.account ? await signIn(state.site, values.account) : null
    const report = { already, seconds: already ? 0 : state.seconds, ...urls(state), ...(signedIn ?? {}), stop: 'node ci/dev.mjs down' }
    if (values.json) {
      io.out(JSON.stringify(report))
      return 0
    }
    io.out([
      already ? 'Legan is already up for this worktree' : `Legan is up for this worktree after ${report.seconds} s`,
      `  open    ${report.login}`,
      `  server  ${report.server}`,
      `  vite    ${report.vite}`,
      `  mail    ${report.mail}`,
      ...(signedIn ? [`  signed in as ${signedIn.account}: curl -b ${signedIn.cookie} ${report.site}/api/auth/session`] : []),
      `stop: ${report.stop}`,
    ].join('\n'))
    return 0
  } catch (error) {
    io.err(error.message)
    return 1
  }
}
