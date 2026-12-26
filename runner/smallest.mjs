import { isDeepStrictEqual } from 'node:util'

const NOT_SHOWN = 'Legan couldn’t store this step.'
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

export function smaller(event, { computer, place, job = false }) {
  const at = computer ? `“${computer}”` : 'the computer that did the work'
  const form = { seq: event.seq, ...SMALLEST[event.type](event, { at, place, job }) }
  return isDeepStrictEqual(form, JSON.parse(JSON.stringify(event))) ? null : form
}

export const holdsAnswer = (event, place) => event.type === 'question' || (event.type === 'done' && !isShort(event, place) && !holdsNothing(event))

export function answerText(event, { folder, names = [] }) {
  const results = JOB_RESULTS.filter(name => event[name] !== undefined).map(name => JSON.stringify(event[name], null, 2))
  const files = event.files?.length ? [[`Files in ${folder}:`, ...names].join('\n')] : []
  return `${[event.text, ...files, ...results].filter(Boolean).join('\n\n')}\n`
}
