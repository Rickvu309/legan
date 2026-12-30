import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createReadStream, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { planBatches, readRegistry, runNxBatch } from '../nx.mjs'

const repoRoot = resolve(import.meta.dirname, '../..')

export const STRACE_ARGS = ['-ff', '-qq', '-y', '-s', '65535', '-e', 'trace=%file']
export const IGNORED = [/(^|\/)node_modules(\/|$)/, /^\.nx(\/|$)/]
export const GIT_IGNORE_RULES = ['.git', '.git/info/exclude']
const PARALLEL = 4
const FD = /^(?:AT_FDCWD|-?\d+)<([\s\S]*)>$/
export const READ_CALLS = ['open', 'openat', 'openat2', 'creat', 'execve', 'execveat', 'readlink', 'readlinkat']
const ESCAPES = { n: 10, t: 9, r: 13, v: 11, f: 12, '\\': 92, '"': 34 }

const escapeRegex = text => text.replace(/[\\^$+.()|[\]]/g, '\\$&')

function globSource(glob) {
  let out = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    const atSegmentStart = i === 0 || glob[i - 1] === '/'
    if (c === '*' && glob[i + 1] === '*' && atSegmentStart && glob[i + 2] === '/') {
      out += '(?:.*/)?'
      i += 2
    } else if (c === '*' && glob[i + 1] === '*' && atSegmentStart && i + 2 === glob.length) {
      out += '.*'
      i += 1
    } else if (c === '*') {
      out += '[^/]*'
      while (glob[i + 1] === '*') i++
    } else if (c === '?') {
      out += '[^/]'
    } else if (c === '{' && glob.indexOf('}', i) > i) {
      const end = glob.indexOf('}', i)
      out += `(?:${glob.slice(i + 1, end).split(',').map(globSource).join('|')})`
      i = end
    } else {
      out += escapeRegex(c)
    }
  }
  return out
}

export const globRegex = glob => new RegExp(`^${globSource(glob)}$`)

const repoGlob = (glob, projectRoot) => {
  if (glob.startsWith('{workspaceRoot}/')) return glob.slice('{workspaceRoot}/'.length)
  if (glob.startsWith('{projectRoot}/')) return `${projectRoot}/${glob.slice('{projectRoot}/'.length)}`
  return null
}

export function inputPatterns(inputs, { namedInputs = {}, projectRoot = '.', seen = [] } = {}) {
  const include = []
  const exclude = []
  for (const input of inputs ?? []) {
    const glob = typeof input === 'string' ? input : input?.fileset
    if (typeof glob !== 'string') continue
    const negated = glob.startsWith('!')
    const body = negated ? glob.slice(1) : glob
    const path = repoGlob(body, projectRoot)
    if (path !== null) {
      (negated ? exclude : include).push(path)
      continue
    }
    if (body.startsWith('^')) throw new Error(`the audit cannot expand ${glob}: no Legan target reads the inputs of its dependencies`)
    if (negated || !Object.hasOwn(namedInputs, body)) throw new Error(`input ${glob} is neither a {workspaceRoot}/ or {projectRoot}/ glob nor a namedInputs entry in nx.json`)
    if (seen.includes(body)) throw new Error(`namedInputs loop: ${[...seen, body].join(' -> ')}`)
    const inner = inputPatterns(namedInputs[body], { namedInputs, projectRoot, seen: [...seen, body] })
    include.push(...inner.include)
    exclude.push(...inner.exclude)
  }
  return { include, exclude }
}

