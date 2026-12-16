// Pure document helpers: copying blocks, comparing versions, checking export fields and
// the simulated Legan edits. No app imports, so Node tests can use them.
import { block } from './documentTemplates.js'
import { blockRuns, concatRuns, plainRuns, sliceRuns, withRuns, withText } from './richText.js'

export const TEXT_TYPES = ['p', 'h', 'li', 'ol', 'quote', 'callout']

export const cloneBlocks = (blocks, freshIds = false) => blocks.map(b => ({
  ...b, ...(freshIds && { id: block(b.type).id }), ...(b.rows && { rows: b.rows.map(r => [...r]) }),
}))

const comparable = blocks => blocks.map(b => b.type === 'table' ? { type: b.type, rows: b.rows } : { type: b.type, level: b.level, text: b.text, html: b.html })
export const sameBlocks = (a, b) => JSON.stringify(comparable(a)) === JSON.stringify(comparable(b))

// Numbered list items count up within a run and restart after any other block.
export function listNumbers(blocks) {
  let n = 0
  return blocks.map(b => (b.type === 'ol' ? ++n : (n = 0, 0)))
}

export function blockLines(blocks) {
  const numbers = listNumbers(blocks)
  return blocks.flatMap((b, i) => {
    if (b.type === 'table') return b.rows.map(r => r.join(' | '))
    if (b.type === 'h') return ['# ' + b.text]
    if (b.type === 'li') return ['- ' + b.text]
    if (b.type === 'ol') return [numbers[i] + '. ' + b.text]
    if (b.type === 'quote') return ['> ' + b.text]
    if (b.type === 'code') return b.text.split('\n')
    return b.text ? [b.text] : []
  })
}

// Longest common subsequence over lines. Documents are short enough for the quadratic table.
export function lineDiff(before, after) {
  const n = before.length, m = after.length
  const lcs = Array.from({ length: n + 1 }, () => new Int32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    lcs[i][j] = before[i] === after[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
  }
  const out = []
  let i = 0, j = 0
  while (i < n || j < m) {
    if (i < n && j < m && before[i] === after[j]) { out.push({ type: 'context', text: before[i], oldNum: i + 1, newNum: j + 1 }); i++; j++ }
    else if (i < n && (j === m || lcs[i + 1][j] >= lcs[i][j + 1])) { out.push({ type: 'remove', text: before[i], oldNum: i + 1 }); i++ }
    else { out.push({ type: 'add', text: after[j], newNum: j + 1 }); j++ }
  }
  return out
}

// DiffView hunks: each run of changes with one line of context, headed by the nearest heading.
export function diffHunks(oldBlocks, newBlocks) {
  const lines = lineDiff(blockLines(oldBlocks), blockLines(newBlocks))
  const changed = lines.map((l, i) => l.type !== 'context' ? i : -1).filter(i => i >= 0)
  if (!changed.length) return []
  const ranges = []
  for (const i of changed) {
    const last = ranges.at(-1)
    if (last && i - 1 <= last[1] + 2) last[1] = i
    else ranges.push([i, i])
  }
  return ranges.map(([a, b]) => {
    const from = Math.max(0, a - 1), to = Math.min(lines.length - 1, b + 1)
    const heading = lines.slice(0, from + 1).reverse().find(l => l.type !== 'add' && l.text.startsWith('# '))
    return { header: heading ? heading.text.slice(2) : 'Opening', lines: lines.slice(from, to + 1) }
  })
}

// A document stays empty until it holds writing of its own. A template's untouched outline does not count.
export function isEmptyDoc(doc, template) {
  const outline = template?.skeleton?.() || []
  return !doc.blocks.some(b => b.rows || (b.text?.trim() && !outline.some(o => o.type === b.type && o.text === b.text)))
}

// A title for a document Legan drafts before anyone names it: the request's first sentence, cut at a word.
export function titleFromPrompt(prompt) {
  const first = String(prompt || '').trim().split(/(?<=[.!?])\s|\n/)[0].replace(/[.!?]+$/, '').trim()
  const cut = first.length > 80 ? first.slice(0, 80).replace(/\s+\S*$/, '') + '…' : first
  return cut && cut[0].toLocaleUpperCase('vi') + cut.slice(1)
}

export function missingFields(doc, template) {
  return (template?.fields || []).filter(f => f.required && !String(doc.fields?.[f.id] || '').trim())
}

// The day, month and year words a Công văn uses after the place name.
export function longVietnameseDate(value) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(value || '').trim())
  if (!m) return value || ''
  const day = m[1].padStart(2, '0'), month = Number(m[2])
  return `ngày ${day} tháng ${month < 3 ? String(month).padStart(2, '0') : month} năm ${m[3]}`
}

