// State changes for personal setup. Pages call these; the store keeps the result for the session.
import { useMemo } from 'react'
import { getState, update, useStore } from '../../lib/store.js'
import { actions } from '../../shell/actions.js'
import { STEPS, demoComputer, emptyComputer, suggestedGuidelines } from './data.js'

export { STEPS }

// What kind of work a person does. The start guide asks first; it picks the example tasks and suggested templates.
export const WORK_TYPES = [
  { id: 'consulting', label: 'Consulting', description: 'Research, market studies and client decks', icon: 'insights' },
  { id: 'law', label: 'Law', description: 'Legal memos, contracts and due diligence', icon: 'shield' },
  { id: 'investment', label: 'Investment', description: 'Investment memos and deal decks', icon: 'finance' },
  { id: 'strategy', label: 'Corporate strategy', description: 'Strategic plans and board papers', icon: 'initiatives' },
  { id: 'chairman', label: 'Chairman’s office', description: 'Briefings, letters and meeting minutes', icon: 'person' },
  { id: 'family', label: 'Family office', description: 'Portfolio reports and family letters', icon: 'people' },
]
export const workLabel = id => WORK_TYPES.find(w => w.id === id)?.label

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
// A default Setup doesn't offer shows as itself, and an unknown one as the agent's own default.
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

// First tasks the start guide suggests, by kind of work. Each needs no files and saves its answer, so the first run ends with an output.
export const EXAMPLES = {
  consulting: [
    'Tóm tắt quy mô thị trường bán lẻ điện máy Việt Nam 2026, lưu vào thi-truong.md',
    'So sánh 3 cách gia nhập thị trường Đông Nam Á cho một chuỗi bán lẻ, lưu vào so-sanh.md',
    'Lập dàn ý đề xuất tư vấn chuyển đổi số cho một ngân hàng, lưu vào de-xuat.md',
  ],
  law: [
    'Liệt kê các điều khoản bất lợi cho bên thuê trong hợp đồng thuê văn phòng, lưu vào rui-ro.md',
    'Soạn mẫu thỏa thuận bảo mật song ngữ Việt Anh, lưu vào nda.md',
    'Tóm tắt quyền của cổ đông thiểu số theo Luật Doanh nghiệp 2020, lưu vào ghi-nho.md',
  ],
  investment: [
    'Liệt kê 10 câu hỏi thẩm định tài chính cho một công ty fintech, lưu vào cau-hoi.md',
    'Lập khung tờ trình đầu tư cho một chuỗi bán lẻ, lưu vào to-trinh.md',
    'Tóm tắt các chỉ số định giá thường dùng cho ngân hàng Việt Nam, lưu vào dinh-gia.md',
  ],
  strategy: [
    'Đề xuất 3 ưu tiên chiến lược 2027 cho một công ty bán lẻ, lưu vào uu-tien.md',
    'Phân tích SWOT cho kế hoạch mở rộng ra miền Trung, lưu vào swot.md',
    'Lập dàn ý báo cáo chiến lược 2027 đến 2029 trình HĐQT, lưu vào dan-y.md',
  ],
  chairman: [
    'Soạn chương trình họp HĐQT quý IV, lưu vào chuong-trinh.md',
    'Soạn thư cảm ơn đối tác nhân dịp cuối năm, lưu vào thu-cam-on.md',
    'Lập danh sách nội dung cần HĐQT quyết định trong quý, lưu vào quyet-dinh.md',
  ],
  family: [
    'Soạn thư gửi các thành viên gia đình về kết quả danh mục 2026, lưu vào thu.md',
    'Lập khung báo cáo hiệu quả danh mục đầu tư năm, lưu vào bao-cao.md',
    'Liệt kê nguyên tắc phân bổ tài sản cho quỹ gia đình, lưu vào nguyen-tac.md',
  ],
}
export const examplesFor = workType => EXAMPLES[workType] ?? EXAMPLES.consulting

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

/* ---------- Start guide ---------- */

// onboarding: { step: 'work' | 'computer' | 'first-task' | 'done', workType, taskId?, draft? }. Leaving keeps the step and the unsent brief,
// so the guide resumes where it was.
const setOnboarding = changes => setSetup(b => ({ onboarding: { ...b.onboarding, ...changes } }))

export const goStep = step => setOnboarding({ step })
export const chooseWork = workType => setOnboarding({ workType, step: 'computer' })
export const skipFirstTask = () => setOnboarding({ step: 'done' })
export const setWorkType = workType => setOnboarding({ workType })
export const saveDraft = draft => setOnboarding({ draft })

// The first line of the brief becomes the task title and the rest its request.
// Legan starts at once on a connected computer. Otherwise the task waits for one.
export function handOverFirstTask(text) {
  const [title, ...rest] = text.trim().split('\n')
  const start = getState().betaSetup.computer.status === 'online'
  const taskId = actions.createTask({ title: title.trim(), request: rest.join('\n').trim(), start })
  setOnboarding({ step: 'done', taskId, draft: '' })
  return taskId
}

/* ---------- Get started ---------- */

// The rest of a good start, after the guide. Each item ticks itself when the work exists, wherever it was done.
export function useGetStarted() {
  const computer = useStore(s => s.betaSetup.computer.status === 'online')
  const task = useStore(s => s.tasks.length > 0)
  const guided = useStore(s => s.betaSetup.onboarding.step === 'done')
  const project = useStore(s => s.betaProjects.length > 0)
  const document = useStore(s => (s.betaDocs?.length ?? 0) + (s.decks?.length ?? 0) + (s.betaProjectUploads?.length ?? 0) > 0)
  const channel = useStore(s => s.channels?.email.status === 'connected' || s.channels?.telegram.status === 'connected')
  return useMemo(() => {
    const items = [
      { id: 'computer', label: 'Connect your computer', text: 'Legan runs tasks with Claude Code or Codex on it', done: computer, to: '/beta/setup/computer' },
      { id: 'task', label: 'Hand Legan a first task', text: 'Brief it like a colleague and watch each step', done: task, to: guided ? '/beta/tasks' : '/beta/start' },
      { id: 'project', label: 'Create a project', text: 'Keep a client’s tasks, files and context together', done: project, to: '/beta/projects' },
      { id: 'document', label: 'Add a document or deck', text: 'Upload a file or write one with Legan', done: document, to: '/beta/docs' },
      { id: 'channel', label: 'Connect email or Telegram', text: 'Hand over tasks from your inbox or phone', done: channel, to: '/beta/channels' },
    ]
    return { items, done: items.filter(i => i.done).length, total: items.length, next: items.find(i => !i.done) }
  }, [computer, task, guided, project, document, channel])
}
