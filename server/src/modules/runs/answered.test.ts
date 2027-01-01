import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId } from '../../platform/index.ts'
import { resumeFrom, type Past } from './answered.ts'

const item = (i: number) => `\n\n<github-evidence pull="7" item="${i}" author="ada">\n> comment-${i} ${'x'.repeat(4000)}\n</github-evidence>`

test('answers take priority over whole GitHub items on both paths and count the items left', () => {
  const prompt = 'x'.repeat(493_000) + item(1) + item(2) + '\n\n<language-sample>sample</language-sample>'
  const past: Past = {
    id: newId('run'), state: 'waiting_input', prompt, other_prompt: 'second ' + prompt,
    work: { action: 'build', order: 'o', key: 'WO-1', attempt: 1, title: 'Job', repository: 'github.com/a/b', account: 'a', proxy: null },
    question: 'Which one?', message: 'Attempt 1', machine_id: null, ended_at: null, unfinished: null, code_start: null,
  }
  const answer = 'a'.repeat(100_000)
  const result = resumeFrom([past], answer, { computer: 'Studio', now: new Date(), without: null, carriesPull: true })
  for (const text of [result.prompt, result.otherPrompt!]) {
    assert.ok(text.length <= 600_000)
    assert.ok(text.endsWith(answer))
    assert.match(text, /comment-1/)
    assert.doesNotMatch(text, /comment-2/)
    assert.equal(text.split('</github-evidence>').length, 2)
  }
  assert.equal(result.work.resumed?.githubKept, 1)
})

test('an answer must fit the longest continuation before waiting for unfinished code', () => {
  const now = new Date()
  const past: Past = {
    id: newId('run'), state: 'waiting_input', prompt: '', other_prompt: null,
    work: { action: 'build', order: 'o', key: 'WO-1', attempt: 1, title: 'Job', repository: 'github.com/a/b', account: 'a', proxy: null },
    question: 'Which one?', message: 'Attempt 1', machine_id: null, ended_at: now, unfinished: null, code_start: null,
  }
  const answer = 'The first.'
  const options = { computer: 'Desk', now, without: null, carriesPull: true }
  const space = 600_000 - resumeFrom([past], answer, options).prompt.length
  past.prompt = 'x'.repeat(space)
  assert.throws(() => resumeFrom([past], answer, options), { code: 'answer_too_long' })
  past.prompt = 'x'.repeat(space - item(1).length) + item(1)
  const waiting = resumeFrom([past], answer, options)
  assert.equal(waiting.work.resumed?.githubKept, 0)
  past.unfinished = { commit: 'd'.repeat(40), until: new Date(now.getTime() + 60_000).toISOString() }
  const arrived = resumeFrom([past], answer, options, waiting.work.resumed)
  assert.equal(arrived.work.resumed?.githubKept, 0)
  assert.ok(arrived.otherPrompt && arrived.otherPrompt.length <= 600_000)
})
