import { same } from '../../../lib/remote/index.js'
import { isAutosave, localVersions } from './historyRows.js'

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

const blocksKey = blocks => JSON.stringify((blocks ?? []).map(({ id, ...rest }) => rest))

export function localDocumentHeader(doc) {
  const revisions = (doc.revisions ?? []).filter(r => r.applied !== false)
  const versions = localVersions(revisions)
  if (!isAutosave(versions[0])) return { n: revisions[0]?.n || 1, edited: blocksKey(revisions[0]?.body) !== blocksKey(doc.body) }
  return headerState(versions, { n: revisions[0].n, content: revisions[0].body }, doc.body)
}

const NOT_SAVED = 'The current text couldn’t be saved, so nothing was replaced.'

export async function adoptKept({ edited, save, restore }) {
  let saved = null
  if (edited) {
    try {
      saved = await save()
    } catch (error) {
      throw new Error(`${NOT_SAVED} ${refusalText(error, 'save')}`)
    }
    if (!saved) throw new Error(`${NOT_SAVED} Try again.`)
    if (saved.status === 'conflict') throw new Error(`The document changed while the current text was being saved, so nothing was replaced. Your text is kept as version ${saved.version.n}.`)
  }
  try {
    await restore()
  } catch (error) {
    const kept = saved ? `The current text is saved as version ${saved.version.n}. ` : ''
    throw new Error(kept + refusalText(error, 'use Legan’s version'))
  }
}
