import { fileURLToPath } from 'node:url'

const GUARD = `--require=${JSON.stringify(fileURLToPath(new URL('only-made-up.cjs', import.meta.url)))}`

export function nodeOptions(...own) {
  const given = [process.env.NODE_OPTIONS, ...own].filter(Boolean).join(' ')
  return [GUARD, ...given.split(GUARD).map(part => part.trim()).filter(Boolean)].join(' ')
}
