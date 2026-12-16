// Store changes for beta documents: autosave, versions, Legan edits and export.
import { toast } from '../../design-system'
import { getState, insert, patch, update, uid } from '../../lib/store.js'
import { navigate } from '../../lib/router.js'
import { applyChanges, cloneBlocks, leganChanges, leganDraft, missingFields, sameBlocks, titleFromPrompt } from './docModel.js'

const KEY = 'betaDocs'
export const SAVE_DELAY = 700
export const LEGAN_DELAY = 1400

export const findDoc = id => getState()[KEY].find(d => d.id === id)
export const templateOf = (doc, templates = getState().docTemplates) => templates.find(t => t.id === doc?.template) || templates.find(t => t.id === 'blank')
// External changes (restore, accepted edits, a finished draft) remount the editor.
const bump = doc => ({ epoch: (doc.epoch || 0) + 1 })

const saveTimers = {}
function markSaving(id) {
  clearTimeout(saveTimers[id])
  saveTimers[id] = setTimeout(() => patch(KEY, id, { saveState: 'saved', savedAt: Date.now() }), SAVE_DELAY)
  return { saveState: 'saving', updatedAt: Date.now(), updatedBy: 'me' }
}

export function saveBlocks(id, blocks) {
  patch(KEY, id, { blocks, ...markSaving(id) })
}

export function saveTitle(id, title) {
  patch(KEY, id, { title, ...markSaving(id) })
}

export function saveField(id, field, value) {
  patch(KEY, id, doc => ({ fields: { ...doc.fields, [field]: value }, ...markSaving(id) }))
}

export function setDocProps(id, changes) {
  patch(KEY, id, { ...changes, ...markSaving(id) })
}

const nextVersion = (doc, by, note, blocks = doc.blocks) => ({ n: (doc.versions[0]?.n || 0) + 1, at: Date.now(), by, note, blocks: cloneBlocks(blocks) })

export const hasUnsavedVersion = doc => !doc.versions.length || !sameBlocks(doc.blocks, doc.versions[0].blocks)

export function saveVersion(id, note) {
  const doc = findDoc(id)
  if (!doc || !hasUnsavedVersion(doc)) return null
  const version = nextVersion(doc, 'me', note.trim() || 'Saved version')
  patch(KEY, id, { versions: [version, ...doc.versions] })
  toast(`Saved version ${version.n}`)
  return version
}

// Restoring never rewrites history: the old content becomes the newest version.
export function restoreVersion(id, n) {
  const doc = findDoc(id)
  const source = doc?.versions.find(v => v.n === n)
  if (!source) return
  const pending = hasUnsavedVersion(doc) ? [nextVersion(doc, 'me', 'Edits before restore')] : []
  const base = { ...doc, versions: [...pending, ...doc.versions] }
  const version = nextVersion(base, 'me', `Restored version ${n}`, source.blocks)
  patch(KEY, id, { blocks: cloneBlocks(source.blocks), versions: [version, ...base.versions], review: null, ...bump(doc), ...markSaving(id) })
  toast(`Restored version ${n} as version ${version.n}`)
  return version
}

const leganTimers = {}

export function askLegan(id, request) {
  const doc = findDoc(id)
  if (!doc) return
  patch(KEY, id, { review: { status: 'working', ...request, at: Date.now() } })
  clearTimeout(leganTimers[id])
  leganTimers[id] = setTimeout(() => {
    const current = findDoc(id)
    if (current?.review?.status !== 'working') return
    const changes = leganChanges(current, request)
    if (!changes.length) {
      patch(KEY, id, { review: null })
      toast('Legan found nothing to change')
      return
    }
    patch(KEY, id, { review: { ...current.review, status: 'ready', changes, accepted: [] } })
  }, LEGAN_DELAY)
}

export function stopLegan(id) {
  clearTimeout(leganTimers[id])
  patch(KEY, id, { review: null })
  toast('Stopped Legan')
}

// Accept or reject one change. When the last one is decided, accepted changes become a Legan version.
export function decideChange(id, changeId, accept) {
  const doc = findDoc(id)
  const review = doc?.review
  if (!review?.changes) return
  const change = review.changes.find(c => c.id === changeId)
  const accepted = accept ? [...(review.accepted || []), change] : review.accepted || []
  const changes = review.changes.filter(c => c.id !== changeId)
  if (changes.length) {
    patch(KEY, id, { review: { ...review, changes, accepted } })
    return
  }
  finishReview(doc, review, accepted)
}

export function decideAll(id, accept) {
  const doc = findDoc(id)
  const review = doc?.review
  if (!review?.changes) return
  finishReview(doc, review, accept ? [...(review.accepted || []), ...review.changes] : review.accepted || [])
}

function finishReview(doc, review, accepted) {
  if (!accepted.length) {
    patch(KEY, doc.id, { review: null })
    toast('Rejected Legan’s changes')
    return
  }
  const pending = hasUnsavedVersion(doc) ? [nextVersion(doc, 'me', 'Edits before Legan’s changes')] : []
  const blocks = applyChanges(doc.blocks, accepted)
  const base = { ...doc, versions: [...pending, ...doc.versions] }
  const version = nextVersion(base, 'legan', review.prompt, blocks)
  patch(KEY, doc.id, { blocks, review: null, versions: [version, ...base.versions], updatedAt: Date.now(), updatedBy: 'legan', saveState: 'saved', savedAt: Date.now(), ...bump(doc) })
  toast(`Accepted ${accepted.length} ${accepted.length === 1 ? 'change' : 'changes'} as version ${version.n}`)
}

