import { createHmac, randomBytes } from 'node:crypto'
import { ownKey } from './account-keys.mjs'

const LENGTH = 12

export function providerName({ home, place } = {}) {
  const random = () => randomBytes(LENGTH / 2).toString('hex')
  const kept = () => {
    try { return createHmac('sha256', ownKey(home)).update(`provider ${place}`).digest('hex').slice(0, LENGTH) } catch { return random() }
  }
  return `legan_${home ? kept() : random()}`
}
