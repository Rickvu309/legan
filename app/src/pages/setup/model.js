// State changes for personal setup. Pages call these; the store keeps the result for the session.
import { getState, update } from '../../lib/store.js'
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
    label: 'Codex CLI', version: '0.71.0', min: '0.60', install: 'npm install -g @openai/codex', command: 'codex',
    models: [
      { value: 'gpt-5-codex', label: 'GPT-5 Codex', description: 'Best for drafting and review' },
      { value: 'gpt-5-codex-mini', label: 'GPT-5 Codex mini', description: 'Faster, uses less of your plan' },
    ],
  },
}
export const modelLabel = c => AGENTS[c.agent]?.models.find(m => m.value === c.model)?.label ?? c.model

export const ERRORS = {
  cli_missing: agent => ({
    title: `${AGENTS[agent].label} not found`,
    text: `Legan worker is running, but it could not find ${AGENTS[agent].label} on this computer. Install it, then check again.`,
    command: AGENTS[agent].install,
  }),
  version_old: agent => ({
    title: `${AGENTS[agent].label} 1.0.88 is too old`,
    text: `Legan needs ${AGENTS[agent].label} ${AGENTS[agent].min} or newer. Update it, then check again.`,
    command: AGENTS[agent].install + '@latest',
  }),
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
  setComputer({ status: 'pairing', pairingCode: code, error: null })
  return code
}

export function cancelPairing() {
  const c = computerOf()
  setComputer({ status: c.name ? 'offline' : 'not_connected', pairingCode: null })
}

export function completePairing() {
  const c = computerOf()
  if (c.status !== 'pairing') return
  const base = demoComputer()
  setComputer({
    status: 'online', pairingCode: null, error: null,
    name: c.name || base.name, os: base.os, worker: base.worker,
    agentVersion: AGENTS[c.agent].version, lastSeenAt: '2026-12-16T09:42:00', connectedAt: 'Dec 16, 2026',
  })
}

export function disconnectComputer() {
  const c = computerOf()
  setComputer({ ...emptyComputer(), agent: c.agent, model: c.model, folder: c.folder, permissions: c.permissions, runs: c.runs })
}

export function switchAgent(agent) {
  const a = AGENTS[agent]
  const c = computerOf()
  setComputer({ agent, agentVersion: c.name && c.status !== 'not_connected' ? a.version : null, model: a.models[0].value })
}

// Demo controls jump straight to a state so every screen can be reviewed.
export function demoState(state) {
  const c = computerOf()
  const named = c.name ? {} : { name: demoComputer().name, os: demoComputer().os, worker: demoComputer().worker, connectedAt: 'Dec 2, 2026' }
  switch (state) {
    case 'not_connected': return setComputer({ ...emptyComputer(), agent: c.agent, model: c.model, folder: c.folder, permissions: c.permissions, runs: c.runs })
    case 'pairing': return startPairing()
    case 'online': return setComputer({ ...named, status: 'online', error: null, pairingCode: null, agentVersion: AGENTS[c.agent].version, lastSeenAt: '2026-12-16T09:42:00' })
    case 'offline': return setComputer({ ...named, status: 'offline', error: null, pairingCode: null, agentVersion: c.agentVersion || AGENTS[c.agent].version, lastSeenAt: '2026-12-16T07:42:00' })
    case 'cli_missing': return setComputer({ ...named, status: 'error', error: 'cli_missing', pairingCode: null, agentVersion: null })
    case 'version_old': return setComputer({ ...named, status: 'error', error: 'version_old', pairingCode: null, agentVersion: '1.0.88' })
  }
}
export const demoStateOf = c => c.status === 'error' ? c.error : c.status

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

// The first task joins the computer's runs: running when the computer is online, pending otherwise.
export function handOverFirstTask(task, project) {
  setSetup(b => {
    const online = b.computer.status === 'online'
    const run = { id: 'run-first', task, project: project || 'No project', status: online ? 'running' : 'pending', started: online ? 'Started just now' : 'Queued', duration: '' }
    return { computer: { ...b.computer, runs: [run, ...b.computer.runs.filter(r => r.id !== 'run-first')] } }
  })
  completeStep('task', { task, skipped: false })
}