export function ago(at, now = Date.now()) {
  const minutes = Math.round((now - at) / 60e3)
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return minutes + ' min ago'
  const hours = Math.round(minutes / 60)
  if (hours < 24) return hours === 1 ? '1 hour ago' : hours + ' hours ago'
  const days = Math.round(hours / 24)
  if (days === 1) return 'Yesterday'
  if (days < 7) return days + ' days ago'
  return new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

/* ---------- simulated Legan ---------- */

const FILLER = [
  /^(Sau khi xem xét nhiều yếu tố|Về cơ bản|Nhìn chung|Có thể nói rằng|Thực tế là),\s*/i,
  /\b(về cơ bản|có lẽ|nhìn chung|thực ra|khá là|cân nhắc việc)\s+/gi,
  /\s*\([^)]*\)/g,
]
// Shorter wording Legan prefers in Vietnamese business writing.
const SHORTER = [
  [/^Do cần thêm thời gian để /, 'Để '],
  [/báo cáo đánh giá tác động môi trường/g, 'báo cáo ĐTM'],
  [/xem xét, cho phép/g, 'cho phép'],
  [/sự quan tâm, hỗ trợ của /g, ''],
  [/ một cách /g, ' '],
]
const capital = s => s ? s[0].toLocaleUpperCase('vi') + s.slice(1) : s

const CONCISE = /ngắn|gọn|súc tích|concise|short|tight/i
const FORMAL = /trang trọng|hành chính|formal/i
const GUIDE = /guideline|hướng dẫn|rà soát|kiểm tra|check|review/i
const TABLE = /bảng|table/i
const ENGLISH = { 'due diligence': 'thẩm định', deal: 'giao dịch', target: 'mục tiêu', timeline: 'tiến độ', budget: 'ngân sách' }

function concise(text) {
  let out = FILLER.reduce((s, re) => s.replace(re, ''), text)
  out = SHORTER.reduce((s, [re, to]) => s.replace(re, to), out).replace(/\s{2,}/g, ' ').trim()
  out = capital(out)
  if (out === text) {
    const sentences = text.match(/[^.!?]+[.!?]+/g)
    if (sentences && sentences.length > 1) out = sentences.slice(0, -1).join('').trim()
  }
  return out
}

function formal(text) {
  return text
    .replace(/(?<![Kk]ính )đề nghị/g, 'kính đề nghị')
    .replace(/(?<![Tt]rân trọng )cảm ơn/g, 'trân trọng cảm ơn')
    .replace(/^kính/, 'Kính')
}

export function reviseText(text, prompt) {
  if (FORMAL.test(prompt)) {
    const out = formal(text)
    if (out !== text) return out
  }
  return concise(text) || text
}

