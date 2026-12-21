import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { changes } from '../../changes.mjs'
import { buildGraph, RUNS_EVERY_STORY } from '../../stories.mjs'
import { coverage, GROUPS, testMap } from '../../tests.mjs'

export const lanesOf = paths => changes(paths).lanes

export function sharedLanes(ours, theirs) {
  const mine = new Set(lanesOf(ours))
  return lanesOf(theirs).filter(lane => mine.has(lane))
}

export const REPOSITORY_CHECKS = ['ci/comments.mjs', 'ci/checks.mjs', 'ci/checks/', 'ci/seams.mjs']
const EXPORTED = ['app', 'ci', '.agents']
export const TREE_PREFIX = 'legan-land-tree-'
export const TREE_MAX_AGE_MS = 24 * 60 * 60 * 1000

const under = (path, entries) => entries.some(entry => entry.endsWith('/') ? path.startsWith(entry) : path === entry)
const isApp = path => path.startsWith('app/')
const isServer = path => path.startsWith('server/')
const isRunner = path => path.startsWith('runner/')
const inGroup = path => GROUPS.some(group => path.startsWith(group.folder))
const isTooling = path => inGroup(path) || path.startsWith('.github/')
const serverPart = path => path.match(/^server\/src\/modules\/[^/]+\//)?.[0] ?? 'server/'
const contract = path => ['server', 'stories'].every(lane => lanesOf([path]).includes(lane))

function laneLink(a, b) {
  const [lane] = sharedLanes([a], [b])
  return lane ? `${a} and ${b} both run the ${lane} lane` : null
}

function appLink(a, b, graph) {
  if (graph.broken) return `the import graph is unreadable: ${graph.broken}`
  for (const p of [a, b]) {
    const rule = RUNS_EVERY_STORY.find(r => r.match(p))
    if (rule) return `${p} reaches every story`
    if (graph.everyStory.has(p)) return `every story loads ${p}`
  }
  const unknown = [a, b].find(p => !graph.known.has(p))
  if (unknown) {
    const lanes = laneLink(a, b)
    return lanes && `${unknown} is not in the import graph, and ${lanes}`
  }
  if (graph.reachOf(a).has(b)) return `${a} imports ${b}`
  if (graph.reachOf(b).has(a)) return `${b} imports ${a}`
  return null
}

const isCode = path => /\.(m?js|jsx?|tsx?)$/.test(path)

function groupLink(a, b, { tests, codeFolderOf, toolReach }) {
  for (const p of [a, b]) if (under(p, REPOSITORY_CHECKS)) return `${p} checks every file`
  if (!isTooling(a) || !isTooling(b)) return null
  const workflow = [a, b].find(p => p.startsWith('.github/'))
  if (workflow) return `${workflow} runs the ci tools`
  if (toolReach(a).has(b)) return `${a} imports ${b}`
  if (toolReach(b).has(a)) return `${b} imports ${a}`
  const closeTests = p => tests.filter(t => t.files.has(p) || posix.dirname(p) + '/' === t.home || p.startsWith(t.own)).map(t => t.test)
  for (const [data, other] of [[a, b], [b, a]]) {
    if (isCode(data) || closeTests(data).length) continue
    const folder = codeFolderOf(data)
    return other.startsWith(folder) && (isCode(other) || posix.dirname(other) === posix.dirname(data)) ? `${other} is in ${folder}, which runs ${data}` : null
  }
  const testsOf = p => {
    const close = closeTests(p)
    return close.length ? close : tests.filter(t => under(p, t.covers)).map(t => t.test)
  }
  const [mine, theirs] = [a, b].map(testsOf)
  for (const [p, found] of [[a, mine], [b, theirs]]) if (!found.length) return `${p} is in no test's map`
  const shared = mine.find(test => theirs.includes(test))
  return shared ? `${shared} tests both ${a} and ${b}` : null
}

function backendLink(a, b) {
  if (isServer(a) && isServer(b)) {
    const [one, two] = [serverPart(a), serverPart(b)]
    if (one === 'server/' || two === 'server/') return `${one === 'server/' ? a : b} is shared server code`
    return one === two ? `both change ${one}` : null
  }
  if (isRunner(a) && isRunner(b)) return 'both change runner/'
  if ((isServer(a) || isServer(b)) && (isRunner(a) || isRunner(b))) return 'the runner talks to the server'
  const client = [a, b].find(p => p.startsWith('app/src/lib/remote/'))
  if (client) return `${client} calls the server`
  const shared = [a, b].find(contract)
  return shared ? `${shared} is shared by the server and the app` : null
}

export function link(a, b, tree) {
  if (a === b) return `both change ${a}`
  if (!lanesOf([a]).length || !lanesOf([b]).length) return null
  if (isApp(a) && isApp(b)) return appLink(a, b, tree.graph())
  if (isTooling(a) || isTooling(b)) return groupLink(a, b, tree)
  if (isServer(a) || isServer(b) || (isRunner(a) && isRunner(b))) return backendLink(a, b)
  return laneLink(a, b)
}

export function related(ours, theirs, tree) {
  for (const b of theirs) for (const a of ours) {
    const reason = link(a, b, tree)
    if (reason) return reason
  }
  return null
}

export function readGraph(build) {
  let graph
  try {
    graph = build()
  } catch (e) {
    return { broken: `it failed to build: ${String(e.message).split('\n')[0]}` }
  }
  if (graph.unresolved.length) return { broken: `it cannot follow ${graph.unresolved[0]}` }
  const reaches = new Map()
  const reachOf = path => {
    if (!reaches.has(path)) reaches.set(path, graph.reachOf(path))
    return reaches.get(path)
  }
  return { everyStory: graph.everyStory, known: new Set(graph.files), reachOf }
}

export const closeCover = ({ test, covers }) => ({
  test,
  covers,
  files: new Set(covers.filter(entry => !entry.endsWith('/'))),
  home: GROUPS.some(group => group.folder === posix.dirname(test) + '/') ? null : posix.dirname(test) + '/',
  own: test.replace(/\.test\.mjs$/, '/'),
})

export function sweepTrees({ folder = tmpdir(), now = Date.now(), maxAge = TREE_MAX_AGE_MS } = {}) {
  let names = []
  try {
    names = readdirSync(folder).filter(name => name.startsWith(TREE_PREFIX))
  } catch {
    return 0
  }
  let removed = 0
  for (const name of names) {
    const at = join(folder, name)
    try {
      if (now - statSync(at).mtimeMs <= maxAge) continue
      rmSync(at, { recursive: true, force: true })
      removed += 1
    } catch {
      continue
    }
  }
  return removed
}

export function treeReader(root) {
  const folders = []
  let held = { key: null, tree: null }
  const git = (args, input) => spawnSync('git', args, { cwd: root, input, maxBuffer: 2 ** 30 })
  const unpack = tree => {
    const folder = mkdtempSync(join(tmpdir(), TREE_PREFIX))
    folders.push(folder)
    const names = git(['ls-tree', '--name-only', tree]).stdout.toString().split('\n')
    const wanted = EXPORTED.filter(name => names.includes(name))
    if (!wanted.length) return folder
    const archive = git(['archive', '--format=tar', tree, ...wanted])
    if (archive.status !== 0) throw new Error(`git archive failed: ${archive.stderr.toString().trim()}`)
    const unpacked = spawnSync('tar', ['-x', '-C', folder], { input: archive.stdout, maxBuffer: 2 ** 30 })
    if (unpacked.status !== 0) throw new Error(`tar failed: ${unpacked.stderr.toString().trim()}`)
    return folder
  }
  const lazy = tree => {
    let folder, graph, tests
    const here = () => (folder ??= unpack(tree))
    const tools = new Map()
    const toolReach = path => {
      const group = GROUPS.find(g => path.startsWith(g.folder))
      if (!tools.has(path)) tools.set(path, group && isCode(path) && existsSync(join(here(), path)) ? new Set(coverage(here(), path, group).covers.filter(entry => !entry.endsWith('/') && entry !== path)) : new Set())
      return tools.get(path)
    }
    const codeFolderOf = path => {
      const group = GROUPS.find(g => path.startsWith(g.folder))?.folder ?? ''
      let folder = posix.dirname(path)
      while (folder + '/' !== group && folder !== '.') {
        const at = join(here(), folder)
        if (existsSync(at) && readdirSync(at).some(isCode)) break
        folder = posix.dirname(folder)
      }
      return folder === '.' ? '' : folder + '/'
    }
    return {
      graph: () => (graph ??= readGraph(() => buildGraph(here()))),
      get tests() { return (tests ??= testMap(here()).flatMap(group => group.tests).map(closeCover)) },
      codeFolderOf,
      toolReach,
    }
  }
  const close = () => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
  }
  return {
    at(main, head) {
      const key = `${main} ${head}`
      if (held.key === key) return held.tree
      close()
      const merged = git(['merge-tree', '--write-tree', main, head]).stdout.toString().split('\n')[0]
      held = { key, tree: lazy(/^[0-9a-f]{40,64}$/.test(merged) ? merged : `${main}^{tree}`) }
      return held.tree
    },
    close,
  }
}

export function newerInArea(git, { base, main, head, tree }) {
  const ours = git('diff', '--name-only', '--no-renames', base, head).split('\n').filter(Boolean)
  const commits = git('log', '--reverse', '--format=%H%x09%s', `${base}..${main}`).split('\n').filter(Boolean)
  return commits.flatMap(line => {
    const [sha, subject] = line.split('\t')
    const theirs = git('diff', '--name-only', '--no-renames', `${sha}^`, sha).split('\n').filter(Boolean)
    const reason = related(ours, theirs, tree)
    return reason ? [{ sha, subject, reason, pull: subject.match(/\(#(\d+)\)\s*$/)?.[1] ?? null }] : []
  })
}