export function decodeString(raw) {
  if (!raw.startsWith('"') || !raw.endsWith('"') || raw.length < 2) return null
  const body = raw.slice(1, -1)
  const bytes = []
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== '\\') {
      bytes.push(...Buffer.from(body[i], 'utf8'))
      continue
    }
    const next = body[i + 1]
    const hex = /^x([0-9a-fA-F]{2})/.exec(body.slice(i + 1))
    const octal = /^[0-7]{1,3}/.exec(body.slice(i + 1))
    if (hex) {
      bytes.push(parseInt(hex[1], 16))
      i += 3
    } else if (octal) {
      bytes.push(parseInt(octal[0], 8))
      i += octal[0].length
    } else {
      bytes.push(ESCAPES[next] ?? next.charCodeAt(0))
      i += 1
    }
  }
  return Buffer.from(bytes).toString('utf8')
}

export function splitArgs(text) {
  const args = []
  let current = ''
  let depth = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      let j = i + 1
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1
      current += text.slice(i, j + 1)
      i = j
    } else if (c === '<' && /^(?:AT_FDCWD|-?\d+)$/.test(current.trim())) {
      const end = text.indexOf('>', i)
      current += text.slice(i, end < 0 ? text.length : end + 1)
      i = end < 0 ? text.length : end
    } else if ('([{'.includes(c)) {
      depth++
      current += c
    } else if (')]}'.includes(c)) {
      if (depth === 0) {
        args.push(current.trim())
        return args
      }
      depth--
      current += c
    } else if (c === ',' && depth === 0) {
      args.push(current.trim())
      current = ''
    } else {
      current += c
    }
  }
  if (current.trim()) args.push(current.trim())
  return args
}

const execArgv = arg => {
  if (!arg?.startsWith('[') || !arg.endsWith(']')) return null
  return splitArgs(arg.slice(1, -1)).map(decodeString).filter(value => value !== null)
}

export function isGitFileList(argv) {
  const bin = argv?.[0] ?? ''
  if (!(bin === 'git' || bin.endsWith('/git'))) return false
  let i = 1
  while (i < argv.length && argv[i] === '-C') i += 2
  const rest = argv.slice(i)
  return (rest.length === 2 && rest[0] === 'rev-parse' && rest[1] === '--show-toplevel')
    || (rest.length === 3 && rest[0] === 'check-ignore' && rest[1] === '-q' && rest[2] === '.')
    || (rest[0] === 'ls-files' && rest.slice(1).every(flag => ['-c', '-o', '-co', '-z', '--cached', '--others', '--exclude-standard'].includes(flag)))
}

