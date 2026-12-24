import { existsSync } from 'node:fs'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const erasedPath = out => join(out, 'erased.json')

export async function readErased(out) {
  if (!existsSync(erasedPath(out))) return {}
  const list = JSON.parse(await readFile(erasedPath(out), 'utf8'))
  if (list.version !== 1 || typeof list.accounts !== 'object') throw new Error(`Unknown version of ${erasedPath(out)}.`)
  return list.accounts
}

async function writeErased(out, accounts) {
  const partial = `${erasedPath(out)}.partial`
  await writeFile(partial, `${JSON.stringify({ version: 1, accounts }, null, 1)}\n`, { mode: 0o600 })
  await rename(partial, erasedPath(out))
}

export async function noteErased(out, account, times) {
  const accounts = await readErased(out)
  await writeErased(out, { ...accounts, [account]: { ...accounts[account], ...times } })
}

export async function forgetErased(out, isOld) {
  const accounts = await readErased(out)
  const kept = Object.entries(accounts).filter(([, { rehearsedAt, startedAt, erasedAt }]) => (startedAt && !erasedAt) || !isOld(Date.parse(erasedAt ?? rehearsedAt)))
  if (kept.length < Object.keys(accounts).length) await writeErased(out, Object.fromEntries(kept))
}
