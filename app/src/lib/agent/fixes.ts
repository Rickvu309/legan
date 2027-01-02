import type { AgentId, Computer, ThisComputer } from '../../../../shared/index.ts'
import { AGENTS, AGENT_IDS, agentOf, can, isWindows } from './computer.ts'
import { olderThan, oldestOf } from './minimum.ts'

type AgentStep = { title: string; text: string; command?: string }

type AgentProblem = { title: string; text: string; needs?: string; there?: string; steps: AgentStep[] }

export const AGENT_STATE: Record<string, { label: string; tone: string }> = {
  ready: { label: 'Ready', tone: 'review' },
  missing: { label: 'Not found', tone: 'error' },
  outdated: { label: 'Update needed', tone: 'pending' },
  sandbox: { label: 'Can’t write files', tone: 'error' },
  signed_out: { label: 'Not signed in', tone: 'error' },
  unknown: { label: 'Not checked', tone: 'neutral' },
  not_on_mac: { label: 'Linux only', tone: 'neutral' },
  not_on_windows: { label: 'Linux only', tone: 'neutral' },
  not_ready: { label: 'Not ready', tone: 'pending' },
}

export const leganCommand = (args: string, os = ''): string => /^windows\b/i.test(os)
  ? `& "$env:USERPROFILE\\.legan\\bin\\legan.cmd" ${args}`
  : `~/.legan/bin/legan ${args}`

const UBUNTU_RULE = '/etc/apparmor.d/bwrap-userns-restrict'
const RULE_OFF = '/etc/apparmor.d/disable/bwrap-userns-restrict'

const LOAD_UBUNTU_RULE = `sudo install -m 0644 /usr/share/apparmor/extra-profiles/bwrap-userns-restrict ${UBUNTU_RULE}
sudo rm -f ${RULE_OFF}
sudo apparmor_parser -r ${UBUNTU_RULE}`

const BWRAP_PROFILE = `if [ -e ${UBUNTU_RULE} ]; then
  sudo ln -sf ${UBUNTU_RULE} /etc/apparmor.d/disable/
  sudo apparmor_parser -R ${UBUNTU_RULE}
fi
sudo tee /etc/apparmor.d/bwrap > /dev/null <<'EOF'
abi <abi/4.0>,
include <tunables/global>
profile bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
}
EOF
sudo systemctl reload apparmor`

type Os = string | null | undefined

const isMac = (os: Os): boolean => /^mac/i.test(os ?? '')
const isUbuntu = (os: Os): boolean => /^ubuntu\b/i.test(os ?? '')
const isDebian = (os: Os): boolean => /^debian\b/i.test(os ?? '')

const buildSteps = (os: Os): AgentStep[] => {
  const title = 'Install bubblewrap and socat'
  const text = 'The safety sandbox is made with these two small tools.'
  const install: AgentStep = isUbuntu(os) || isDebian(os)
    ? { title, text: `${text} Run this on that computer.`, command: 'sudo apt install bubblewrap socat' }
    : { title, text: `${text} Install them on that computer with your system’s package manager.` }
  return isUbuntu(os) ? [
    install,
    { title: 'Allow bubblewrap in AppArmor', text: 'Ubuntu’s AppArmor stops apps from creating user namespaces. This lets bubblewrap, and the commands it starts, create them.', command: BWRAP_PROFILE },
  ] : [install]
}

function agentSandboxSteps(os: Os, id: AgentId): AgentStep[] {
  const { label } = AGENTS[id]
  if (isMac(os)) return []
  if (isUbuntu(os)) return [
    { title: 'Install bubblewrap and Ubuntu’s rules', text: `${label} uses bubblewrap, a small tool, to build its sandbox. The second package holds Ubuntu’s own rule for it.`, command: 'sudo apt install bubblewrap apparmor-profiles' },
    { title: 'Load Ubuntu’s rule for bubblewrap', text: 'Ubuntu’s AppArmor stops apps from creating user namespaces. Its own rule lets bubblewrap create them for a sandbox.', command: LOAD_UBUNTU_RULE },
  ]
  const [title, text] = ['Install bubblewrap', `${label} uses this small tool to build its sandbox.`]
  return [isDebian(os) ? { title, text, command: 'sudo apt install bubblewrap' } : { title, text: `${text} Install it with your system’s package manager.` }]
}