function traceReader(cwd) {
  const accesses = []
  let here = cwd
  let gitFileList = false
  return {
    accesses,
    line(text) {
      const call = /^(?:\d+ +)?(\w+)\((.*)$/.exec(text)
      if (!call) return
      const [, name, rest] = call
      const args = splitArgs(rest)
      if (name === 'execve' && / = 0$/.test(text)) gitFileList = isGitFileList(execArgv(args[1]))
      for (const arg of args) {
        const at = /^AT_FDCWD<([\s\S]*)>$/.exec(arg)
        if (at) here = at[1]
      }
      const read = READ_CALLS.includes(name)
      args.forEach((arg, i) => {
        const value = decodeString(arg)
        if (value === null) return
        const fd = i > 0 ? FD.exec(args[i - 1]) : null
        const entry = fd
          ? { path: value === '' ? fd[1] : resolve(fd[1], value), read }
          : i === 0 && value !== '' ? { path: resolve(here, value), read } : null
        if (entry) accesses.push(gitFileList ? { ...entry, gitFileList: true } : entry)
      })
      if (name === 'chdir' && / = 0$/.test(text)) {
        const target = decodeString(args[0] ?? '')
        if (target) here = resolve(here, target)
      }
    },
  }
}

export function tracedPaths(text, { cwd }) {
  const reader = traceReader(cwd)
  for (const line of text.split('\n')) reader.line(line)
  return reader.accesses
}

export async function tracedPathsFromFile(path, { cwd }) {
  const reader = traceReader(cwd)
  let leftover = ''
  for await (const chunk of createReadStream(path, { encoding: 'utf8' })) {
    leftover += chunk
    const lines = leftover.split('\n')
    leftover = lines.pop()
    for (const line of lines) reader.line(line)
  }
  reader.line(leftover)
  return reader.accesses
}

const isFile = path => {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

export const repoFile = (root, path) => {
  const rel = relative(root, path)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null
  const file = rel.split(sep).join('/')
  return IGNORED.some(re => re.test(file)) || !isFile(path) ? null : file
}

export function undeclaredAccesses(accesses, { root, files, include, exclude = [], outputs = [] }) {
  const declared = include.map(globRegex)
  const excluded = exclude.map(globRegex)
  const written = outputs.map(glob => new RegExp(`^${globSource(glob)}(?:/.*)?$`))
  const reads = new Set()
  const probes = new Set()
  const touched = new Set()
  const gitRules = new Set()
  for (const { path, read, gitFileList } of accesses) {
    const file = repoFile(root, path)
    if (!file || written.some(re => re.test(file))) continue
    touched.add(file)
    if (GIT_IGNORE_RULES.includes(file) || (gitFileList && /^\.git(\/|$)/.test(file))) {
      gitRules.add(file)
      continue
    }
    if (files.has(file) && declared.some(re => re.test(file)) && !excluded.some(re => re.test(file))) continue
    ;(read ? reads : probes).add(file)
  }
  return { reads: [...reads].sort(), probes: [...probes].filter(file => !reads.has(file)).sort(), gitRules: [...gitRules].sort(), touched: touched.size }
}

export function cachedTargets(registry, nxJson) {
  return registry.projects.flatMap(project => Object.entries(project.targets ?? {})
    .filter(([, spec]) => spec.cache === true)
    .map(([name, spec]) => {
      const { include, exclude } = inputPatterns(spec.inputs, { namedInputs: nxJson.namedInputs ?? {}, projectRoot: project.root })
      const outputs = (spec.outputs ?? []).map(glob => repoGlob(glob, project.root) ?? glob)
      return { id: `${project.name}:${name}`, command: spec.command, include, exclude, outputs }
    }))
}

export const repoFiles = root => new Set(execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 2 ** 28 }).split('\0').filter(Boolean))

export async function traceCommand(root, command, { strace = 'strace', env = process.env } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-nx-audit-'))
  try {
    const { code, output } = await new Promise(done => {
      const child = spawn(strace, [...STRACE_ARGS, '-o', join(dir, 'trace'), ...command.split(' ')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] })
      const chunks = []
      child.stdout.on('data', chunk => chunks.push(chunk))
      child.stderr.on('data', chunk => chunks.push(chunk))
      child.on('error', error => done({ code: 127, output: error.message }))
      child.on('close', (status, signal) => done({ code: status ?? 1, output: Buffer.concat(chunks).toString('utf8') || `exited with ${status ?? signal}` }))
    })
    const accesses = []
    for (const file of readdirSync(dir)) accesses.push(...await tracedPathsFromFile(join(dir, file), { cwd: root }))
    return { code, output, accesses }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export async function auditTarget(root, target, { files, strace } = {}) {
  const start = performance.now()
  const { code, output, accesses } = await traceCommand(root, target.command, { strace })
  const { reads, probes, gitRules, touched } = undeclaredAccesses(accesses, { root, files, include: target.include, exclude: target.exclude, outputs: target.outputs })
  return { id: target.id, code, output, touched, undeclared: reads, probes, gitRules, ms: performance.now() - start }
}

async function pool(items, size, work) {
  const results = Array.from({ length: items.length })
  let next = 0
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await work(items[i])
    }
  }))
  return results
}

const secs = ms => `${(ms / 1000).toFixed(1)}s`
const indent = text => text.trimEnd().split('\n').slice(-30).map(line => `    ${line}`).join('\n')

