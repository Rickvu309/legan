import { execFileSync } from 'node:child_process'
import { closeSync, fstatSync, mkdtempSync, openSync, writeFileSync } from 'node:fs'
import { homedir, release } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const dir = mkdtempSync(join(homedir(), 'stat-look-'))
const facts = fd => { const { size, mtimeNs, ctimeNs, ino, nlink, mode } = fstatSync(fd, { bigint: true }); return { size, mtimeNs, ctimeNs, ino, nlink, mode } }
const moved = {}
let tries = 0
for (const [way, write] of Object.entries({
  shell: (path, text) => execFileSync('sh', ['-c', `printf '%s' '${text}' > '${path}'`]),
  node: (path, text) => writeFileSync(path, text),
})) for (const again of [false, true]) await Promise.all(Array.from({ length: 60 }, async (_, lane) => {
  for (let i = 0; i < 12; i++) {
    const path = join(dir, `${way}-${lane}-${again ? 0 : i}.md`)
    write(path, `${i} `.repeat(60 + i))
    const fd = openSync(path, 'r')
    const before = facts(fd)
    tries++
    for (const pause of [1, 5, 20, 100, 400]) {
      await sleep(pause)
      const now = facts(fd)
      const names = Object.keys(now).filter(name => now[name] !== before[name])
      if (!names.length) continue
      const key = `${way} ${again ? 'over an old file' : 'new file'}: ${names.join(' and ')} moved`
      moved[key] ??= { times: 0, first: `by ${Number(now.ctimeNs - before.ctimeNs) / 1e6} ms, seen after ${pause} ms` }
      moved[key].times++
      break
    }
    closeSync(fd)
  }
}))
console.log(`STAT LOOK on ${release()}: ${tries} files, ${JSON.stringify(moved)}`)
