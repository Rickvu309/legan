import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { changedSince, messagesSince } from '../diff.mjs'

export const summary = 'a new migration that drops or renames a table or column carries a Destructive-migration trailer'
export const fix = 'ship the expand step first and drop or rename in a later PR once nothing reads the old shape. When the drop is decided, add the line "Destructive-migration: <file>" for each file to a commit message on this branch, and say why in the PR body.'
export const needsBase = true

const MIGRATION = /^server\/src\/(?:modules\/[^/]+|platform)\/migrations\/[^/]+\.sql$/
const KEEP = '(?:constraint|default|not\\s+null|identity|expression)\\b'
const RULES = [
  { name: 'drops a table', test: s => /\bdrop\s+table\b/.test(s) },
  { name: 'drops a column', test: s => /^alter\s+table\b/.test(s) && new RegExp(`\\bdrop\\s+(?!${KEEP})`).test(s.replace(/\balter\s+column\s+\S+\s+drop\b/g, '')) },
  { name: 'renames a table or column', test: s => /^alter\s+table\b/.test(s) && /\brename\b/.test(s) },
]

export function destructive(sql) {
  const statements = sql.replace(/'(?:[^']|'')*'/g, "''").replace(/"(?:[^"]|"")*"/g, 'x').toLowerCase().split(';').map(s => s.trim().replace(/\s+/g, ' '))
  return RULES.filter(rule => statements.some(rule.test)).map(rule => rule.name)
}

export function marked(messages) {
  return new Set([...messages.matchAll(/^Destructive-migration:[ \t]*(\S+)[ \t]*$/gim)].map(m => m[1]))
}

export function check({ root, base }) {
  const added = changedSince(root, base).filter(c => c.status === 'A' && MIGRATION.test(c.path)).map(c => c.path)
  if (!added.length) return []
  const decided = marked(messagesSince(root, base))
  return added.flatMap(path => {
    const found = destructive(readFileSync(join(root, path), 'utf8'))
    if (!found.length || decided.has(path)) return []
    return [`${path} ${found.join(' and ')} with no "Destructive-migration: ${path}" line in a commit message.`]
  })
}
