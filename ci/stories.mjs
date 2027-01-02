import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, posix } from 'node:path'
import { A11Y_WIDTH, readsA11y } from '../app/scripts/a11y-width.mjs'

export const STORY_GLOBS = ['../src/**/*.mdx', '../src/**/*.stories.@(ts|tsx)', '../scripts/flows/*.stories.jsx']
export const STORY_LANES = ['stories', 'a11y', 'parity']
export const MAX_SHARDS = { stories: 36, parity: 30 }
export const PER_SHARD = { stories: 180, parity: 165 }
export const A11Y_COST = 0.5
export const SHARE_LIMIT = 0.6
const SCANNED = ['app/src', 'app/.storybook', 'app/scripts/flows']
const PREVIEW = 'app/.storybook/preview.jsx'
const DOCS_PAGE = 'app/.storybook/PartDocs.jsx'
const APP_ENTRIES = ['app/index.html', 'app/login.html', 'app/choose.html', 'app/unsent.html', 'app/oauth.html']
export const PRODUCT_ALIASES = { 'app/src/pagePacks.ts': 'app/src/pagePacks.lazy.ts' }
const CODE = /\.(m?js|jsx|ts|tsx)$/
const RESOLVE_EXTENSIONS = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.json', '/index.ts', '/index.tsx', '/index.js', '/index.jsx']
export const RUNS_EVERY_STORY = [
  { why: 'it is Storybook configuration', match: p => p.startsWith('app/.storybook/') },
  { why: 'it is a story check script', match: p => p.startsWith('app/scripts/') && !p.startsWith('app/scripts/flows/') },
  { why: 'Storybook serves it as a static file', match: p => p.startsWith('app/public/') || p.startsWith('app/src/design-system/fonts/') },
  { why: 'it configures the build', match: p => /^app\/(package\.json|bun\.lock|vite\.config\.js)$/.test(p) },
  { why: 'it is CI code or configuration', match: p => p.startsWith('ci/') || p.startsWith('.github/') },
]
export const INERT = [/\.test\.(m?js|jsx|ts|tsx)$/, /\.d\.ts$/, /\.md$/, /\/fonts\/[\w-]+-OFL\.txt$/, /(^|\/)pack(_todo)?\.yml$/, /\/testing\/(client|deletes|drivePage|invitations|request|unsent)\.ts$/, /^app\/src\/lib\/remote\/storedForm\.json$/]
export const VIRTUAL = {
  'virtual:legan-themes': ['app/src/design-system/tokens/tokens.css'],
  'virtual:legan-page-routes': ['app/src/pages/*/index.tsx', 'app/src/pages/*/feature.json'],
  'virtual:legan-parts': [
    'app/src/design-system/**/*.@(js|jsx|ts|tsx)', 'app/.storybook/examples/*.@(jsx|tsx)', 'app/.storybook/preview.jsx',
    'app/src/pages/**/*.stories.@(js|jsx|ts|tsx)', 'app/src/pages/**/feature.json', 'app/src/auth/**/*.stories.@(js|jsx|ts|tsx)', 'app/src/choose/**/*.stories.@(js|jsx|ts|tsx)', 'app/src/unsent/**/*.stories.@(js|jsx|ts|tsx)', 'app/src/oauth/**/*.stories.@(js|jsx|ts|tsx)',
  ],
}

export function globRegExp(pattern) {
  let out = ''
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]
    if (c === '*' && pattern[i + 1] === '*' && pattern[i + 2] === '/') { out += '(?:.*/)?'; i += 2 }
    else if (c === '*') out += '[^/]*'
    else if (c === '@' && pattern[i + 1] === '(') {
      const end = pattern.indexOf(')', i)
      out += '(?:' + pattern.slice(i + 2, end).split('|').map(escape).join('|') + ')'
      i = end
    } else if (c === '{') {
      const end = pattern.indexOf('}', i)
      out += '(?:' + pattern.slice(i + 1, end).split(',').map(escape).join('|') + ')'
      i = end
    } else out += escape(c)
  }
  return new RegExp('^' + out + '$')
}
const escape = s => s.replace(/[.+?^$()|[\]\\]/g, '\\$&')

function names(clause) {
  const body = clause.trim()
  if (!body) return '*'
  if (body.includes('*')) return '*'
  const out = []
  const braces = body.match(/\{([^}]*)\}/)
  const outside = body.replace(/\{[^}]*\}/, '').replace(/,/g, ' ').trim()
  if (outside) out.push('default')
  for (const part of braces?.[1].split(',') ?? []) {
    const name = part.trim().split(/\s+as\s+/)[0].trim()
    if (name) out.push(name)
  }
  return out
}