function guidelineChanges(doc, guidelines) {
  const changes = []
  const blocks = doc.blocks
  const on = id => guidelines.includes(id)
  if (on('confidential') && !blocks.some(b => /bảo mật/i.test(b.text || ''))) {
    changes.push({ kind: 'insert', before: blocks[0]?.id, block: block('p', 'Bảo mật, đặc quyền luật sư và khách hàng.') })
  }
  if (on('answer-first')) {
    const firstText = blocks.find(b => b.type === 'p' && b.text)
    const recommends = /nên|khuyến nghị|đề nghị|đề xuất/i
    if (firstText && !recommends.test(firstText.text)) {
      const head = blocks.findIndex(b => b.type === 'h' && /khuyến nghị|bước tiếp theo/i.test(b.text))
      const first = head >= 0 && blocks.slice(head + 1).find(b => TEXT_TYPES.includes(b.type) && b.text)
      if (first) changes.push({ kind: 'insert', before: blocks[0].id, block: block('p', 'Khuyến nghị chính: ' + first.text.replace(/^./, c => c.toLocaleLowerCase('vi'))) })
    }
  }
  if (on('nd30')) {
    const last = [...blocks].reverse().find(b => b.type === 'p' && b.text)
    if (last && !last.text.endsWith('./.')) changes.push({ kind: 'replace', target: last.id, block: withText(last, last.text.replace(/[.;]?$/, './.')) })
    for (const b of blocks) {
      if (b.type === 'p' && /^Căn cứ/.test(b.text) && !/;$/.test(b.text)) changes.push({ kind: 'replace', target: b.id, block: withText(b, b.text.replace(/[.,]?$/, ';')) })
    }
  }
  if (on('limit-english')) {
    for (const b of blocks) {
      if (!TEXT_TYPES.includes(b.type)) continue
      const text = Object.entries(ENGLISH).reduce((s, [en, vi]) => s.replace(new RegExp(`\\b${en}\\b`, 'gi'), vi), b.text)
      if (text !== b.text) changes.push({ kind: 'replace', target: b.id, block: withText(b, text) })
    }
  }
  return changes
}

function summaryTable(doc) {
  const items = doc.blocks.filter(b => (b.type === 'ol' || b.type === 'li') && b.text).slice(0, 4)
  if (!items.length) return []
  const rows = [['Nội dung', 'Chi tiết'], ...items.map(b => {
    const [lead, ...rest] = b.text.split(/:\s+/)
    return rest.length ? [lead, rest.join(': ')] : [b.text.split(/[,.]/)[0], b.text]
  })]
  const anchor = items.at(-1)
  return [{ kind: 'insert', after: anchor.id, block: block('table', '', { rows }) }]
}

// The changes Legan proposes for a prompt. Each change replaces, inserts or removes one block.
export function leganChanges(doc, { scope, selection, prompt }, guidelines = doc.guidelines || []) {
  let changes = []
  if (scope === 'selection' && selection) {
    const target = doc.blocks.find(b => b.id === selection.blockId)
    if (target) {
      const revised = reviseText(selection.text, prompt)
      // Marks outside the selection stay where they were.
      const runs = blockRuns(target)
      const next = withRuns(target, concatRuns(sliceRuns(runs, 0, selection.start), plainRuns(revised), sliceRuns(runs, selection.end)))
      if (next.text !== target.text) changes.push({ kind: 'replace', target: target.id, block: next })
    }
  } else if (GUIDE.test(prompt)) {
    changes = guidelineChanges(doc, guidelines)
  } else if (TABLE.test(prompt)) {
    changes = summaryTable(doc)
  } else {
    for (const b of doc.blocks) {
      if (!['p', 'li', 'ol'].includes(b.type) || !b.text) continue
      const text = CONCISE.test(prompt) || !FORMAL.test(prompt) ? concise(b.text) : formal(b.text)
      if (text && text !== b.text) changes.push({ kind: 'replace', target: b.id, block: withText(b, text) })
      if (changes.length === 4) break
    }
  }
  return changes.map((c, i) => ({ id: 'c' + (i + 1), ...c, block: { ...c.block, by: 'legan' } }))
}

