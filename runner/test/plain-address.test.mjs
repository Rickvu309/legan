import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { isIP } from 'node:net'
import test from 'node:test'
import { onTailnet, plainAddress } from '../tailscale.mjs'

test('an address is read the same in each of its forms, and what is too long to be one is none', () => {
  const longest = 'FD7A:115C:A1E0:0000:0000:0000:0000:0001'
  for (const [said, plain] of [['100.64.0.1', '100.64.0.1'], ['::ffff:100.64.0.1', '100.64.0.1'], ['::FFFF:100.64.0.1%en0', '100.64.0.1'], [longest, longest.toLowerCase()], [`${longest}%a-long-interface`, longest.toLowerCase()], [`${longest}/128`, `${longest.toLowerCase()}/128`], [null, '']]) assert.equal(plainAddress(said), plain)
  assert.ok(isIP(plainAddress(longest)) && onTailnet(`${longest}%a-long-interface`))
  const tooLong = `100.64.0.1%${'a'.repeat(64)}`
  assert.deepEqual([plainAddress(tooLong), onTailnet(tooLong)], ['', false])
})
