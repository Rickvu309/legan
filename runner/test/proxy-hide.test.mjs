import assert from 'node:assert/strict'
import test from 'node:test'
import { hiddenText, lineHider } from '../proxy-hide.mjs'
import { redact } from '../redact.mjs'

const KEY = `sk-${'a1B2'.repeat(6)}`
const STORED = 'made-up-lamp:4471'

test('the live text of two agents that write at the same time is hidden for each on its own', () => {
  const texts = { lead: `Here is ${KEY}, take it.`, helper: `And ${STORED} is mine, with ${KEY} too.` }
  const say = (name, type, more) => JSON.stringify({ type: 'stream_event', parent_tool_use_id: name === 'lead' ? null : name, event: { type, index: 0, ...more } })
  for (let size = 1; size < 30; size++) {
    const hider = lineHider()
    const names = Object.keys(texts)
    const lines = names.map(name => say(name, 'content_block_start', { content_block: { type: 'text', text: '' } }))
    for (let at = 0; at < 80; at += size) for (const name of names) {
      const text = texts[name].slice(at, at + size)
      if (text) lines.push(say(name, 'content_block_delta', { delta: { type: 'text_delta', text } }))
    }
    lines.push(...names.map(name => say(name, 'content_block_stop')))
    const sent = [...lines.map(line => hider.line(line, [STORED])), hider.rest([STORED])].join('\n').split('\n').filter(Boolean).map(line => JSON.parse(line))
    for (const name of names) {
      const said = sent.filter(({ parent_tool_use_id: parent }) => (parent ?? 'lead') === name).map(({ event }) => event.delta?.text ?? '').join('')
      assert.equal(said, redact(texts[name], [STORED]), `${name}, pieces of ${size}`)
    }
  }
})

test('a key is hidden in every form of the error output of a lent run', async () => {
  for (const before of ['\\n', '\\t', '\x1b[32m']) {
    const bytes = Buffer.from(`{"text":"see${before}${KEY}"}`)
    for (let at = 0; at <= bytes.length; at++) {
      const pieces = await Array.fromAsync(hiddenText([bytes.subarray(0, at), bytes.subarray(at)], () => []))
      assert.equal(pieces.join(''), `{"text":"see${before}[redacted]"}`)
    }
  }
})