// Apply accepted changes in order. Rejected ones are simply left out.
export function applyChanges(blocks, changes) {
  let out = [...blocks]
  for (const c of changes) {
    if (c.kind === 'replace') out = out.map(b => (b.id === c.target ? { ...c.block, id: b.id } : b))
    else if (c.kind === 'remove') out = out.filter(b => b.id !== c.target)
    else {
      const at = c.after ? out.findIndex(b => b.id === c.after) + 1 : Math.max(0, out.findIndex(b => b.id === c.before))
      out.splice(at, 0, c.block)
    }
  }
  return out
}

const subjectOf = (title, prompt) => (title || prompt || 'nội dung đề nghị').replace(/^công văn\s*/i, '').replace(/^./, c => c.toLocaleLowerCase('vi'))

// A first draft in the template's structure. Legan writes every block.
export function leganDraft(template, { title, prompt }) {
  const by = 'legan'
  const t = block
  const ask = (prompt || title || '').trim().replace(/[.]+$/, '')
  const drafts = {
    'cong-van': () => ({
      fields: { subject: 'V/v ' + subjectOf(title, prompt), place: 'Hà Nội' },
      blocks: [
        t('p', 'Căn cứ chức năng, nhiệm vụ và nhu cầu thực tế của đơn vị;', { by }),
        t('p', `Liên quan đến nội dung: ${ask.replace(/^./, c => c.toLocaleLowerCase('vi'))}, đơn vị kính đề nghị Quý cơ quan xem xét, hướng dẫn và tạo điều kiện để đơn vị thực hiện đúng quy định.`, { by }),
        t('p', 'Đơn vị cam kết cung cấp đầy đủ hồ sơ, tài liệu liên quan khi Quý cơ quan yêu cầu.', { by }),
        t('p', 'Trân trọng cảm ơn sự quan tâm, hỗ trợ của Quý cơ quan./.', { by }),
      ],
    }),
    'legal-memo': () => ({
      fields: { re: title || ask },
      blocks: [
        t('h', 'I. Tóm tắt', { by }),
        t('p', `Bản ghi nhớ này trả lời yêu cầu: ${ask}. Kết luận sơ bộ và khuyến nghị được nêu tại Mục IV.`, { by }),
        t('h', 'II. Vấn đề pháp lý', { by }),
        t('ol', 'Xác định quyền và nghĩa vụ của các bên theo hợp đồng hiện hành.', { by }),
        t('ol', 'Đánh giá rủi ro nếu không thực hiện đúng thời hạn hợp đồng quy định.', { by }),
        t('h', 'III. Cơ sở pháp lý', { by }),
        t('p', 'Bộ luật Dân sự 2015 và các điều khoản liên quan của hợp đồng. Cần đối chiếu bản gốc hợp đồng trước khi phát hành.', { by }),
        t('h', 'IV. Khuyến nghị', { by }),
        t('li', 'Rà soát các mốc thời hạn và gửi thông báo bằng văn bản có xác nhận đã nhận.', { by }),
      ],
    }),
    'consulting-memo': () => ({
      fields: {},
      blocks: [
        t('h', 'Khuyến nghị', { by }),
        t('p', `Đề xuất trọng tâm cho yêu cầu: ${ask}. Phương án ưu tiên và lý do được trình bày dưới đây.`, { by }),
        t('h', 'Bối cảnh', { by }),
        t('li', 'Quy mô và tốc độ tăng trưởng của thị trường mục tiêu.', { by }),
        t('li', 'Vị thế hiện tại và năng lực triển khai của doanh nghiệp.', { by }),
        t('h', 'Bước tiếp theo', { by }),
        t('ol', 'Thống nhất phạm vi và ngân sách phân tích chi tiết.', { by }),
        t('ol', 'Báo cáo kết quả sơ bộ cho người phụ trách trong hai tuần.', { by }),
      ],
    }),
  }
  const draft = drafts[template.id]?.() || {
    fields: {},
    blocks: [t('p', ask ? `Bản nháp cho yêu cầu: ${ask}.` : 'Bản nháp đầu tiên.', { by }), t('p', 'Cần bổ sung số liệu và nguồn tham khảo trước khi gửi.', { by })],
  }
  return draft
}
