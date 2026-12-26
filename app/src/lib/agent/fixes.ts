import type { AgentId, ThisComputer } from '../../../../shared/index.ts'
import { AGENTS, agentOf } from './computer.ts'
import { olderThan, oldestOf } from './minimum.ts'

type AgentStep = { title: string; text: string; command?: string }

type AgentProblem = { title: string; text: string; needs?: string; steps: AgentStep[] }

export const AGENT_STATE: Record<string, { label: string; tone: string }> = {
  ready: { label: 'Ready', tone: 'review' },
  missing: { label: 'Not found', tone: 'error' },
  outdated: { label: 'Update needed', tone: 'pending' },
  sandbox: { label: 'Can’t write files', tone: 'error' },
  signed_out: { label: 'Not signed in', tone: 'error' },
  unknown: { label: 'Not checked', tone: 'neutral' },
}

export const leganCommand = (args: string, os = ''): string => /^windows\b/i.test(os)
  ? `& "$env:USERPROFILE\\.legan\\bin\\legan.cmd" ${args}`
  : `~/.legan/bin/legan ${args}`

const BWRAP_PROFILE = `sudo tee /etc/apparmor.d/bwrap > /dev/null <<'EOF'
abi <abi/4.0>,
include <tunables/global>
profile bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
}
EOF
sudo systemctl reload apparmor`

export function agentIssue(c: Partial<Pick<ThisComputer, 'agents' | 'os'>>, id: AgentId): AgentProblem | null {
  const a = AGENTS[id]
  const st = agentOf(c, id)
  const check: AgentStep = { title: 'Check again', text: `Legan tests ${a.label} again. Legan can use it once it works.` }
  if (st.state === 'missing') return {
    title: `${a.label} not found`,
    text: `The Legan worker is running, but it can’t find ${a.label} on this computer.`,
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
    steps: [{ title: `Update ${a.label}`, text: 'Run this in Terminal.', command: a.install + '@latest' }, check],
  }
  if (st.state === 'sandbox') return {
    title: `${a.label} can’t write files on this computer`,
    text: `${a.label} saves files from inside a bubblewrap sandbox, and the sandbox can’t start here: bubblewrap isn’t installed, and Ubuntu restricts the user namespaces it needs. Legan never runs ${a.label} without its sandbox.`,
    steps: [
      { title: 'Install bubblewrap', text: `${a.label} uses this small tool to build its sandbox.`, command: 'sudo apt install bubblewrap' },
      { title: 'Allow bubblewrap in AppArmor', text: 'Ubuntu’s AppArmor stops apps from creating user namespaces. This lets bubblewrap do it and nothing else.', command: BWRAP_PROFILE },
      check,
    ],
  }
  return null
}

const INSTALL_SINCE = '0.2.39'

export const addRepository = ({ os, runnerVersion }: { os?: string | undefined; runnerVersion?: string | null | undefined } = {}): string =>
  leganCommand(`repo add . ${runnerVersion && !olderThan(runnerVersion, INSTALL_SINCE) ? '--install' : '--online-check'} "npm ci" --check "npm test"`, os)
