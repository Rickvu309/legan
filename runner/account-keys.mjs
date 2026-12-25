import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const OWN_KEY = 'accounts.key'
export const SHARED_KEY = 'accounts.shared-key'
const LEFT_BEHIND = /^accounts\.(?:shared-)?key\.\d+\.tmp$/
const HEX = /[0-9a-f]{64}/gi
const WRITTEN = /"key"\s*:\s*"((?:\\.|[^"\\]){8,})"/g

export const holdsAccountKey = name => name === OWN_KEY || name === SHARED_KEY || LEFT_BEHIND.test(name)

const plain = written => { try { return [written, JSON.parse(`"${written}"`)] } catch { return [written] } }

export const ownKeys = home => readFileSync(join(home, OWN_KEY), 'utf8').match(HEX) ?? []
export const sharedKeys = home => [...readFileSync(join(home, SHARED_KEY), 'utf8').matchAll(WRITTEN)].flatMap(([, written]) => plain(written))
