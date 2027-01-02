import { randomBytes } from 'node:crypto'
import { linkSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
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

export const isKey = key => typeof key === 'string' && /^[0-9a-f]{64}$/.test(key)

export function ownKey(home) {
  const file = join(home.home, OWN_KEY)
  const read = () => {
    try { return readFileSync(file, 'utf8') } catch (error) { if (error.code === 'ENOENT') return null; throw error }
  }
  const saved = read()
  if (isKey(saved)) return saved
  home.ensure()
  const temp = `${file}.${process.pid}.tmp`
  try {
    writeFileSync(temp, randomBytes(32).toString('hex'), { mode: 0o600 })
    if (saved === null) linkSync(temp, file)
    else renameSync(temp, file)
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  } finally {
    rmSync(temp, { force: true })
  }
  const key = read()
  if (!isKey(key)) throw new Error(`${file} could not be written.`)
  return key
}
