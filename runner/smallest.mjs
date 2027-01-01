import { isDeepStrictEqual } from 'node:util'
import { basename } from 'node:path'
import { EVENT_BYTES } from './copy.mjs'
import { firstPart } from './cut.mjs'
import { namesOf, sharesOf, withinRoom } from './facts.mjs'
import { bytesOf, saidWithin } from './said.mjs'

const NOT_SHOWN = 'Legan couldn’t store this step.'
const SHORTENED = 'This answer was too long for Legan, so it is shortened here.'
const RESULT_SHORTENED = 'The result of this work was too long for Legan, so parts of it are left out here.'
const ANSWER_KEPT = 'Legan couldn’t store this answer.'
const KEPT = {
  answer: (at, place) => `${ANSWER_KEPT} The whole text is still on ${at}, in ${place}. Its files are here.`,
  done: (at, place) => `Legan couldn’t store the answer. The whole text is still on ${at}, in ${place}.`,
  files: (at, place) => `Legan couldn’t store the answer or its files. The whole text and the names of the files are still on ${at}, in ${place}.`,
  job: (at, place) => `Legan couldn’t store the result of this work, so it doesn’t count as done. What the computer reported is still on ${at}, in ${place}.`,
  question: (at, place) => `Legan couldn’t store the question this work stopped with. The whole question is still on ${at}, in ${place}.`,
}
const NOTHING_KEPT = 'Legan couldn’t store the result of this work, so it doesn’t count as done.'
const NO_RESULT = 'Legan couldn’t store the result of this test.'
const JOB_RESULTS = ['evidence', 'checked', 'pullRequest']

const some = fields => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))
const spent = ({ costUsd, durationMs, tokens }) => some({ costUsd, durationMs, tokens })
const failed = (event, error) => ({ type: 'failed', error, ...spent(event) })

const names = (said, place) => said?.startsWith('Legan couldn’t store ') && said.includes(place)
const isShort = ({ type, text }, place) => type === 'done' && text?.startsWith(ANSWER_KEPT) && names(text, place)
const isShortened = ({ text, evidence }, place) => {
  const last = text?.slice(text.lastIndexOf('\n') + 1)
  return (!!evidence && last === RESULT_SHORTENED) || (!!last?.startsWith(SHORTENED) && last.includes(place))
}
const isJob = event => JOB_RESULTS.some(name => event[name] !== undefined)
const holdsNothing = event => !event.text?.trim() && !event.files?.length && !isJob(event)

function doneForm(event, { at, place, job }) {
  if (holdsNothing(event)) return failed(event, NOTHING_KEPT)
  if (job || isJob(event)) return failed(event, KEPT.job(at, place))
  if (!event.files?.length) return failed(event, KEPT.done(at, place))
  if (isShort(event, place)) return failed(event, KEPT.files(at, place))
  const { files, read, unchecked } = event
  return { type: 'done', text: KEPT.answer(at, place), files, ...some({ read, unchecked }), ...spent(event) }
}

export const SMALLEST = {
  started: ({ sessionId, model, read, toolsOff }) => some({ type: 'started', sessionId, model, read, toolsOff }),
  step: ({ id }) => ({ type: 'step', id, tool: 'Legan', label: NOT_SHOWN, detail: '' }),
  stepDone: ({ id, ok }) => ({ type: 'stepDone', id, ok }),
  code: ({ how, from, why }) => some({ type: 'code', how, from, why }),
  text: ({ id }) => some({ type: 'text', id, text: NOT_SHOWN }),
  textDelta: ({ id }) => ({ type: 'textDelta', id, text: '' }),
  writeDelta: ({ id }) => ({ type: 'writeDelta', id, text: '' }),
  plan: () => ({ type: 'plan', items: [{ text: NOT_SHOWN, state: 'pending' }] }),
  testPlan: () => ({ type: 'step', id: 'plan', tool: 'Legan', label: NOT_SHOWN, detail: '' }),
  testResult: ({ result }) => ({ type: 'testResult', result: { case: result.case, command: result.command, exitCode: null, durationMs: null, log: null, blocked: NO_RESULT } }),
  done: doneForm,
  question: (event, { at, place }) => failed(event, KEPT.question(at, place)),
  failed: ({ reason, limit, error, ...event }, { place }) => ({ ...failed(event, names(error, place) ? error : 'This work failed, and Legan couldn’t store why.'), ...some({ reason, limit }) }),
  stopped: event => ({ type: 'stopped', ...spent(event) }),
}