const slug = title => title.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'document'

export function createDoc({ template: templateId, title, project, task, guidelines, prompt }) {
  const { docTemplates, betaDocs } = getState()
  const template = docTemplates.find(t => t.id === templateId)
  const drafting = prompt?.trim()
  // Unnamed documents stay Untitled, unless Legan drafts one: then the request names it.
  const name = title.trim() || (drafting ? titleFromPrompt(drafting) : '')
  let id = slug(name || template.name)
  while (betaDocs.some(d => d.id === id)) id = slug(name || template.name) + '-' + uid('d').split('-')[1]
  const blocks = template.skeleton()
  const now = Date.now()
  insert(KEY, {
    id, project: project || null, task: task || null, title: name, template: template.id,
    guidelines, fields: Object.fromEntries(template.fields.map(f => [f.id, ''])),
    updatedAt: now, updatedBy: 'me', saveState: 'saved', savedAt: now,
    blocks: drafting ? [] : blocks,
    versions: drafting ? [] : [{ n: 1, at: now, by: 'me', note: `Created from ${template.name}`, blocks: cloneBlocks(blocks) }],
    ...(drafting && { drafting: { prompt: drafting, at: now } }),
  }, true)
  if (drafting) draft(id)
  navigate('/beta/doc/' + id)
  return id
}

export function draft(id) {
  clearTimeout(leganTimers[id])
  leganTimers[id] = setTimeout(() => {
    const doc = findDoc(id)
    if (!doc?.drafting) return
    const { blocks, fields } = leganDraft(templateOf(doc), { title: doc.title, prompt: doc.drafting.prompt })
    const now = Date.now()
    patch(KEY, id, current => ({
      // Header fields the person already filled in keep their values.
      blocks, fields: Object.fromEntries(Object.entries({ ...current.fields, ...fields }).map(([k, v]) => [k, current.fields?.[k] || v])), drafting: null, updatedAt: now, updatedBy: 'legan', saveState: 'saved', savedAt: now,
      versions: [{ n: (current.versions[0]?.n || 0) + 1, at: now, by: 'legan', note: 'Drafted from your prompt', blocks: cloneBlocks(blocks) }, ...current.versions],
      ...bump(current),
    }))
    toast('Legan finished the draft')
  }, LEGAN_DELAY + 400)
}

// A draft asked for from the editor leaves the document as it was. A new document starts from its template.
export function stopDraft(id) {
  clearTimeout(leganTimers[id])
  const doc = findDoc(id)
  if (doc.versions.length) patch(KEY, id, { drafting: null, ...bump(doc) })
  else {
    const blocks = templateOf(doc).skeleton()
    patch(KEY, id, { drafting: null, blocks, versions: [{ n: 1, at: Date.now(), by: 'me', note: 'Started from the template', blocks: cloneBlocks(blocks) }], ...bump(doc) })
  }
  toast('Stopped the draft')
}

export function deleteDoc(id) {
  const doc = findDoc(id)
  update(s => ({ [KEY]: s[KEY].filter(d => d.id !== id) }))
  navigate('/beta/docs')
  toast('Document deleted', { action: 'Undo', onAction: () => { insert(KEY, doc, true); navigate('/beta/doc/' + id) } })
}

export function duplicateDoc(id) {
  const doc = findDoc(id)
  const copy = { ...doc, id: doc.id + '-copy-' + uid('d').split('-')[1], title: doc.title + ' (copy)', review: null, exportError: null, blocks: cloneBlocks(doc.blocks, true),
    versions: [{ n: 1, at: Date.now(), by: 'me', note: 'Duplicated from ' + doc.title, blocks: cloneBlocks(doc.blocks) }], updatedAt: Date.now(), updatedBy: 'me' }
  insert(KEY, copy, true)
  toast('Document duplicated', { action: 'Open', onAction: () => navigate('/beta/doc/' + copy.id) })
}

// Validate template fields first, then build the file. Either failure stays on the document as an error banner.
export async function exportDoc(id, download) {
  const doc = findDoc(id)
  const template = templateOf(doc)
  const missing = missingFields(doc, template)
  if (missing.length) {
    patch(KEY, id, { exportError: { missing: missing.map(f => f.id), at: Date.now() } })
    toast(missing.length === 1 ? `Word export needs ${missing[0].label}` : `Word export needs the ${missing.length} highlighted fields`, { tone: 'error' })
    return false
  }
  try {
    patch(KEY, id, { exportError: null, exporting: true })
    await download(doc, template)
    patch(KEY, id, { exporting: false, exportedAt: Date.now() })
    toast(`Exported ${template.name} as Word`)
    return true
  } catch {
    patch(KEY, id, { exporting: false, exportError: { failed: true, at: Date.now() } })
    toast('Could not create the Word file', { tone: 'error' })
    return false
  }
}