const needsCommands = (id: string) => can(id, 'builds') && !can(id, 'buildsWithoutCommands')

const sandboxStopped = (id: AgentId, os: Os): string =>
  `${AGENTS[id].label} can’t start its safety sandbox on that computer.${needsCommands(id) ? '' : ` To see what is missing, run ${leganCommand('status', os ?? '')} there.`}`

export const sandboxRepair = (computer: Computer, agent?: AgentId): boolean =>
  !!computer.lastSeenAt && !isWindows(computer) && (computer.commands !== false || !!computer.repos) &&
  computer.agents.some(({ id, problem }) => (!agent || id === agent) && problem === 'sandbox' && needsCommands(id))

export function sandboxSteps({ os, commands }: { os: Os; commands?: boolean | null | undefined }, codexOnly = false): AgentStep[] {
  if (!codexOnly) return buildSteps(os)
  return isUbuntu(os) && commands === true ? [] : AGENT_IDS.filter(needsCommands).flatMap(id => agentSandboxSteps(os, id))
}

const sandboxText = (os: Os, label: string): string => {
  const why = isUbuntu(os) ? ': bubblewrap isn’t installed, and Ubuntu restricts the user namespaces it needs' : ''
  return `${label} saves files from inside a ${isMac(os) ? '' : 'bubblewrap '}sandbox, and the sandbox can’t start here${why}. Legan never runs ${label} without its sandbox.`
}

export function agentIssue(c: Partial<Pick<ThisComputer, 'agents' | 'os'>>, id: AgentId): AgentProblem | null {
  const a = AGENTS[id]
  const st = agentOf(c, id)
  const check: AgentStep = { title: 'Check again', text: `Legan tests ${a.label} again. Legan can use it once it works.` }
  if (st.state === 'missing') return {
    title: `${a.label} not found`,
    text: `The Legan runner works, but it can’t find ${a.label} on this computer.`,
    steps: [
      { title: `Install ${a.label}`, text: 'Run this in Terminal.', command: a.install },
      { title: 'Sign in once', text: `Run ${a.command} and follow the steps. Legan uses your own plan.` },
      check,
    ],
  }
  const oldest = oldestOf(id, c.os ?? null)
  if (st.state === 'outdated') return {
    title: `${a.label} ${st.version} is too old`,
    text: `Legan needs ${a.label} ${oldest} or newer.`,
    needs: oldest,
    steps: [{ title: `Update ${a.label}`, text: 'Run this in Terminal.', command: a.update }, check],
  }
  if (st.state === 'sandbox') return {
    title: `${a.sandboxTitle} on this computer`,
    text: sandboxText(c.os, a.label),
    there: sandboxStopped(id, c.os),
    steps: [...agentSandboxSteps(c.os, id), check],
  }
  return null
}

const INSTALL_SINCE = '0.2.39'
const FINDS_SINCE = '0.2.283'

const since = (version: string | null | undefined, min: string): boolean => !!version && !olderThan(version, min)

export const findsCommands = (runnerVersion: string | null | undefined): boolean => since(runnerVersion, FINDS_SINCE)

export const addingNote = (runnerVersion: string | null | undefined): string => findsCommands(runnerVersion)
  ? 'Legan takes the install command from your lockfile and the checks from package.json, where there are any. To choose your own, add --install or --check.'
  : 'Put your own commands in it. A build starts from a clean copy, so npm ci installs the packages first.'

export const addRepository = ({ os, runnerVersion }: { os?: string | undefined; runnerVersion?: string | null | undefined } = {}): string =>
  leganCommand(findsCommands(runnerVersion) ? 'repo add .' : `repo add . ${since(runnerVersion, INSTALL_SINCE) ? '--install' : '--online-check'} "npm ci" --check "npm test"`, os)
