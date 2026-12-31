import { readFileSync } from 'node:fs'

const [oldPath, newPath] = process.argv.slice(2)
const oldBody = JSON.parse(readFileSync(oldPath, 'utf8'))
const newBody = JSON.parse(readFileSync(newPath, 'utf8'))
const diffs = []

function walk(a, b, path) {
  if (diffs.length > 80) return
  if (JSON.stringify(a) === JSON.stringify(b)) return
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) diffs.push(`${path} length ${a.length} vs ${b.length}`)
    for (let i = 0; i < Math.max(a.length, b.length); i++) walk(a[i], b[i], `${path}[${i}]`)
    return
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) walk(a[key], b[key], `${path}.${key}`)
    return
  }
  diffs.push(`${path}: ${JSON.stringify(a)?.slice(0, 180)} != ${JSON.stringify(b)?.slice(0, 180)}`)
}

function recordOf(body) {
  const { poll: _poll, ...rest } = body
  const copy = structuredClone(rest)
  for (const part of Object.values(copy)) {
    if (part?.poll) delete part.poll.version
    if (part?.poll) delete part.poll.takes
  }
  return copy
}

walk(recordOf(oldBody), recordOf(newBody), 'run')
const takes = kind => {
  const found = []
  for (const [name, part] of Object.entries(kind)) {
    if (part?.poll?.takes) found.push(`${name}:${JSON.stringify(part.poll.takes)}`)
  }
  return found
}
console.log(`old version ${JSON.stringify(oldBody.claude?.poll?.version)} new version ${JSON.stringify(newBody.claude?.poll?.version)}`)
console.log(`old takes ${takes(oldBody).join(' ')}`)
console.log(`new takes ${takes(newBody).join(' ')}`)
if (diffs.length) {
  console.log(diffs.join('\n'))
  process.exit(1)
}
console.log('closed runs match, apart from the runner version and takesMessages')
