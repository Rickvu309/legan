import { execFileSync } from 'node:child_process'
import { hash, randomUUID } from 'node:crypto'
import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

export function cleanFiles(root, name, version) {
  const dir = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: root, encoding: 'utf8' }).trimEnd()
  const path = join(dir, name)
  const checksum = keys => hash('sha256', JSON.stringify([version, keys]))
  const clean = new Set()
  let previous = new Set()
  try {
    const saved = JSON.parse(readFileSync(path, 'utf8'))
    if (Array.isArray(saved.clean) && saved.checksum === checksum(saved.clean)) previous = new Set(saved.clean)
  } catch {}
  const save = () => {
    const keys = [...clean]
    const temp = `${path}.${randomUUID()}`
    try {
      writeFileSync(temp, JSON.stringify({ checksum: checksum(keys), clean: keys }), { mode: 0o600, flag: 'wx' })
      renameSync(temp, path)
    } catch {
      try { unlinkSync(temp) } catch {}
    }
  }
  return { clean, previous, save }
}

export function scanCache(previous = new Set(), clean = new Set()) {
  function wrap(path, scan) {
    const rule = hash('sha256', JSON.stringify([path, scan.name, readFileSync(path, 'utf8')]))
    return (file, source) => {
      const key = hash('sha256', JSON.stringify([rule, file]) + source)
      if (previous.has(key)) {
        clean.add(key)
        return []
      }
      const problems = scan(file, source)
      if (!problems.length) clean.add(key)
      return problems
    }
  }
  return { wrap, clean, previous }
}

export function localScans(root, env = process.env, { name = 'legan-scans.json', extra = [] } = {}) {
  if (env.CI || env.LEGAN_REUSE_SCANS !== '1') return null
  const requireApp = createRequire(new URL('../app/package.json', import.meta.url))
  const parser = requireApp('oxc-parser/package.json').version
  const version = hash('sha256', JSON.stringify([process.versions, process.platform, process.arch, parser, readFileSync(import.meta.filename, 'utf8'), ...extra]))
  const { previous, clean, save } = cleanFiles(root, name, version)
  const { wrap } = scanCache(previous, clean)
  return { wrap, clean, previous, save }
}
