import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { gunzipSync } from 'node:zlib'

const mismatch = 'The installed legan-deck-engine differs from the archive, so the server’s packages must be installed again.'

function deckEngineProblem(server) {
  const installed = join(server, 'node_modules/legan-deck-engine')
  if (!existsSync(installed)) return null

  const files = new Map()
  for (const entry of readdirSync(installed, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue
    const path = join(entry.parentPath, entry.name)
    const name = relative(installed, path).split(sep).join('/')
    if (name !== '.bun-tag' && !name.startsWith('node_modules/')) files.set(`package/${name}`, path)
  }

  const tar = gunzipSync(readFileSync(join(server, 'vendor/legan-deck-engine.tgz')))
  let longName
  for (let offset = 0; tar[offset];) {
    const header = tar.subarray(offset, offset + 512)
    const size = parseInt(header.toString('ascii', 124, 136), 8)
    offset += 512
    const content = tar.subarray(offset, offset + size)
    offset += Math.ceil(size / 512) * 512
    const type = header.toString('ascii', 156, 157)
    if (type === 'L') {
      longName = content.toString('utf8').replace(/\0$/, '')
      continue
    }
    const name = longName ?? header.toString('utf8', 0, 100).replace(/\0.*$/, '')
    longName = undefined
    if (type === '5') continue
    if (type !== '0' && type !== '\0') return "The check of legan-deck-engine can't read its archive."
    const path = files.get(name)
    if (!path || !content.equals(readFileSync(path))) return mismatch
    files.delete(name)
  }
  return files.size ? mismatch : null
}

export function checkDeckEngine(server) {
  const problem = deckEngineProblem(server)
  if (problem) {
    process.stderr.write(`${problem}\n`)
    process.exit(1)
  }
}

if (import.meta.main) checkDeckEngine(process.argv[2] ?? join(import.meta.dirname, '..'))