const named = computer => computer ? `“${computer}”` : 'the computer that did the work'

function startOf(text, room) {
  if (room <= 0) return ''
  const characters = new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text.slice(0, room + 1000))
  let end = 0
  let limit = Math.min(text.length, room)
  while (end < limit) {
    const { index, segment } = characters.containing(Math.floor((end + limit) / 2))
    const next = index + segment.length
    const bytes = bytesOf(text.slice(end, next)) - 2
    if (bytes > room) limit = index
    else {
      room -= bytes
      end = next
    }
  }
  return text.slice(0, end).trimEnd()
}

function fences(text) {
  let open = null
  let longest = 0
  for (const line of text.split('\n')) {
    const [, indent, mark, rest] = /^([ \t]*)(`{3,}|~{3,})(.*)$/s.exec(line) ?? []
    if (!mark) continue
    const end = `\n${indent}${mark}`
    longest = Math.max(longest, bytesOf(end) - 2)
    if (!open) open = mark[0] === '~' || !rest.includes('`') ? { mark, end } : null
    else if (mark.startsWith(open.mark) && !rest.trim()) open = null
  }
  return { end: open?.end ?? '', longest }
}

function closedStart(text, room) {
  const start = startOf(text, room)
  const { end, longest } = fences(start)
  if (!end) return start
  const shorter = startOf(text, room - longest)
  return shorter + fences(shorter).end
}

const MOST = { files: 120 * 1024, touched: 40 * 1024 }
const MOST_NAMES = 50
const LEAST_ANSWER = 16 * 1024
const COUNTS = 300
const NOTE_LENGTHS = [1000, 400, 150]
const INSTALL_SETTINGS = new Set(['.npmrc', '.yarnrc.yml', '.pnpmfile.cjs', 'bunfig.toml', 'pip.conf'])

function fewer(list, over, { rank = () => 0, stays = () => false, least = 0 } = {}) {
  const dropped = new Set()
  let saved = 0
  for (const item of list.toSorted((a, b) => rank(a) - rank(b)).toReversed()) {
    if (saved >= over || list.length - dropped.size <= least) break
    if (stays(item)) continue
    dropped.add(item)
    saved += bytesOf(item) + 1
  }
  return { kept: list.filter(item => !dropped.has(item)), dropped: [...dropped] }
}

const isUnseen = ({ added, removed }) => added === null || removed === null
const withLeft = (evidence, counts) => ({ ...evidence, left: { ...evidence.left, ...Object.fromEntries(Object.entries(counts).filter(([, n]) => n).map(([name, n]) => [name, (evidence.left?.[name] ?? 0) + n])) } })

function fewerFiles(evidence, over, { all = false } = {}) {
  const decide = new Set([...(evidence.touched ?? []).filter(({ how }) => how === 'decides').map(({ path }) => path), ...evidence.packages?.changed ?? [], ...evidence.unread?.files ?? []])
  const rank = file => namesOf(file).some(name => decide.has(name) || INSTALL_SETTINGS.has(basename(name))) ? 0 : isUnseen(file) ? 1 : 2
  const { kept, dropped } = fewer(evidence.files ?? [], over, { rank, stays: file => !all && rank(file) < 2 })
  if (!dropped.length) return evidence
  return withLeft({ ...evidence, files: kept, patchTruncated: true, ...(!evidence.patchTruncated && { patchWhole: true }) }, { files: dropped.length, unseen: dropped.filter(isUnseen).length })
}

function fewerTouched(evidence, over, { all = false } = {}) {
  const touched = evidence.touched ?? []
  const shares = sharesOf(touched, MOST.touched)
  const kept = all ? withinRoom(touched, bytesOf(touched) - over) : fewer(touched, over, { stays: item => item.how === 'decides' || shares.has(item) }).kept
  return kept.length < touched.length ? withLeft({ ...evidence, touched: kept }, { touched: touched.length - kept.length }) : evidence
}

function fewerNames(evidence, field, over, least = 1) {
  const list = evidence[field]?.files
  if (!list) return evidence
  const { kept, dropped } = fewer(list, over, { least })
  return dropped.length ? { ...evidence, [field]: { ...evidence[field], files: kept, more: (evidence[field].more ?? 0) + dropped.length } } : evidence
}

function fewerPackages(evidence, over, least = 1) {
  const { kept, dropped } = fewer(evidence.packages?.changed ?? [], over, { least })
  return dropped.length ? withLeft({ ...evidence, packages: { changed: kept } }, { packages: dropped.length }) : evidence
}

function shorterNotes(evidence, over) {
  const most = bytesOf(evidence) - over
  const shortTo = (item, length) => Object.fromEntries(Object.entries(item).map(([name, value]) => [name, ['reason', 'beforeNote', 'note'].includes(name) && value?.length > length ? `${firstPart(value, length - 1)}…` : value]))
  let shorter = evidence
  for (const length of NOTE_LENGTHS) {
    shorter = { ...evidence, ...(evidence.checks && { checks: evidence.checks.map(check => shortTo(check, length)) }), ...(evidence.without && { without: shortTo(evidence.without, length) }) }
    if (bytesOf(shorter) <= most) break
  }
  return shorter
}

export function listsWithin(evidence) {
  const over = name => bytesOf(evidence[name] ?? []) - MOST[name]
  const packages = evidence.packages?.changed.length ?? 0
  const some = fewerTouched(fewerFiles(evidence, over('files'), { all: true }), over('touched'), { all: true })
  return packages > MOST_NAMES ? withLeft({ ...some, packages: { changed: some.packages.changed.slice(0, MOST_NAMES) } }, { packages: packages - MOST_NAMES }) : some
}

const inEvidence = shorten => ({ evidence, ...event }, over) => ({ ...event, evidence: shorten(evidence, over) })
const STEPS = [
  inEvidence(fewerFiles),
  inEvidence(fewerTouched),
  inEvidence((evidence, over) => fewerNames(evidence, 'unread', over)),
  inEvidence((evidence, over) => fewerNames(evidence, 'fits', over)),
  inEvidence(fewerPackages),
  (event, over) => event.said ? { ...event, said: saidWithin(event.said, bytesOf(event.said) - over) } : event,
  inEvidence(shorterNotes),
  inEvidence((evidence, over) => fewerFiles(evidence, over, { all: true })),
  inEvidence((evidence, over) => fewerTouched(evidence, over, { all: true })),
]

function withShorterResult(event, limit) {
  let short = event
  for (const step of STEPS) {
    const over = bytesOf(short) - limit
    if (over <= 0) break
    short = step(short, over + COUNTS)
  }
  return short
}

export function shortened(event, where, limit = EVENT_BYTES) {
  if (event.type !== 'done' || !(event.text || event.evidence)) return null
  const tooLong = typeof event.text === 'string' && event.text.length > limit
  if (!tooLong && bytesOf(event) <= limit) return null
  const { computer, place } = where()
  const says = `${SHORTENED} The whole text is still on ${named(computer)}, in ${place}.`
  const text = event.text ?? ''
  const answer = Math.min(bytesOf(text), LEAST_ANSWER)
  const short = event.evidence ? withShorterResult({ ...event, text: `\n\n${RESULT_SHORTENED}` }, limit - answer) : event
  const roomWith = words => limit - bytesOf({ ...short, text: `\n\n${words}` })
  if (event.evidence && bytesOf(text) - 2 <= roomWith(RESULT_SHORTENED)) return { ...short, text: [text, RESULT_SHORTENED].filter(Boolean).join('\n\n') }
  const room = roomWith(says)
  return room < 0 ? null : { ...short, text: [closedStart(text, room), says].filter(Boolean).join('\n\n') }
}

export function smaller(event, { computer, place, job = false }) {
  const at = named(computer)
  const form = { seq: event.seq, ...SMALLEST[event.type](event, { at, place, job }), ...some({ messages: event.messages }) }
  return isDeepStrictEqual(form, JSON.parse(JSON.stringify(event))) ? null : form
}

export const holdsAnswer = (event, place) => event.type === 'question' || (event.type === 'done' && !isShort(event, place) && !isShortened(event, place) && !holdsNothing(event))

export function answerText(event, { folder, names = [] }) {
  const results = JOB_RESULTS.filter(name => event[name] !== undefined).map(name => JSON.stringify(event[name], null, 2))
  const files = event.files?.length ? [[`Files in ${folder}:`, ...names].join('\n')] : []
  return `${[event.text, ...files, ...results].filter(Boolean).join('\n\n')}\n`
}
