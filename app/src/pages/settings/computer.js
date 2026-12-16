// This computer: the Legan worker that runs agent sessions with Claude Code or Codex, the agents it found, whether each is
// enabled and the model it runs. state.computer keeps it for the session; computerLive.js takes it from the worker on the dev server.
// The models are the worker's allowlist (MODELS in app/worker/legan-worker.mjs). The worker refuses any other.
import { getState, update } from '../../lib/store.js'
import { demoComputer, emptyComputer } from './data.js'

export const AGENTS = {
  claude: {
    label: 'Claude Code', version: '2.1.4', min: '2.0', install: 'npm install -g @anthropic-ai/claude-code', command: 'claude',
    models: [
      { value: 'opus', label: 'Claude Opus', description: 'Best for drafting and review' },
      { value: 'sonnet', label: 'Claude Sonnet', description: 'Faster, uses less of your plan' },
      { value: 'haiku', label: 'Claude Haiku', description: 'Quick lookups and summaries' },
    ],
  },
  codex: {
    label: 'Codex', version: '0.71.0', min: '0.60', install: 'npm install -g @openai/codex', command: 'codex',
    models: [
      { value: 'gpt-5-codex', label: 'GPT-5 Codex', description: 'Best for drafting and review' },
      { value: 'gpt-5-codex-mini', label: 'GPT-5 Codex mini', description: 'Faster, uses less of your plan' },
    ],
  },
}
export const AGENT_IDS = ['claude', 'codex']
export const agentOf = (c, id) => c.agents?.[id] ?? { version: null, state: 'unknown' }
// The model the agent's next run uses: the person's choice, else what the worker runs when none is chosen.
// A default the settings don't offer shows as itself, and an unknown one as the agent's own default.
export function modelOf(c, id) {
  const value = c.models?.[id] ?? agentOf(c, id).model
  return AGENTS[id].models.find(m => m.value === value)
    ?? { value: value ?? 'default', label: value ?? `${AGENTS[id].label} default`, description: 'Used until you pick one' }
}

export const AGENT_STATE = {
  ready: { label: 'Ready', tone: 'review' },
  missing: { label: 'Not found', tone: 'error' },
  outdated: { label: 'Update needed', tone: 'pending' },
  sandbox: { label: 'Can’t write files', tone: 'error' },
  unknown: { label: 'Not checked', tone: 'neutral' },
}

// Agents that are installed on an online computer but can't run tasks.
export const agentIssues = c => c.status === 'online' ? AGENT_IDS.filter(id => agentOf(c, id).state !== 'ready') : []
// 'error' is a display state: the worker is online but the default agent can't run tasks.
export const computerStatus = c => c.status === 'online' && agentOf(c, c.agent).state !== 'ready' ? 'error' : c.status

const BWRAP_PROFILE = `sudo tee /etc/apparmor.d/bwrap > /dev/null <<'EOF'
abi <abi/4.0>,
include <tunables/global>
profile bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
}
EOF
sudo systemctl reload apparmor`

// What went wrong with an agent and the steps to fix it. Never offer to run an agent without its sandbox.
export function agentIssue(c, id) {
  const a = AGENTS[id]
  const st = agentOf(c, id)
  const check = { title: 'Check again', text: `Legan tests ${a.label} again. Sessions can use it once it works.` }
  if (st.state === 'missing') return {
    title: `${a.label} not found`,
    text: `The Legan worker is running, but it can’t find ${a.label} on this computer.`,
    steps: [
      { title: `Install ${a.label}`, text: 'Run this in Terminal.', command: a.install },
      { title: 'Sign in once', text: `Run ${a.command} and follow the steps. Legan uses your own plan.` },
      check,
    ],
  }
  if (st.state === 'outdated') return {
    title: `${a.label} ${st.version} is too old`,
    text: `Legan needs ${a.label} ${a.min} or newer.`,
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

export const setComputer = changes => update(s => ({ computer: { ...s.computer, ...changes } }))
export const computerOf = () => getState().computer

const readyAgents = () => Object.fromEntries(AGENT_IDS.map(id => [id, { version: AGENTS[id].version, state: 'ready' }]))
const keep = c => ({ agent: c.agent, models: c.models, enabled: c.enabled, local: c.local })

export const isEnabled = (c, id) => c.enabled?.[id] !== false
export const setEnabled = (id, on) => {
  const c = computerOf()
  const enabled = { ...c.enabled, [id]: on }
  // The default stays on an enabled agent when there is one.
  const agent = !on && c.agent === id ? AGENT_IDS.find(o => o !== id && enabled[o] !== false) ?? c.agent : c.agent
  setComputer({ enabled, agent })
}
// "Use Claude Code instead": the other agent becomes the default and this one is turned off until it works.
export function switchTo(id, other) {
  setComputer({ agent: other, enabled: { ...computerOf().enabled, [id]: false, [other]: true } })
}

// What a new agent session runs: the agent asked for, else the default, else any enabled agent that is ready.
// null when none can run. model is undefined when the worker's default applies.
export function agentChoice(c, requested) {
  const usable = id => id && AGENTS[id] && isEnabled(c, id) && agentOf(c, id).state === 'ready'
  const agent = [requested, c.agent, ...AGENT_IDS].find(usable)
  if (!agent) return null
  const model = c.models?.[agent]
  return { agent, model: AGENTS[agent].models.some(m => m.value === model) ? model : undefined }
}

// Copied from merge/settings so sessions follow This computer; that branch owns it.
export const isEnabled = (c, id) => c.enabled?.[id] !== false

// What a new agent session runs: the agent asked for, else the default, else any enabled agent that is ready.
// null when none can run. model is undefined when the worker's default applies.
export function agentChoice(c, requested) {
  const usable = id => id && AGENTS[id] && isEnabled(c, id) && agentOf(c, id).state === 'ready'
  const agent = [requested, c.agent, ...AGENT_IDS].find(usable)
  if (!agent) return null
  const model = c.models?.[agent]
  return { agent, model: AGENTS[agent].models.some(m => m.value === model) ? model : undefined }
}

export const setDefaultAgent = agent => setComputer({ agent })
export const setModel = (id, value) => setComputer({ models: { ...computerOf().models, [id]: value } })

// The demo fix always works: the worker finds the agent installed, updated and able to write.
export function checkAgent(id) {
  const c = computerOf()
  setComputer({ agents: { ...c.agents, [id]: { version: AGENTS[id].version, state: 'ready' } } })
}

// Stories jump straight to a state so every screen can be reviewed.
export function demoState(state) {
  const c = computerOf()
  const base = demoComputer()
  const named = c.name ? {} : { name: base.name, os: base.os, worker: base.worker }
  const online = { ...named, status: 'online' }
  const ready = readyAgents()
  switch (state) {
    case 'not_connected': return setComputer({ ...emptyComputer(), ...keep(c) })
    case 'online': return setComputer({ ...online, agents: ready })
    case 'cli_missing': return setComputer({ ...online, agents: { claude: { version: null, state: 'missing' }, codex: { version: null, state: 'missing' } } })
    case 'version_old': return setComputer({ ...online, agents: { ...ready, claude: { version: '1.0.88', state: 'outdated' } } })
    case 'codex_sandbox': return setComputer({
      ...online, name: 'Quân’s ThinkPad', os: 'Ubuntu 24.04', worker: base.worker,
      agents: { ...ready, codex: { version: AGENTS.codex.version, state: 'sandbox' } },
    })
  }
}
