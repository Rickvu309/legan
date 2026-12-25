import assert from 'node:assert/strict'
import { test } from 'node:test'
import { channelPath, movedChannel } from './moved.ts'

for (const kind of ['email', 'telegram']) {
  test(`the old address of ${kind} leads to its page under Bot, with its query and hash`, () => {
    const old = `/settings/connections/${kind}`
    assert.equal(movedChannel(old, ''), channelPath(kind))
    assert.equal(movedChannel(`${old}?from=mail&next=%2Fbot`, '#held'), `/bot/${kind}?from=mail&next=%2Fbot#held`)
  })

  test(`the old address of ${kind} inside a hash does not repeat itself`, () => {
    const old = `/settings/connections/${kind}?from=mail`
    assert.equal(movedChannel(old, `#${old}`), `/bot/${kind}?from=mail`)
  })
}
