import { same } from '../../../lib/remote/index.js'
import { isAutosave } from './historyRows.js'

export const versionsFor = (records, documentId) =>
  (Array.isArray(records) ? records : []).filter(v => v && v.document === documentId && Number.isInteger(v.n)).toSorted((a, b) => b.n - a.n)

export const newestApplied = versions => versions.find(v => v.applied) ?? null

export const versionKey = (documentId, v) => `${documentId}:${v.n}:${v.at}:${v.rev}`

export const authorOf = (v, me) => (v.by === 'legan' ? 'legan' : v.by ? me : null)

export const contentOf = (kind, version) => (kind === 'deck' ? version?.slides ?? [] : version?.body ?? [])

export const newestChosen = versions => versions.find(v => v.applied && !isAutosave(v)) ?? null

export function headerState(versions, newest, current) {
  const shown = newestApplied(versions)
  if (!shown) return null
  const loaded = newest?.n === shown.n
  if (isAutosave(shown)) return { n: newestChosen(versions)?.n ?? null, edited: !loaded || !same(current, newest.content), kept: false }
  if (!loaded) return { n: shown.n, edited: null }
  return { n: shown.n, edited: !same(current, newest.content) }
}

export function saveStatus(header, readOnly) {
  if (header?.edited === null) return null
  if (!header) return readOnly ? null : { save: true }
  if (readOnly && header.kept === false) return header.n ? { text: `Edited since version ${header.n}` } : null
  if (header.edited) return readOnly ? { text: `Edited since version ${header.n}` } : { save: true }
  if (header.kept === false) return { text: 'Saved', save: true }
  return { text: `Version ${header.n} saved` }
}

export function savedText(result, noun) {
  const n = result.version.n
  if (result.status === 'conflict') return `This ${noun} changed while you saved. Your copy is kept as version ${n}, not applied.`
  return `Saved version ${n}`
}

export function refusalText(error, action) {
  if (error?.code === 'network') return `Legan can’t be reached right now. Check your connection, then try to ${action} again.`
  if (error?.code === 'document_changed') return 'The document changed just now. Try the restore again.'
  if (error?.message) return error.message
  return `Could not ${action}. Try again.`
}
