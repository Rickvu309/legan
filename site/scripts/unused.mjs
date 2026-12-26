import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export function unusedFiles(dist) {
  const names = readdirSync(dist)
  const read = name => readFileSync(join(dist, name), 'utf8')
  const used = new Set()
  const waiting = names.filter(name => name.endsWith('.html'))
  while (waiting.length) {
    const text = read(waiting.pop())
    for (const name of names.filter(name => !used.has(name) && text.includes(name))) {
      used.add(name)
      if (/\.(js|css)$/.test(name)) waiting.push(name)
    }
  }
  return names.filter(name => /\.(js|css|webp|png|svg)$/.test(name) && !used.has(name))
}
