// State changes for personal setup. Pages call these; the store keeps the result for the session.
import { getState, update } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { STEPS, demoComputer, emptyComputer, suggestedGuidelines } from './data.js'

export { STEPS }

export const FIRM_TYPES = [
  { id: 'consulting', label: 'Consulting firm', description: 'Research, market studies and client decks', icon: 'insights' },
  { id: 'law', label: 'Law firm', description: 'Legal memos, contracts and due diligence', icon: 'shield' },
  { id: 'investment', label: 'Investment firm', description: 'Investment memos and deal decks', icon: 'finance' },
  { id: 'strategy', label: 'Corporate strategy', description: 'Strategic plans and board papers', icon: 'initiatives' },
  { id: 'chairman', label: 'Chairman’s office', description: 'Briefings, letters and meeting minutes', icon: 'person' },
  { id: 'family', label: 'Family office', description: 'Portfolio reports and family letters', icon: 'people' },
]
export const firmLabel = id => FIRM_TYPES.find(f => f.id === id)?.label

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
export const modelOf = (c, id = c.agent) => AGENTS[id].models.find(m => m.value === c.models?.[id]) ?? AGENTS[id].models[0]
export const modelLabel = c => modelOf(c).label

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

export const DOC_TYPES = [
  { id: 'legal-memo', label: 'Legal memo', format: 'docx' },
  { id: 'contract', label: 'Contract', format: 'docx' },
  { id: 'official-letter', label: 'Official letter', format: 'docx' },
  { id: 'minutes', label: 'Meeting minutes', format: 'docx' },
  { id: 'investment-memo', label: 'Investment memo', format: 'docx' },
  { id: 'report', label: 'Research report', format: 'docx' },
  { id: 'board-deck', label: 'Board deck', format: 'pptx' },
  { id: 'proposal-deck', label: 'Client proposal', format: 'pptx' },
  { id: 'research-deck', label: 'Research deck', format: 'pptx' },
]
export const docTypeLabel = id => id === 'all' ? 'All documents' : DOC_TYPES.find(t => t.id === id)?.label ?? id

// Suggestions for the first project and task, by type of firm.
export const STARTERS = {
  consulting: { project: 'Chiến lược gia nhập thị trường Đông Nam Á', task: 'Tóm tắt quy mô thị trường bán lẻ điện máy Việt Nam 2026 thành 10 slide' },
  law: { project: 'Thẩm định pháp lý Dự án Sunrise', task: 'Rà soát hợp đồng thuê văn phòng và liệt kê các điều khoản bất lợi cho bên thuê' },
  investment: { project: 'Đánh giá khoản đầu tư Công ty An Phát', task: 'Soạn tờ trình đầu tư từ báo cáo tài chính 2024 đến 2026 trong thư mục dự án' },
  strategy: { project: 'Kế hoạch chiến lược 2027 đến 2029', task: 'Tổng hợp kết quả kinh doanh 9 tháng và đề xuất 3 ưu tiên chiến lược' },
  chairman: { project: 'Họp HĐQT quý IV', task: 'Chuẩn bị bộ tài liệu họp HĐQT quý IV từ báo cáo của các khối' },
  family: { project: 'Báo cáo danh mục gia đình 2026', task: 'Lập báo cáo hiệu quả danh mục năm 2026 kèm thư gửi các thành viên' },
}

const setSetup = fn => update(s => ({ betaSetup: { ...s.betaSetup, ...fn(s.betaSetup) } }))
export const setProfile = changes => setSetup(b => ({ profile: { ...b.profile, ...changes } }))
export const setComputer = changes => setSetup(b => ({ computer: { ...b.computer, ...changes } }))
export const computerOf = () => getState().betaSetup.computer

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

/* ---------- Templates ---------- */

const setTemplates = fn => update(s => ({ setupTemplates: { ...s.setupTemplates, ...fn(s.setupTemplates) } }))

export function setDefault(type, id) {
  setTemplates(t => ({ defaults: { ...t.defaults, [type]: id } }))
}

export const MAX_MB = 20
export function validateTemplate(file) {
  if (!file) return 'Choose a .docx or .pptx file.'
  const ext = file.name.split('.').pop().toLowerCase()
  if (!['docx', 'pptx'].includes(ext)) return `${file.name} is not a Word or PowerPoint file. Upload a .docx or .pptx template.`
  if (file.size > MAX_MB * 1024 * 1024) return `${file.name} is larger than ${MAX_MB} MB.`
  if (file.size === 0) return `${file.name} is empty.`
  return ''
}