export function scan(text, kind) {
  const deps = []
  if (kind === 'css') {
    for (const m of text.matchAll(/@import\s+(?:url\(\s*)?['"]?([^'")\s;]+)/g)) deps.push({ spec: m[1], names: '*' })
    for (const m of text.matchAll(/url\(\s*['"]?([^'")\s]+)/g)) if (!/^(data:|https?:|#)/.test(m[1])) deps.push({ spec: m[1], names: '*', leaf: true })
    return { deps, reexports: [], stars: [], dynamic: [] }
  }
  if (kind === 'html') {
    for (const m of text.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)=["']([^"']+)["']/g)) if (!/^(https?:|data:)/.test(m[1])) deps.push({ spec: m[1], names: '*' })
    return { deps, reexports: [], stars: [], dynamic: [] }
  }
  const reexports = []
  const stars = []
  const dynamic = []
  const lead = String.raw`(?:^|[;}\n])[ \t]*`
  for (const m of text.matchAll(new RegExp(lead + String.raw`import\s+(?!type\b)([\w$*{}\s,]+?)\s+from\s*['"]([^'"\n]+)['"]`, 'g'))) {
    deps.push({ spec: m[2], names: names(m[1]) })
  }
  for (const m of text.matchAll(new RegExp(lead + String.raw`import\s*['"]([^'"\n]+)['"]`, 'g'))) deps.push({ spec: m[1], names: '*' })
  for (const m of text.matchAll(new RegExp(lead + String.raw`export\s+(\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*['"]([^'"\n]+)['"]`, 'g'))) {
    if (m[1] === '*') { stars.push(m[2]); continue }
    const star = m[1].match(/^\*\s+as\s+([\w$]+)/)
    if (star) { reexports.push({ name: star[1], spec: m[2], from: '*' }); continue }
    for (const part of m[1].slice(1, -1).split(',')) {
      const [from, as = from] = part.trim().split(/\s+as\s+/).map(s => s.trim())
      if (from) reexports.push({ name: as, spec: m[2], from })
    }
  }
  for (const m of text.matchAll(/\bimport\(\s*(?:(['"])([^'"\n]+)\1|([^)\s]))/g)) {
    if (m[2]) deps.push({ spec: m[2], names: '*' })
    else dynamic.push(m[0])
  }
  for (const m of text.matchAll(/import\.meta\.glob(?:<[\w$]+>)?\(\s*(\[[^\]]*\]|(['"])[^'"\n]+\2)\s*(?:,\s*(\{[^}]*\}))?\s*\)/g)) {
    const patterns = [...m[1].matchAll(/['"]([^'"\n]+)['"]/g)].map(p => p[1])
    deps.push({ glob: patterns, names: '*', leaf: /query:\s*['"]\?raw/.test(m[3] ?? '') })
  }
  for (const m of text.matchAll(/\bimport\.meta\.glob(?:<[\w$]+>)?\(\s*[^'"[\s]/g)) dynamic.push(m[0])
  for (const m of text.matchAll(/new URL\(\s*['"]([^'"\n]+)['"]\s*,\s*import\.meta\.url\s*\)/g)) deps.push({ spec: m[1], names: '*', leaf: true })
  return { deps, reexports, stars, dynamic }
}

function walk(root, dir, out) {
  const abs = join(root, dir)
  if (!existsSync(abs)) return out
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.') && dir !== 'app') continue
    const path = posix.join(dir, entry.name)
    if (entry.isDirectory()) walk(root, path, out)
    else out.push(path)
  }
  return out
}

const kindOf = path => path.endsWith('.css') ? 'css' : path.endsWith('.html') ? 'html' : CODE.test(path) || path.endsWith('.mdx') ? 'code' : 'data'

export function buildGraph(root) {
  const files = new Set(SCANNED.flatMap(dir => walk(root, dir, [])))
  for (const path of walk(root, 'app/public', [])) files.add(path)
  if (existsSync(join(root, 'app'))) {
    for (const entry of readdirSync(join(root, 'app'), { withFileTypes: true })) if (entry.isFile()) files.add('app/' + entry.name)
  }
  const all = [...files].sort()
  const stories = all.filter(p => STORY_GLOBS.some(g => globRegExp(posix.join('app/.storybook', g)).test(p)))
  const modules = new Map()
  const globs = []
  const read = path => {
    if (modules.has(path)) return modules.get(path)
    const kind = kindOf(path)
    const parsed = kind === 'data' ? { deps: [], reexports: [], stars: [], dynamic: [] } : scan(readFileSync(join(root, path), 'utf8'), kind)
    const resolve = spec => {
      const clean = spec.split('?')[0]
      if (clean.startsWith('virtual:')) return VIRTUAL[clean] ? clean : null
      if (!clean.startsWith('.') && !clean.startsWith('/')) return undefined
      const base = clean.startsWith('/') ? posix.join('app/public', clean) : posix.join(posix.dirname(path), clean)
      for (const ext of RESOLVE_EXTENSIONS) if (files.has(base + ext)) return base + ext
      if (clean.startsWith('/') && files.has(posix.join('app', clean))) return posix.join('app', clean)
      return null
    }
    const node = { path, kind, deps: [], reexports: new Map(), stars: [], unresolved: [] }
    const unresolved = node.unresolved
    for (const d of parsed.deps) {
      if (d.glob) {
        const positive = d.glob.filter(g => !g.startsWith('!')).map(g => globRegExp(posix.join(posix.dirname(path), g)))
        const negative = d.glob.filter(g => g.startsWith('!')).map(g => globRegExp(posix.join(posix.dirname(path), g.slice(1))))
        const match = p => positive.some(r => r.test(p)) && !negative.some(r => r.test(p))
        globs.push({ owner: path, match })
        for (const p of all) if (match(p)) node.deps.push({ path: p, names: '*', leaf: d.leaf })
        continue
      }
      const target = resolve(d.spec)
      if (target === undefined) continue
      if (target === null) unresolved.push(`${path} imports ${d.spec}`)
      else node.deps.push({ path: target, names: d.names, leaf: d.leaf })
    }
    for (const r of parsed.reexports) {
      const target = resolve(r.spec)
      if (target === null) unresolved.push(`${path} re-exports ${r.spec}`)
      else if (target) node.reexports.set(r.name, { path: target, from: r.from })
    }
    for (const spec of parsed.stars) {
      const target = resolve(spec)
      if (target === null) unresolved.push(`${path} re-exports ${spec}`)
      else if (target) node.stars.push(target)
    }
    for (const call of parsed.dynamic) unresolved.push(`${path} has ${call}…, which the scanner cannot follow`)
    modules.set(path, node)
    return node
  }
  for (const [name, patterns] of Object.entries(VIRTUAL)) {
    const regs = patterns.map(globRegExp)
    const match = p => regs.some(r => r.test(p))
    modules.set(name, { path: name, kind: 'virtual', deps: all.filter(match).map(p => ({ path: p, names: '*', leaf: true })), reexports: new Map(), stars: [], unresolved: [] })
    globs.push({ owner: name, match })
  }
  for (const path of all) if (kindOf(path) !== 'data') read(path)

  const closure = (start, narrow, stop = new Set()) => {
    const seen = new Map()
    const leaves = new Set()
    const queue = [[start, '*']]
    while (queue.length) {
      const [path, want] = queue.pop()
      if (stop.has(path)) continue
      const had = seen.get(path)
      const asked = narrow && want !== '*' ? want : '*'
      if (had === '*' || (had && asked !== '*' && asked.every(n => had.has(n)))) continue
      seen.set(path, asked === '*' ? '*' : new Set([...(had ?? []), ...asked]))
      const node = modules.get(path)
      if (!node) continue
      if (!had) for (const d of node.deps) d.leaf ? leaves.add(d.path) : queue.push([d.path, d.names])
      for (const [name, r] of node.reexports) if (asked === '*' || asked.includes(name)) queue.push([r.path, r.from === '*' ? '*' : [r.from]])
      const rest = asked === '*' ? '*' : asked.filter(n => !node.reexports.has(n))
      if (rest === '*' || rest.length) for (const star of node.stars) queue.push([star, rest])
    }
    return new Set([...seen.keys(), ...leaves])
  }
  const reach = (start, stop) => {
    const full = closure(start, false, stop)
    return new Set([...closure(start, true, stop), ...[...full].filter(p => kindOf(p) !== 'code')])
  }
  const storyReach = new Map(stories.map(s => [s, reach(s)]))
  const everyStory = files.has(PREVIEW) ? reach(PREVIEW, new Set([DOCS_PAGE])) : new Set()
  const docsPage = files.has(DOCS_PAGE) ? reach(DOCS_PAGE) : new Set()
  for (const p of everyStory) docsPage.delete(p)
  const appReach = new Set(APP_ENTRIES.filter(p => files.has(p)).flatMap(entry => [...closure(entry, false)]))
  for (let grew = true; grew;) {
    grew = false
    for (const [from, to] of Object.entries(PRODUCT_ALIASES)) {
      if (!appReach.has(from) || appReach.has(to) || !files.has(to)) continue
      for (const p of closure(to, false)) appReach.add(p)
      grew = true
    }
  }
  const reached = new Set([...everyStory, ...docsPage, ...appReach, ...[...storyReach.values()].flatMap(r => [...r])])
  const unresolved = [...reached].flatMap(p => modules.get(p)?.unresolved ?? [])
  const reachOf = (path, stop) => modules.has(path) || files.has(path) ? reach(path, stop) : new Set()
  return { files: all, stories, storyReach, everyStory, docsPage, appReach, reached, unresolved, globs, reachOf }
}

const META = /^(?:const meta\b|export default \{)/m
const titleOf = text => text.slice(Math.max(0, text.search(META))).match(/\btitle:\s*['"]([^'"]+)['"]/)?.[1]

const kebab = name => name.replace(/([a-z0-9])(?=[A-Z])|([A-Za-z])(?=\d)/g, '$&-').toLowerCase()

function csf(root, path) {
  const text = readFileSync(join(root, path), 'utf8')
  if (path.endsWith('.mdx')) return { title: null, stories: 0, docs: 1, exact: true }
  const title = titleOf(text) ?? null
  const exports = [...text.matchAll(/^export\s+const\s+([A-Z][\w$]*)/gm)].map(m => m[1])
  const id = text.match(/^  id: ['"]([^'"]+)['"]/m)?.[1] ?? null
  return { id, title, exports, stories: exports.length, docs: 1, exact: !!title && exports.length > 0 }
}

export function estimate(root, files, docs, width = A11Y_WIDTH) {
  const counts = { stories: 0, a11y: 0, parity: 0 }
  for (const file of files) {
    const c = csf(root, file)
    if (!c.exact) {
      counts.stories += Math.max(1, c.stories) + c.docs
      counts.a11y += Math.max(1, c.stories)
      counts.parity += Math.max(1, c.stories)
      continue
    }
    counts.stories += c.stories + (docs ? 0 : c.docs)
    if (!c.title) continue
    counts.parity += c.title.startsWith('Pages/') ? c.stories : 0
    counts.a11y += c.exports.filter(name => readsA11y({ id: `${c.id}--${kebab(name)}`, title: c.title, playground: name === 'Playground' }, width)).length
  }
  return counts
}

export const shardsFor = (lane, count) => Math.max(1, Math.min(MAX_SHARDS[lane], Math.ceil(count / PER_SHARD[lane])))
const costs = counts => ({ stories: counts.stories + A11Y_COST * counts.a11y, parity: counts.parity })

const toImportPath = p => './' + p.slice('app/'.length)
const every = reason => ({ all: true, reason })

const INLINE_NAME = /^\s*(?:export\s+(?:const|let)\s+([A-Z][\w$]*)\b.*?\b(?:name|storyName)\s*:|([A-Z][\w$]*)\.storyName\s*=)\s*(['"`])((?:\\.|(?!\3)[^\\])*)\3/gm

export function storyIds(text, path) {
  if (path.endsWith('.mdx')) return { meta: text.match(/<Meta\b[^>]*>/)?.[0] ?? '', exports: [] }
  const named = text.split('\n').filter(line => /\b(tags|includeStories|excludeStories)\s*:|^\s*(id|name)\s*:|^\s*export\s*(\{|default\b.*\b(id|name)\s*:)/.test(line)).map(line => line.trim())
  return {
    meta: [titleOf(text) ?? '', ...named, ...[...text.matchAll(INLINE_NAME)].map(m => `${m[1] ?? m[2]}=${m[4]}`)].join('\n'),
    exports: [...text.matchAll(/^export\s+(?:const|let|function)\s+([A-Z][\w$]*)/gm)].map(m => m[1]),
  }
}

export function sameIds(before, after, path) {
  if (typeof before !== 'string' || typeof after !== 'string') return false
  const [was, now] = [storyIds(before, path), storyIds(after, path)]
  return was.meta === now.meta && String(was.exports.toSorted()) === String(now.exports.toSorted())
}

const CATALOG = 'virtual:legan-parts'
const PAGE_STORY = /^app\/src\/(pages|auth)\/.*\.stories\.(js|jsx|ts|tsx)$/

export function selectStories(paths, root, build = buildGraph, before = null) {
  if (!paths) return every('could not read the diff')
  for (const p of paths) {
    const rule = RUNS_EVERY_STORY.find(r => r.match(p))
    if (rule) return every(`${p} changed and ${rule.why}`)
  }
  const appPaths = paths.filter(p => p.startsWith('app/'))
  if (!appPaths.length) return { all: false, files: [], docs: false, because: [], total: 0 }
  let graph
  try {
    graph = build(root)
  } catch (e) {
    return every(`the story graph failed to build: ${String(e.message).split('\n')[0]}`)
  }
  if (graph.unresolved.length) return every(`the story graph cannot follow ${graph.unresolved[0]}`)
  const picked = new Set()
  const because = new Set()
  let docs = false
  const owners = p => graph.globs.filter(g => g.match(p)).map(g => g.owner)
  const beyond = new Map()
  const beyondCatalog = start => beyond.get(start) ?? beyond.set(start, graph.reachOf(start, new Set([CATALOG]))).get(start)
  for (const p of appPaths) {
    if (graph.everyStory.has(p)) return every(`${p} changed and every story loads it through ${PREVIEW}`)
    const story = graph.stories.includes(p) || STORY_GLOBS.some(g => globRegExp(posix.join('app/.storybook', g)).test(p))
    const exists = graph.files.includes(p)
    if (!exists && !story && INERT.some(r => r.test(p))) continue
    const kept = story && before && sameIds(before(p), exists ? readFileSync(join(root, p), 'utf8') : null, p)
    const pastCatalog = kept && PAGE_STORY.test(p) && !!graph.reachOf
    const sources = [p, ...owners(p).filter(o => !(pastCatalog && o === CATALOG))]
    const reaches = (start, reach) => pastCatalog && reach.has(CATALOG)
      ? sources.some(s => beyondCatalog(start).has(s))
      : sources.some(s => reach.has(s))
    if (sources.some(s => graph.everyStory.has(s))) return every(`${p} changed and every story loads it through ${PREVIEW}`)
    let hit = false
    if (reaches(DOCS_PAGE, graph.docsPage)) { docs = true; hit = true }
    if (story) {
      hit = true
      if (!kept) docs = true
    }
    for (const [file, reach] of graph.storyReach) {
      if (reaches(file, reach)) { picked.add(file); hit = true }
    }
    if (hit) { because.add(p); continue }
    if (INERT.some(r => r.test(p))) continue
    if (!exists) continue
    if (graph.appReach.has(p)) continue
    return every(`${p} is in no story's import graph and not on the list of files that cannot change a story`)
  }
  const total = graph.stories.length
  if (picked.size > total * SHARE_LIMIT) return every(`${picked.size} of ${total} story files are affected, over the ${Math.round(SHARE_LIMIT * 100)}% where running everything costs the same`)
  return { all: false, files: [...picked].sort().map(toImportPath), docs, because: [...because].sort(), total }
}

export function plan(selection, root, lanes = []) {
  if (selection.all) return lanes.includes('server') ? { stories: 16, parity: 14 } : { ...MAX_SHARDS }
  const files = selection.files.map(p => 'app/' + p.slice(2))
  const counts = estimate(root, files, selection.docs)
  if (selection.docs) {
    counts.stories += countDocs(root)
    counts.a11y += 1
  }
  return Object.fromEntries(Object.entries(costs(counts)).map(([lane, n]) => [lane, n ? shardsFor(lane, n) : 0]))
}

function countDocs(root) {
  return SCANNED.flatMap(dir => walk(root, dir, [])).filter(p => STORY_GLOBS.some(g => globRegExp(posix.join('app/.storybook', g)).test(p))).length
}

export function describe(selection) {
  if (!selection) return null
  if (selection.all) return `Stories: every story, because ${selection.reason}`
  if (!selection.files.length && !selection.docs) return 'Stories: none, no story imports a changed file'
  const docs = selection.docs ? ' and every docs page' : ''
  const list = selection.because.slice(0, 5).join(', ') + (selection.because.length > 5 ? ` and ${selection.because.length - 5} more` : '')
  return `Stories: ${selection.files.length} of ${selection.total} story files${docs}, selected by ${list}`
}
