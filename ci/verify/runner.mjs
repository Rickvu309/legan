import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { STAND_INS, knownRunners, runnerDown, runnerUp } from './core/runners.mjs'
import { target as resolveTarget } from './core/session.mjs'
import { proof } from './core/stack-control.mjs'

export const summary = 'pair a throwaway computer in its own HOME, list them, and tear one down with proof that nothing is left'

const USAGE = `Usage:
  node ci/verify.mjs runner up <run> [--stand-in ${STAND_INS.join('|')} [--model <model>]] [--install] [--name <word>] [--alongside] [--json]
  node ci/verify.mjs runner up --site <origin> --cookie-file <file> [same options]
  node ci/verify.mjs runner down <runner-id> [--cookie-file <file>] [--json]
  node ci/verify.mjs runner list [--json]

up pairs a computer named verify-<id> (or verify-<word>) in a private HOME under the run's scratch folder and prints
its runner id once Legan shows it online. Without --install it pairs the repo's runner and starts it with no
supervisor. --install runs the one-line installer the Add computer dialog shows, in that HOME, with no user service
manager in reach (Linux only), then renames the computer to verify-<id>. The agent is the stand-in
(ci/acceptance/agent.mjs): prompts with a [stand-in:<marker>] tag do what the marker says, and --stand-in slow or
wait-once sets what an untagged prompt does. --stand-in real sends untagged prompts to the claude on PATH and keeps
your own HOME for the runner and its agents, so Claude Code is signed in as you are; only the runner's state lives in
the private folder (LEGAN_HOME), and tagged prompts still go to the stand-in. Every real start runs with --model haiku,
logged beside the model the app asked for; --model sets another. It does not combine with --install. up refuses while the account has another computer
online, unless --alongside.
down stops every process whose command or environment points at the home, uninstalls, deletes the computer on the
server, removes the home, then proves it: no process, no home, no computer with that name. ops runners sweep treats
these homes the same way.`

export async function run(argv, io) {
  let parsed
  try {
    parsed = parseArgs({
      args: argv, allowPositionals: true,
      options: {
        'stand-in': { type: 'string' }, model: { type: 'string' }, install: { type: 'boolean' }, name: { type: 'string' }, alongside: { type: 'boolean' },
        site: { type: 'string' }, 'cookie-file': { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean' },
      },
    })
  } catch (error) {
    io.err(`${error.message}\n\n${USAGE}`)
    return 2
  }
  const { values, positionals: [action, id, ...extra] } = parsed
  if (values.help) {
    io.out(USAGE)
    return 0
  }
  const show = (value, line) => io.out(values.json ? JSON.stringify(value) : line)
  const say = line => !values.json && io.out(line)
  const cookieFile = values['cookie-file'] ? resolve(io.cwd, values['cookie-file']) : null
  if (extra.length) {
    io.err(USAGE)
    return 2
  }
  if (action === 'up') {
    if (values['stand-in'] && !STAND_INS.includes(values['stand-in'])) {
      io.err(`--stand-in is one of ${STAND_INS.join(', ')}`)
      return 2
    }
    if (values.model && !/^[a-z0-9][a-z0-9._:-]{0,63}$/i.test(values.model)) {
      io.err(`--model "${values.model}" is not a model name`)
      return 2
    }
    if (values.name && !/^[a-z0-9][a-z0-9-]{0,30}$/.test(values.name)) {
      io.err('--name takes lowercase letters, digits and dashes')
      return 2
    }
    let t
    try {
      t = resolveTarget({ run: values.site ? null : id, site: values.site, cookieFile })
      if (values.site && id) throw new Error('name a run or --site, not both')
    } catch (error) {
      io.err(error.message)
      return 2
    }
    try {
      const up = await runnerUp({ target: t, standIn: values['stand-in'] ?? null, model: values.model ?? null, install: Boolean(values.install), name: values.name, alongside: Boolean(values.alongside), cookieFile, say })
      if (up.refused) {
        io.err(up.refused)
        return 1
      }
      if (t.run) proof(t.run, `- runner ${up.id} up as ${up.name}${up.install ? ' through the installer' : ''}${up.model ? `, real Claude Code capped at --model ${up.model}` : ''}, computer ${up.machineId}`)
      show({ runner: up.id, name: up.name, machineId: up.machineId, home: up.home, agents: up.agents }, `runner ${up.id} is online as ${up.name} (${up.machineId}), agents: ${up.agents.join(', ') || 'none'}\nhome: ${up.home}\nnext: node ci/verify.mjs runner down ${up.id}`)
      return 0
    } catch (error) {
      io.err(`runner up failed: ${error.message}${error.runner ? `\nclean up with: node ci/verify.mjs runner down ${error.runner}` : ''}`)
      return 1
    }
  }
  if (action === 'down' && id) {
    try {
      const down = await runnerDown(id, { cookieFile, say })
      for (const c of down.checks) say(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.detail ? ` (${c.detail})` : ''}`)
      if (down.run) proof(down.run, `- runner ${id} down: ${down.checks.map(c => `${c.ok ? 'ok' : 'FAIL'} ${c.name}`).join('; ')}`)
      show(down, down.ok ? `runner ${id} (${down.name}) is gone` : `runner ${id} (${down.name}) left something behind`)
      return down.ok ? 0 : 1
    } catch (error) {
      io.err(error.message)
      return error.message.startsWith('no runner') ? 2 : 1
    }
  }
  if (action === 'list' && !id) {
    const runners = knownRunners()
    show(runners.map(r => ({ id: r.id, name: r.name, alive: r.alive, site: r.site, run: r.run, install: r.install, machineId: r.machineId })), runners.length ? runners.map(r => `${r.id}  ${r.alive ? 'alive' : 'dead '}  ${r.name}  ${r.run ?? r.site}${r.install ? '  installed' : ''}`).join('\n') : 'no throwaway runners on this machine')
    return 0
  }
  io.err(USAGE)
  return 2
}