const sizeLabel = bytes => bytes >= 1024 * 1024 ? (bytes / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB'

export function addTemplate({ file, name, type, makeDefault }) {
  const format = file.name.split('.').pop().toLowerCase()
  const id = 'tpl-' + Math.random().toString(36).slice(2, 8)
  const deck = format === 'pptx'
  const t = {
    id, name, file: file.name, format, type, size: sizeLabel(file.size), uploaded: 'Just now',
    font: deck ? 'Arial' : 'Times New Roman', fontSize: deck ? 'Titles 24 pt' : '13 pt',
    layout: deck ? '16:9, 12 column grid' : 'A4, margins 20, 20, 30, 15 mm', header: deck ? 'Action titles' : 'Firm letterhead',
    sections: deck ? ['Trang bìa', 'Nội dung', 'Phụ lục'] : ['Tiêu đề', 'Nội dung', 'Kết luận'],
    ...(deck ? { slides: 10, colors: ['#1F2A37', '#288164', '#B9BBBE'] } : {}),
  }
  setTemplates(s => ({ items: [t, ...s.items], defaults: makeDefault ? { ...s.defaults, [type]: id } : s.defaults }))
  return t
}

export function removeTemplate(id) {
  setTemplates(s => {
    const items = s.items.filter(t => t.id !== id)
    const fallback = fmt => items.find(t => t.builtIn && t.format === fmt)?.id
    const defaults = Object.fromEntries(Object.entries(s.defaults).map(([type, tid]) =>
      [type, tid === id ? fallback(DOC_TYPES.find(d => d.id === type).format) : tid]))
    return { items, defaults }
  })
}

export const renameTemplate = (id, name) => setTemplates(s => ({ items: s.items.map(t => t.id === id ? { ...t, name } : t) }))

/* ---------- Guidelines ---------- */

export function saveGuideline(id, changes) {
  update(s => ({ setupGuidelines: s.setupGuidelines.map(g => g.id === id ? { ...g, ...changes, updated: 'Just now' } : g) }))
}
export function addGuideline({ title, scope, body }) {
  const g = { id: 'g-' + Math.random().toString(36).slice(2, 8), title, scope, body, enabled: true, updated: 'Just now', examples: [] }
  update(s => ({ setupGuidelines: [...s.setupGuidelines, g] }))
  return g
}
export const removeGuideline = id => update(s => ({ setupGuidelines: s.setupGuidelines.filter(g => g.id !== id) }))
export function addSuggestedGuidelines() {
  update(s => ({ setupGuidelines: [...suggestedGuidelines().filter(g => !s.setupGuidelines.some(x => x.id === g.id)), ...s.setupGuidelines] }))
}

/* ---------- Onboarding ---------- */

const setOnboarding = fn => setSetup(b => ({ onboarding: { ...b.onboarding, ...fn(b.onboarding) } }))

export function goStep(step) { setOnboarding(() => ({ step })) }

// Reopen a skipped step from the summary. Finishing it returns to the summary.
export function reopenStep(step) { setOnboarding(() => ({ step, finished: false })) }

// Move on to the next step that is neither done nor skipped. With none left, the guide is finished.
export function completeStep(step, { skipped = false, ...extra } = {}) {
  setOnboarding(o => {
    const done = skipped ? o.done.filter(s => s !== step) : [...new Set([...o.done, step])]
    const skips = skipped ? [...new Set([...o.skipped, step])] : o.skipped.filter(s => s !== step)
    const next = STEPS.slice(STEPS.indexOf(step) + 1).find(s => !done.includes(s) && !skips.includes(s))
    return { ...extra, done, skipped: skips, step: next || step, finished: !next }
  })
}

export function restartOnboarding() {
  setOnboarding(() => ({ step: 'welcome', done: [], skipped: [], finished: false }))
}

// The first project joins the beta projects. Saving the step again after Back renames it instead of adding another.
export function saveFirstProject(name, description) {
  const s = getState()
  const id = s.betaSetup.onboarding.project
  if (s.betaProjects.some(p => p.id === id)) {
    update(st => ({ betaProjects: st.betaProjects.map(p => p.id === id ? { ...p, name, description } : p) }))
    completeStep('project', { project: id })
  } else {
    completeStep('project', { project: actions.createProject({ name, description }) })
  }
}

// The first line of the brief becomes the task title and the rest its request.
// Legan starts right away on a connected computer. Otherwise the task waits for one.
export function handOverFirstTask(text, project) {
  const [title, ...rest] = text.split('\n')
  const online = getState().betaSetup.computer.status === 'online'
  const task = actions.createTask({ title: title.trim(), request: rest.join('\n').trim(), project: project || null, start: online })
  completeStep('task', { task, skipped: false })
}
