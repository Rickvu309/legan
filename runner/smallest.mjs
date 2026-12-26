import { isDeepStrictEqual } from 'node:util'
import { EVENT_BYTES } from './copy.mjs'

const NOT_SHOWN = 'Legan couldn’t store this step.'
const SHORTENED = 'This answer was too long for Legan, so it is shortened here.'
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
const isShortened = ({ text }, place) => {
  const last = text?.slice(text.lastIndexOf('\n') + 1)
  return !!last?.startsWith(SHORTENED) && last.includes(place)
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
  started: ({ sessionId, model, read }) => some({ type: 'started', sessionId, model, read }),
  step: ({ id }) => ({ type: 'step', id, tool: 'Legan', label: NOT_SHOWN, detail: '' }),
  stepDone: ({ id, ok }) => ({ type: 'stepDone', id, ok }),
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
const bytesOf = value => Buffer.byteLength(JSON.stringify(value))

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

export function shortened(event, where, limit = EVENT_BYTES) {
  if (event.type !== 'done' || !event.text) return null
  const tooLong = typeof event.text === 'string' && event.text.length > limit
  if (!tooLong && bytesOf(event) <= limit) return null
  const { computer, place } = where()
  const says = `${SHORTENED} The whole text is still on ${named(computer)}, in ${place}.`
  const room = limit - bytesOf({ ...event, text: `\n\n${says}` })
  return room < 0 ? null : { ...event, text: [closedStart(event.text, room), says].filter(Boolean).join('\n\n') }
}

export function smaller(event, { computer, place, job = false }) {
  const at = named(computer)
  const form = { seq: event.seq, ...SMALLEST[event.type](event, { at, place, job }) }
  return isDeepStrictEqual(form, JSON.parse(JSON.stringify(event))) ? null : form
}

export const holdsAnswer = (event, place) => event.type === 'question' || (event.type === 'done' && !isShort(event, place) && !isShortened(event, place) && !holdsNothing(event))

export function answerText(event, { folder, names = [] }) {
  const results = JOB_RESULTS.filter(name => event[name] !== undefined).map(name => JSON.stringify(event[name], null, 2))
  const files = event.files?.length ? [[`Files in ${folder}:`, ...names].join('\n')] : []
  return `${[event.text, ...files, ...results].filter(Boolean).join('\n\n')}\n`
}
