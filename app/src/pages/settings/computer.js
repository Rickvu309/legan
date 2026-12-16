// This computer: the Legan worker that runs agent sessions with Claude Code or Codex, the agents it found and the model
// each one runs. state.computer keeps it for the session; computerLive.js takes it from the worker on the dev server.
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
  const check = { title: 'Check again', text: `Legan tests ${a.label} and starts the tasks that were waiting.` }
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
    text: `${a.label} keeps its changes inside the task folder with a sandbox. Ubuntu blocks that sandbox here, so ${a.label} can’t save files. Legan never runs ${a.label} without it.`,
    steps: [
      { title: 'Install bubblewrap', text: `${a.label} uses this small tool to build its sandbox.`, command: 'sudo apt install bubblewrap' },
      { title: 'Allow bubblewrap in AppArmor', text: 'Ubuntu’s AppArmor stops apps from creating sandboxes. This lets bubblewrap do it and nothing else.', command: BWRAP_PROFILE },
      check,
    ],
  }
  return null
}

export const setComputer = changes => update(s => ({ computer: { ...s.computer, ...changes } }))
export const computerOf = () => getState().computer

/* ---------- Computer ---------- */

const CODES = ['HN4K-7291', 'QX2P-5038', 'LM8D-1647', 'TR3V-9902']
let codeIndex = 0

// The demo worker "arrives" a few seconds after pairing starts. Stories that capture the waiting state turn it off.
export const demo = { autoArrive: true, arrivalMs: 4000 }

export function startPairing() {
  const code = CODES[codeIndex++ % CODES.length]
  setComputer({ status: 'pairing', pairingCode: code })
  return code
}

export function cancelPairing() {
  const c = computerOf()
  setComputer({ status: c.name ? 'offline' : 'not_connected', pairingCode: null })
}

const readyAgents = () => Object.fromEntries(AGENT_IDS.map(id => [id, { version: AGENTS[id].version, state: 'ready' }]))

export function completePairing() {
  const c = computerOf()
  if (c.status !== 'pairing') return
  const base = demoComputer()
  setComputer({
    status: 'online', pairingCode: null,
    name: c.name || base.name, os: c.os || base.os, worker: base.worker, agents: readyAgents(),
    lastSeenAt: '2026-12-16T09:42:00', connectedAt: 'Dec 16, 2026',
  })
}

// local: the computer came from the worker on this dev server (see live.js). It stays so demo states aren't replaced.
const keep = c => ({ agent: c.agent, models: c.models, folder: c.folder, permissions: c.permissions, local: c.local })

export function disconnectComputer() {
  setComputer({ ...emptyComputer(), ...keep(computerOf()) })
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

// Demo controls jump straight to a state so every screen can be reviewed.
export function demoState(state) {
  const c = computerOf()
  const base = demoComputer()
  const named = c.name ? {} : { name: base.name, os: base.os, worker: base.worker, connectedAt: base.connectedAt }
  const online = { ...named, status: 'online', pairingCode: null, lastSeenAt: '2026-12-16T09:42:00' }
  const ready = readyAgents()
  switch (state) {
    case 'not_connected': return setComputer({ ...emptyComputer(), ...keep(c) })
    case 'pairing': return startPairing()
    case 'online': return setComputer({ ...online, agents: ready })
    case 'offline': return setComputer({ ...named, status: 'offline', pairingCode: null, agents: ready, lastSeenAt: '2026-12-16T07:42:00' })
    case 'cli_missing': return setComputer({ ...online, agents: { claude: { version: null, state: 'missing' }, codex: { version: null, state: 'missing' } } })
    case 'version_old': return setComputer({ ...online, agents: { ...ready, claude: { version: '1.0.88', state: 'outdated' } } })
    case 'codex_sandbox': return setComputer({
      ...online, name: 'Quân’s ThinkPad', os: 'Ubuntu 24.04', worker: base.worker, connectedAt: c.connectedAt || base.connectedAt,
      agents: { ...ready, codex: { version: AGENTS.codex.version, state: 'sandbox' } },
    })
  }
}
export function demoStateOf(c) {
  if (c.status !== 'online') return c.status
  const st = id => agentOf(c, id).state
  if (st('codex') === 'sandbox') return 'codex_sandbox'
  if (st('claude') === 'outdated') return 'version_old'
  if (agentIssues(c).length) return 'cli_missing'
  return 'online'
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function seenLabel(iso) {
  if (!iso) return 'never'
  const [d, t] = iso.split('T')
  const [, m, day] = d.split('-').map(Number)
  const today = d === '2026-12-16'
  return (today ? 'today' : `${MONTHS[m - 1]} ${day}`) + ' at ' + t.slice(0, 5)
}
