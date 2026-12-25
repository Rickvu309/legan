import { existsSync } from 'node:fs'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { UsageError } from './report.mjs'

const isRecord = value => typeof value === 'object' && value !== null && !Array.isArray(value)

export const erasedPath = out => join(out, 'erased.json')

export async function readErased(out) {
  if (!existsSync(erasedPath(out))) return {}
  const text = await readFile(erasedPath(out), 'utf8')
  let list = null
  try {
    list = JSON.parse(text)
  } catch {}
  if (list?.version !== 1 || !isRecord(list.accounts) || !Object.values(list.accounts).every(isRecord)) {
    throw new UsageError(`The list of erased accounts, ${erasedPath(out)}, is damaged or of an unknown version. Nothing was copied or deleted, and the list was not changed. Repair it, then run this again.`)
  }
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

const since = ({ rehearsedAt, startedAt, erasedAt }) => Date.parse(erasedAt ?? startedAt ?? rehearsedAt)

export const erasedSince = async out => Object.values(await readErased(out)).map(since)

export async function forgetErased(out, isOver) {
  const accounts = await readErased(out)
  const kept = Object.entries(accounts).filter(([, entry]) => (entry.startedAt && !entry.erasedAt) || !isOver(since(entry), Boolean(entry.erasedAt)))
  if (kept.length < Object.keys(accounts).length) await writeErased(out, Object.fromEntries(kept))
}
