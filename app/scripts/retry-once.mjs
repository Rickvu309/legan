import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export const retries = (env = process.env) => Boolean(env.LEGAN_SHAKY_FILE)

export async function onceMore(attempt, failed, env = process.env) {
  const first = await attempt()
  if (!failed(first) || !retries(env)) return { result: first, shaky: null }
  const second = await attempt()
  return failed(second) ? { result: first.owned ? second : first, shaky: null } : { result: second, shaky: first }
}

export const firstLine = error => String(error ?? '').trim().split('\n')[0].slice(0, 300)

export function noteShaky({ lane, name, files, error }, env = process.env) {
  mkdirSync(dirname(env.LEGAN_SHAKY_FILE), { recursive: true })
  appendFileSync(env.LEGAN_SHAKY_FILE, JSON.stringify({ lane, name, files, error: firstLine(error) }) + '\n')
}
