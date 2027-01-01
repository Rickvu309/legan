import { runProgram } from './run.mjs'

export const WORKFLOW = 'deploy.yml'
const SWITCH = 'LEGAN_AUTO_DEPLOY'
const START = `gh workflow run ${WORKFLOW} --ref main -f component=product`
const QUEUE = `https://github.com/Rickvu309/legan/actions/workflows/${WORKFLOW}`

const BY_HAND = [
  'GitHub releases main itself, one release at a time. A command from a computer can run into a release that GitHub has started.',
  `To release now: node ci/ops.mjs deploy, with no options. To go back: ${START} -f operation=rollback -f commit=<full sha>`,
  `For work by hand: gh variable set ${SWITCH} --body off, wait until ${QUEUE} shows no run in progress, then this again. After it: gh variable set ${SWITCH} --body on`,
]

export async function handOver(command, argv, io) {
  if (io.env.LEGAN_PREBUILT) return null
  const gh = (...args) => runProgram('gh', args, { cwd: io.cwd, env: io.env, timeout: 30_000 })
  const [set, going] = await Promise.all([
    gh('api', `repos/{owner}/{repo}/actions/variables/${SWITCH}`, '--jq', '.value'),
    gh('run', 'list', '--workflow', WORKFLOW, '--status', 'in_progress', '--limit', '1', '--json', 'url', '--jq', '.[].url'),
  ])
  if (set.code !== 0 || going.code !== 0) {
    io.err(`note    GitHub did not say whether it is releasing now. Look at ${QUEUE} before you go on`)
    return null
  }
  const isOn = set.stdout.trim() === 'on'
  if (!isOn && !going.stdout.trim()) return null
  if (isOn && command === 'deploy' && !argv.length) {
    const started = await gh('workflow', 'run', WORKFLOW, '--ref', 'main', '-f', 'component=product', '-f', 'operation=release')
    io.out(started.code === 0
      ? `Asked GitHub to release the newest green commit of main. Nothing runs from this computer. Follow it: ${QUEUE}`
      : `refuse  GitHub did not take the request. Start it by hand: ${START} -f operation=release`)
    return started.code === 0 ? 0 : 1
  }
  io.out(`refuse  ${isOn ? `${SWITCH} is on` : `a release runs on GitHub: ${going.stdout.trim()}`}`)
  for (const line of isOn ? BY_HAND : ['Nothing was changed. Wait until it ends, then this again.']) io.out(line)
  return 1
}
