import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, isAbsolute, join, normalize } from 'node:path'
import { RUNTIME_MODES } from '../nx.mjs'

export const summary = 'Nx stays inert and safe: no daemon, no cloud, no inferred package scripts, one project registry that holds every package, no cache on live targets'
export const fix = 'keep nx.json at the settings this check names, define projects only in ci/nx/projects.json (never a project.json or a root package.json) and register every apps/, packages/ and services/ package there, tagging lane:static the ones the static lane runs, give every target an explicit cache, inputs, outputs and a plain node ci/nx/task.mjs <dir> <command>, keep build, deploy, checks, server:test, site:build and ci:checks uncached, keep Nx out of ci/ops, site/scripts, runner/install and the server image, and keep ts-packwerk at one version in app and server.'

export const NX_DIR = 'ci/nx'
export const REGISTRY = 'ci/nx/projects.json'
export const PLUGIN = './ci/nx/plugin.cjs'
export const NEVER_CACHED_NAMES = ['build', 'deploy', 'checks']
export const NEVER_CACHED_IDS = ['server:test', 'site:build', 'ci:checks']
export const GUARDED_DEFAULTS = ['build', 'deploy', 'checks', 'test']
export const BANNED = [
  { pattern: /\bnx\s+reset\b/, name: 'nx reset' },
  { pattern: /\bnx\s+watch\b/, name: 'nx watch' },
  { pattern: /\bnx\s+affected\b/, name: 'nx affected' },
  { pattern: /\bNX_CACHE_DIRECTORY\b/, name: 'NX_CACHE_DIRECTORY' },
  { pattern: /\bcacheDirectory\b/, name: 'cacheDirectory' },
]
const BANNED_EXEMPT = ['ci/nx.mjs', 'ci/checks/nx.mjs']
export const SHIPPING = ['ci/ops/', 'site/scripts/', 'site/package.json', 'runner/install/', 'runner/package.json', 'server/Dockerfile', 'server/.dockerignore']
const READS_NX = /\bnx\b|\bNX_/
const OPERATIONAL = /\.(?:mjs|cjs|js|json|ya?ml|sh)$/
const TASK_COMMAND = /^node ci\/nx\/task\.mjs (\S+) (\S.*)$/
const SHELL_SYNTAX = /[`'"$&|;<>()\\*?{}!#~]/
const RUNTIME_COMMAND = /^node ci\/nx\.mjs (\S+)(?: (\S+))?$/
const PINNED = /^\d+\.\d+\.\d+$/
const TAG = /^[a-z0-9-]+:[a-z0-9-]+$/
export const PACKAGE_ROOT = /^(apps|packages|services)\/[^/]+$/

const readJson = (root, file) => JSON.parse(readFileSync(join(root, file), 'utf8'))
const isDirectory = path => {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}
const insideRepo = dir => !isAbsolute(dir) && !normalize(dir).startsWith('..')

export function nxJsonProblems(nx) {
  const problems = []
  const expect = (ok, message) => ok || problems.push(`nx.json: ${message}`)
  expect(nx.useDaemonProcess === false, 'useDaemonProcess must be false, so no worktree starts a daemon or file watcher')
  expect(nx.neverConnectToCloud === true, 'neverConnectToCloud must be true')
  expect(nx.useInferencePlugins === false, 'useInferencePlugins must be false')
  expect(nx.analytics === false, 'analytics must be false')
  expect(nx.tui?.enabled === false, 'tui.enabled must be false')
  expect(nx.maxCacheSize !== undefined && nx.maxCacheSize !== '', 'maxCacheSize must be set, so the shared cache stays bounded')
  expect(!('cacheDirectory' in nx) && !nx.tasksRunnerOptions?.default?.options?.cacheDirectory, 'cacheDirectory must not be set: it takes every worktree out of the shared ~/.nx cache')
  expect(!nx.nxCloudId && !nx.nxCloudAccessToken, 'nxCloudId and nxCloudAccessToken must not be set')
  const js = nx.pluginsConfig?.['@nx/js'] ?? {}
  for (const key of ['analyzeSourceFiles', 'analyzeLockfile', 'analyzePackageJson']) expect(js[key] === false, `pluginsConfig["@nx/js"].${key} must be false`)
  const plugins = (nx.plugins ?? []).map(p => typeof p === 'string' ? p : p?.plugin)
  expect(plugins.includes(PLUGIN), `plugins must include ${PLUGIN}`)
  for (const name of GUARDED_DEFAULTS) expect(nx.targetDefaults?.[name]?.cache !== true, `targetDefaults.${name} must not turn the cache on`)
  return problems
}

export function runtimeProblems(input, where, root) {
  if (!input || typeof input !== 'object' || !('runtime' in input)) return []
  const m = RUNTIME_COMMAND.exec(input.runtime)
  if (!m) return [`${where}: runtime input "${input.runtime}" must be node ci/nx.mjs <mode>, a mode that always prints one line and exits 0`]
  const [, mode, arg] = m
  if (!RUNTIME_MODES.includes(mode)) return [`${where}: runtime input "${input.runtime}" names no mode of ci/nx.mjs; it takes ${RUNTIME_MODES.join(', ')}`]
  if (mode === 'installed') return arg && insideRepo(arg) && isDirectory(join(root, arg)) ? [] : [`${where}: runtime input "${input.runtime}" must name a package folder in the repo`]
  return arg ? [`${where}: runtime input "${input.runtime}" takes no argument`] : []
}

const dependencyCycle = projects => {
  const deps = new Map(projects.map(p => [p.name, p.implicitDependencies ?? []]))
  const state = new Map()
  const visit = (name, path) => {
    if (state.get(name) === 'done') return null
    if (state.get(name) === 'open') return [...path.slice(path.indexOf(name)), name]
    state.set(name, 'open')
    for (const dep of deps.get(name) ?? []) {
      const cycle = deps.has(dep) ? visit(dep, [...path, name]) : null
      if (cycle) return cycle
    }
    state.set(name, 'done')
    return null
  }
  for (const name of deps.keys()) {
    const cycle = visit(name, [])
    if (cycle) return cycle
  }
  return null
}

export function targetProblems(id, target, { root, namedInputs }) {
  const problems = []
  const where = `${REGISTRY} ${id}`
  const name = id.slice(id.indexOf(':') + 1)
  if (typeof target.cache !== 'boolean') problems.push(`${where}: cache must be set to true or false`)
  if ((NEVER_CACHED_NAMES.includes(name) || NEVER_CACHED_IDS.includes(id)) && target.cache === true) problems.push(`${where}: must never be cached, it builds, deploys or reads live state`)
  if (!Array.isArray(target.inputs) || !target.inputs.length) problems.push(`${where}: inputs must list everything the command reads`)
  if (!Array.isArray(target.outputs)) problems.push(`${where}: outputs must be declared, [] when it writes nothing`)
  if (target.cache === true && (!Array.isArray(target.inputs) || !target.inputs.length || !Array.isArray(target.outputs))) problems.push(`${where}: a cached target must declare its inputs and outputs`)
  const command = TASK_COMMAND.exec(target.command ?? '')
  if (!command) problems.push(`${where}: command must be node ci/nx/task.mjs <dir> <command>, so the task runs in the closed environment`)
  else {
    const [, dir, rest] = command
    if (!insideRepo(dir) || !isDirectory(join(root, dir))) problems.push(`${where}: ${dir} is not a folder in the repo`)
    if (SHELL_SYNTAX.test(rest)) problems.push(`${where}: command "${rest}" uses shell syntax; the launcher takes a plain command and its arguments`)
  }
  for (const input of Array.isArray(target.inputs) ? target.inputs : []) {
    if (typeof input === 'string' && !input.startsWith('{')) {
      const named = input.replace(/^\^/, '')
      if (!Object.hasOwn(namedInputs, named)) problems.push(`${where}: input "${input}" is not a namedInputs entry in nx.json`)
    }
    problems.push(...runtimeProblems(input, where, root))
  }
  return problems
}

export function registryProblems(registry, { root, namedInputs = {} }) {
  const problems = []
  if (!Number.isInteger(registry.cacheEpoch) || registry.cacheEpoch < 1) problems.push(`${REGISTRY}: cacheEpoch must be a whole number from 1; raise it to retire every cached result`)
  const projects = Array.isArray(registry.projects) ? registry.projects : []
  if (!projects.length) problems.push(`${REGISTRY}: projects must be a non-empty list`)
  const names = new Set()
  const roots = new Set()
  for (const p of projects) {
    if (!p.name) problems.push(`${REGISTRY}: a project has no name`)
    else if (names.has(p.name)) problems.push(`${REGISTRY}: the name ${p.name} is used twice`)
    names.add(p.name)
    if (roots.has(p.root)) problems.push(`${REGISTRY}: the root ${p.root} is used twice`)
    roots.add(p.root)
    if (!p.root || !insideRepo(p.root) || !isDirectory(join(root, p.root))) problems.push(`${REGISTRY} ${p.name}: root ${p.root} is not a folder in the repo`)
    if (!p.targets || typeof p.targets !== 'object' || Array.isArray(p.targets)) problems.push(`${REGISTRY} ${p.name}: targets must be an object, {} when it has none`)
    problems.push(...tagProblems(p))
  }
  for (const p of projects) {
    for (const dep of p.implicitDependencies ?? []) {
      if (dep === p.name) problems.push(`${REGISTRY} ${p.name}: depends on itself`)
      else if (!names.has(dep)) problems.push(`${REGISTRY} ${p.name}: depends on ${dep}, which is no project`)
    }
    if (p.targets && typeof p.targets === 'object' && !Array.isArray(p.targets)) {
      for (const [target, spec] of Object.entries(p.targets)) problems.push(...targetProblems(`${p.name}:${target}`, spec, { root, namedInputs }))
    }
  }
  const cycle = dependencyCycle(projects)
  if (cycle) problems.push(`${REGISTRY}: implicitDependencies loop: ${cycle.join(' -> ')}`)
  return problems
}

export function tagProblems(project) {
  const where = `${REGISTRY} ${project.name}`
  if (project.tags === undefined) return []
  if (!Array.isArray(project.tags)) return [`${where}: tags must be a list`]
  const problems = project.tags.filter(tag => typeof tag !== 'string' || !TAG.test(tag)).map(tag => `${where}: tag ${JSON.stringify(tag)} must be kind:value in lowercase letters, digits and dashes, such as lane:static`)
  if (project.tags.includes('lane:static')) {
    if (!PACKAGE_ROOT.test(project.root ?? '')) problems.push(`${where}: only a package under apps/, packages/ or services/ may be tagged lane:static; ${project.root} has its own lane`)
    if (!Object.values(project.targets ?? {}).some(target => target.cache === true)) problems.push(`${where}: tagged lane:static but has no cached target, so the static lane would run nothing for it`)
  }
  return problems
}

export function unregisteredProblems(files, registry) {
  const roots = new Set((registry.projects ?? []).map(p => p.root))
  return files
    .filter(file => basename(file) === 'package.json' && PACKAGE_ROOT.test(file.slice(0, -'/package.json'.length)))
    .map(file => file.slice(0, -'/package.json'.length))
    .filter(dir => !roots.has(dir))
    .map(dir => `${dir}/package.json is a package with no project in ${REGISTRY}; register ${dir} there with its tags, implicitDependencies and targets, so lanes, boundaries and the cache see it`)
}

export function packwerkProblems(app, server) {
  const version = pkg => pkg?.dependencies?.['ts-packwerk'] ?? pkg?.devDependencies?.['ts-packwerk']
  const [a, s] = [version(app), version(server)]
  if (!a || !s) return [`ts-packwerk must be a dependency of both app/package.json and server/package.json (app ${a ?? 'none'}, server ${s ?? 'none'})`]
  return a === s ? [] : [`ts-packwerk is ${a} in app/package.json but ${s} in server/package.json; boundaries must run one version`]
}

export function bannedProblems(files, read) {
  const problems = []
  for (const file of files) {
    if (BANNED_EXEMPT.includes(file) || /\.test\.[cm]?js$/.test(file)) continue
    if (basename(file) === 'package.json') {
      let scripts = {}
      try {
        scripts = JSON.parse(read(file)).scripts ?? {}
      } catch {
        continue
      }
      for (const [name, command] of Object.entries(scripts)) {
        for (const banned of BANNED) if (banned.pattern.test(command)) problems.push(`${file} script ${name} uses ${banned.name}`)
      }
      continue
    }
    if (!(file.startsWith('ci/') || file.startsWith('.github/workflows/')) || !OPERATIONAL.test(file)) continue
    const text = read(file)
    for (const banned of BANNED) if (banned.pattern.test(text)) problems.push(`${file} uses ${banned.name}`)
  }
  return problems
}

export function shippingProblems(files, read) {
  return files
    .filter(file => SHIPPING.some(entry => entry.endsWith('/') ? file.startsWith(entry) : file === entry) && !/\.test\.[cm]?js$/.test(file))
    .filter(file => READS_NX.test(read(file)))
    .map(file => `${file} mentions Nx, but deploy, rollback, the server image and the site and runner builds must work the same at a commit from before Nx`)
}

export function layoutProblems(files, root) {
  const problems = []
  for (const file of files.filter(f => basename(f) === 'project.json')) problems.push(`${file} defines an Nx project; define it in ${REGISTRY}, or Nx infers every script in the package.json next to it`)
  if (existsSync(join(root, 'package.json'))) problems.push('package.json at the repo root: Nx would treat the packages as one workspace and infer their scripts')
  const ignored = existsSync(join(root, '.gitignore')) ? readFileSync(join(root, '.gitignore'), 'utf8').split('\n').map(l => l.trim()) : []
  if (!ignored.includes('/.nx/')) problems.push('.gitignore must list /.nx/, where Nx is installed')
  return problems
}

export function toolsProblems(root) {
  const problems = []
  if (!existsSync(join(root, NX_DIR, 'bun.lock'))) problems.push(`${NX_DIR}/bun.lock is missing; run bun install --lockfile-only --cwd ${NX_DIR}`)
  const tools = readJson(root, `${NX_DIR}/package.json`)
  const deps = { ...tools.dependencies, ...tools.devDependencies }
  if (!PINNED.test(deps.nx ?? '')) problems.push(`${NX_DIR}/package.json must pin nx to an exact version, not ${deps.nx ?? 'nothing'}`)
  for (const name of Object.keys(deps)) if (name !== 'nx') problems.push(`${NX_DIR}/package.json may hold only nx, not ${name}`)
  return problems
}

export function check({ root }) {
  for (const file of ['nx.json', REGISTRY, `${NX_DIR}/package.json`]) {
    if (!existsSync(join(root, file))) return [`${file} is missing`]
  }
  let nx, registry
  try {
    nx = readJson(root, 'nx.json')
    registry = readJson(root, REGISTRY)
  } catch (error) {
    return [`nx.json or ${REGISTRY} is not valid JSON: ${error.message}`]
  }
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' }).split('\0')
    .filter(f => f && !/(^|\/)node_modules\//.test(f) && existsSync(join(root, f)))
  const namedInputs = nx.namedInputs ?? {}
  const read = file => readFileSync(join(root, file), 'utf8')
  const pkg = file => existsSync(join(root, file)) ? readJson(root, file) : null
  return [
    ...nxJsonProblems(nx),
    ...Object.entries(namedInputs).flatMap(([name, inputs]) => (Array.isArray(inputs) ? inputs : []).flatMap(input => runtimeProblems(input, `nx.json namedInputs.${name}`, root))),
    ...registryProblems(registry, { root, namedInputs }),
    ...unregisteredProblems(files, registry),
    ...layoutProblems(files, root),
    ...toolsProblems(root),
    ...packwerkProblems(pkg('app/package.json'), pkg('server/package.json')),
    ...bannedProblems(files, read),
    ...shippingProblems(files, read),
  ]
}
