import { firstPart } from './cut.mjs'
import { redact } from './redact.mjs'

const OPENING = /^[ \t>*-]*`{3,}[ \t]*legan(?![\w-]).*$/gim
const CLOSING = /^[ \t>*-]*`{3,}[ \t]*\r?$/m
const HALF_CLOSING = /^`{0,2}$/
const JSON_PARTS = /"(?:[^"\\]|\\[^])*(?:"|\\?$)|[{}[\]]/g
const KEY_BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY/
const CLAIMS = new Set(['done', 'not_done', 'not_sure'])
const LISTS = ['differs', 'notRun', 'missing', 'alsoFound']
const AFTER_A_FILE = /::|:\s|:\d|#|\s[>›—–-]\s|\s\(/
const UNSEEN = /[\p{Cc}\s]+/gu
const MAX_TEXT = 600
const MAX_PATH = 1000
const MAX_CRITERIA = 100
const MAX_PLACES = 20
const MAX_DECISIONS = 6
const MAX_LINES = 20
const MAX_BYTES = 64 * 1024
const SHORTER = [{ text: 400, places: 10 }, { text: 200, places: 5 }, { text: 100, places: 2 }, { text: 50, places: 1 }, { text: 50, places: 0 }]

function endOfJson(text) {
  let open = 0
  for (const { 0: part, index } of text.matchAll(JSON_PARTS)) {
    if (part[0] === '"') continue
    open += '{['.includes(part) ? 1 : -1
    if (open <= 0) return index + 1
  }
  return text.length
}

export function splitReport(text = '') {
  let report = text
  let list = null
  for (const at of [...text.matchAll(OPENING)].toReversed()) {
    const inside = report.slice(at.index + at[0].length)
    const end = CLOSING.exec(inside)
    if (end && inside.slice(end.index + end[0].length).trim()) break
    const cut = end ? end.index : endOfJson(inside)
    const after = end ? '' : inside.slice(cut)
    list ??= inside.slice(0, cut)
    report = report.slice(0, at.index).trimEnd()
    if (HALF_CLOSING.test(after.trim())) continue
    report = [report, after.trim()].filter(Boolean).join('\n\n')
    break
  }
  return { report, list }
}

const itemsOf = value => Array.isArray(value) ? value : []

const holdsKey = value => typeof value === 'string' ? KEY_BLOCK.test(value) : !!value && typeof value === 'object' && Object.values(value).some(holdsKey)

export const bytesOf = value => Buffer.byteLength(JSON.stringify(value))

export function saidWithin(said, most = MAX_BYTES) {
  if (bytesOf(said) <= most) return said
  let shorter = said
  for (const { text, places } of SHORTER) {
    let texts = 0
    let left = said.short?.places ?? 0
    const cut = value => {
      if (typeof value !== 'string' || value.length <= text) return value
      texts++
      return `${firstPart(value, text - 1)}…`
    }
    const criteria = said.criteria.map(one => {
      left += Math.max(0, one.places.length - places)
      return { ...one, places: one.places.slice(0, places) }
    })
    const decisions = said.decisions.map(({ chose, instead, why, ...rest }) => ({ chose: cut(chose), instead: cut(instead), why: cut(why), ...rest }))
    const lists = Object.fromEntries(LISTS.map(key => [key, said[key].map(cut)]))
    const all = Math.max(texts, said.short?.texts ?? 0)
    shorter = { criteria, decisions, ...lists, short: { ...(all && { texts: all }), ...(left && { places: left }) } }
    if (bytesOf(shorter) <= most) break
  }
  return shorter
}

function reader(secrets) {
  const plain = value => typeof value === 'string' ? redact(value, secrets).replace(UNSEEN, ' ').trim().toWellFormed() : ''
  const words = value => {
    const text = plain(value)
    return text.length <= MAX_TEXT ? text : `${firstPart(text, MAX_TEXT - 1)}…`
  }
  const place = value => {
    const text = plain(value).replace(/^(?:\.\/)+/, '')
    return text && text.length <= MAX_PATH ? text : null
  }
  return { words, place }
}

export function readSaid(list, secrets = []) {
  const { words, place } = reader(secrets)
  const given = JSON.parse(list)
  if (!given || typeof given !== 'object' || Array.isArray(given)) throw new Error('it is not one object')
  if (holdsKey(given)) throw new Error('it holds a private key')
  const criteria = new Map()
  for (const { n, claim, places } of itemsOf(given.criteria).filter(Boolean)) {
    const number = Number(n)
    if (!Number.isInteger(number) || number < 1 || !CLAIMS.has(claim) || criteria.has(number) || criteria.size === MAX_CRITERIA) continue
    criteria.set(number, { n: number, claim, places: [...new Set(itemsOf(places).map(place).filter(Boolean))].slice(0, MAX_PLACES) })
  }
  const decisions = itemsOf(given.decisions).filter(Boolean)
    .map(({ chose, instead, why, path }) => ({ chose: words(chose), instead: words(instead), why: words(why), path: place(path) }))
    .filter(({ chose }) => chose).slice(0, MAX_DECISIONS)
  const lists = Object.fromEntries(LISTS.map(key => [key, itemsOf(given[key]).map(words).filter(Boolean).slice(0, MAX_LINES)]))
  const said = { criteria: [...criteria.values()], decisions, ...lists }
  if (![said.criteria, decisions, ...Object.values(lists)].some(items => items.length)) throw new Error('it says nothing Legan can use')
  return saidWithin(said)
}

const inside = path => !/^(?:[\\/]|[a-z]:)/i.test(path) && !path.split('/').includes('..')

function namesIn(place) {
  const cut = place.search(AFTER_A_FILE)
  return [place, ...(cut > 0 ? [place.slice(0, cut).trim()] : [])].filter(inside)
}

export async function withPlaces({ criteria, decisions, ...lists }, changed, filesAmong) {
  const places = [...criteria.flatMap(one => one.places), ...decisions.flatMap(({ path }) => path ? [path] : [])]
  const files = new Set(changed.flatMap(({ path, from }) => from ? [path, from] : [path]))
  const unknown = [...new Set(places.flatMap(namesIn))].filter(name => !files.has(name))
  for (const name of unknown.length ? await filesAmong(unknown) : []) files.add(name)
  const placed = place => {
    const path = namesIn(place).find(name => files.has(name))
    return { path: path ?? place, found: path !== undefined, ...(path !== undefined && path !== place && { words: place }) }
  }
  return saidWithin({
    criteria: criteria.map(one => ({ ...one, places: one.places.map(placed) })),
    decisions: decisions.map(one => ({ ...one, path: one.path && placed(one.path) })),
    ...lists,
  })
}