async function readAudit(root, targets, log) {
  if (spawnSync('strace', ['-V'], { stdio: 'ignore' }).error) {
    log('strace is not installed, so the read audit cannot run here. Install it (sudo apt-get install strace) or let the nightly nx-fresh workflow run it on CI.')
    return 1
  }
  const files = repoFiles(root)
  const audits = await pool(targets, PARALLEL, target => auditTarget(root, target, { files }))
  let failed = false
  for (const audit of audits) {
    if (audit.code !== 0) {
      failed = true
      log(`fail  ${audit.id}  ${secs(audit.ms)}  exited with ${audit.code} under strace, so its reads cannot be vouched for`)
      log(indent(audit.output))
    } else if (audit.undeclared.length) {
      failed = true
      log(`fail  ${audit.id}  ${secs(audit.ms)}  reads ${audit.undeclared.length} repo file${audit.undeclared.length === 1 ? '' : 's'} its Nx inputs do not declare:`)
      for (const file of audit.undeclared) log(`    ${file}`)
    } else {
      log(`pass  ${audit.id}  ${secs(audit.ms)}  ${audit.touched} repo files touched, every file read is declared${audit.probes.length ? `; ${audit.probes.length} more only checked for existence` : ''}${audit.gitRules.length ? `; reads git ignore rules from ${audit.gitRules.join(' and ')}` : ''}`)
    }
  }
  log(failed
    ? 'A cached check read a file its inputs do not name, so a change to that file would replay a stale result. Add the file to the target inputs in ci/nx/projects.json (or nx.json namedInputs), or stop the check reading it.'
    : `${audits.length} cached target${audits.length === 1 ? '' : 's'}: 0 undeclared reads.`)
  return failed ? 1 : 0
}

export async function freshCompare(root, ids, log, { run = runNxBatch } = {}) {
  let failed = false
  const registry = readRegistry(root)
  for (const batch of planBatches(registry, ids)) {
    const first = await run(root, batch)
    const needsReplay = batch.filter(id => {
      const hit = first.find(t => t.id === id)
      return hit?.ok && !hit.cacheHit
    })
    const second = []
    for (const sub of planBatches(registry, needsReplay)) second.push(...await run(root, sub))
    const live = await run(root, batch, { fresh: true })
    for (const id of batch) {
      const a = second.find(t => t.id === id) ?? first.find(t => t.id === id)
      const b = live.find(t => t.id === id)
      const same = Boolean(a?.cacheHit) && a.code === b.code && a.code === 0 && a.ok && b.ok && !b.cacheHit
      if (!same) failed = true
      log(`${same ? 'same' : 'differ'}  ${id}  cached ${a.status} exit ${a.code}, live ${b.status} exit ${b.code}`)
      if (!same) log(indent(b.output || a.output))
    }
  }
  log(failed ? 'A cached result differs from a live run, did not replay from cache, or a check fails: the cache would replay a result the tree no longer earns. Raise cacheEpoch in ci/nx/projects.json once the inputs are fixed.' : 'Every cached target replayed from the cache and gave the same exit code live.')
  return failed ? 1 : 0
}

export async function main(argv, { root = repoRoot, log = console.log } = {}) {
  let values
  try {
    ({ values } = parseArgs({ args: argv, options: { 'fresh-compare': { type: 'boolean' }, target: { type: 'string' } } }))
  } catch (error) {
    log(`${error.message}\nUsage: node ci/nx.mjs audit [--fresh-compare] [--target <project:target>]`)
    return 2
  }
  const nxJson = JSON.parse(readFileSync(join(root, 'nx.json'), 'utf8'))
  const all = cachedTargets(readRegistry(root), nxJson)
  const targets = values.target ? all.filter(target => target.id === values.target) : all
  if (!targets.length) {
    log(`${values.target} is not a cached target; the cached ones are ${all.map(target => target.id).join(', ')}`)
    return 2
  }
  return values['fresh-compare'] ? freshCompare(root, targets.map(target => target.id), log) : readAudit(root, targets, log)
}
