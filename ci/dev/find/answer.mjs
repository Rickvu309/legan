import { posix } from 'node:path'
import { CODE, SOURCE, STEPS, STYLE, isProduct, isSteps, isStory, isTest } from './repo.mjs'

const WIDTH = 130
const clip = (text, width = WIDTH) => {
  const t = text.replace(/\t/g, '  ').trimEnd()
  return t.length > width ? t.slice(0, width - 3) + '...' : t
}
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`
const at = hit => `${hit.file}:${hit.line}`
const byFile = hits => {
  const counts = new Map()
  for (const h of hits) counts.set(h.file, (counts.get(h.file) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}
const unique = list => [...new Set(list)]

export const storyId = (title, exportName) => {
  const kebab = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  const words = exportName.replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/([0-9])([A-Za-z])/g, '$1 $2')
  return `${kebab(title)}--${kebab(words)}`
}

export function kindOf(query) {
  const q = query.trim()
  if (/^\/[\w/:.?=&-]*$/.test(q)) return 'route'
  if (/^(var\()?--[\w-]+\)?$/.test(q)) return 'token'
  if (/^\.-?[A-Za-z_][\w-]*$/.test(q)) return 'class'
  if (/^-?\d*\.?\d+(px|em|rem|ms|s|%|vh|vw)?$/.test(q) || /^#[0-9a-f]{3,8}$/i.test(q) || /^(rgba?|hsla?)\(/.test(q)) return 'value'
  if (/^[a-z0-9-]+--[a-z0-9-]+$/.test(q)) return 'story'
  if (/^[\w.@-]+(\/[\w.@-]+)+\/?$/.test(q) || /^[\w.-]+\.(m?js|jsx|ts|tsx|css|ya?ml|json|md|steps|sql)$/.test(q)) return 'path'
  if (/^[a-z]+$/.test(q)) return 'lower'
  if (/^[A-Za-z_$][\w$]*(-[\w$]+)*$/.test(q)) return 'name'
  return 'words'
}

const prefiltered = (literals, ...patterns) => [
  '-E', '(', ...literals.flatMap(s => ['-e', escapeRe(s)]), ')',
  '--and', '(', ...patterns.flatMap(s => ['-e', s]), ')',
]

const ENCLOSING = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?\s+([A-Za-z_$][\w$]*)|(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:memo\(|forwardRef\(|async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>|class\s+([A-Za-z_$][\w$]*))/

const TOP_CONST = /^(?:export\s+)?(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=/

function enclosing(r, hit) {
  const lines = r.lines(hit.file)
  for (let i = hit.line - 1; i >= 0; i--) {
    const m = ENCLOSING.exec(lines[i]) ?? TOP_CONST.exec(lines[i])
    if (m) return { name: m[1] ?? m[2] ?? m[3], file: hit.file, line: i + 1, text: lines[i] }
  }
  return null
}

const rankDefinition = (hit, name) => {
  let score = 0
  if (/^\s*export\b/.test(hit.text)) score += 4
  if (posix.basename(hit.file).split('.')[0] === name) score += 3
  if (isProduct(hit.file)) score += 2
  if (isTest(hit.file) || isStory(hit.file)) score -= 4
  if (/^\s/.test(hit.text)) score -= 2
  return score
}

async function definitions(r, name, within) {
  const hits = await r.grep(prefiltered([name],
    `(function\\*?|class|interface|type|enum)[[:space:]]+${escapeRe(name)}($|[^[:alnum:]_$])`,
    `(const|let|var)[[:space:]]+${escapeRe(name)}[[:space:]]*[=:]`,
  ), CODE, within)
  return hits.filter(h => !/^\s*(\/\/|\*)/.test(h.text)).sort((a, b) => rankDefinition(b, name) - rankDefinition(a, name))
}

function codeAround(r, file, line, show) {
  const lines = r.lines(file)
  const start = Math.max(1, line)
  const end = Math.min(lines.length, start + show - 1)
  const out = []
  for (let n = start; n <= end; n++) out.push(`  ${String(n).padStart(5)}  ${clip(lines[n - 1], WIDTH - 9)}`)
  return out
}

function ownerLine(r, file) {
  const o = r.owner(file)
  const bits = [o.layer && `layer ${o.layer}`, o.purpose && clip(o.purpose, 80)].filter(Boolean)
  return `owner    ${o.pack}${bits.length ? ' (' + bits.join(', ') + ')' : ''}`
}

async function storyIndex(r, within) {
  const headings = prefiltered(['title:', 'export const '], "^[[:space:]]*title:[[:space:]]*['\"]", '^export const [A-Z]')
  const hits = await r.grep(headings, ['*.stories.tsx', '*.stories.ts', '*.stories.jsx', '*.stories.js'], within)
  const stories = new Map()
  for (const h of hits) {
    const entry = stories.get(h.file) ?? { file: h.file, title: null, exports: [] }
    const title = h.text.match(/title:\s*['"]([^'"]+)['"]/)?.[1]
    if (title && !entry.title) entry.title = title
    const ex = h.text.match(/^export const ([A-Z][\w$]*)/)?.[1]
    if (ex) entry.exports.push({ name: ex, line: h.line })
    stories.set(h.file, entry)
  }
  return [...stories.values()].filter(s => s.title)
}

const storyLine = s => {
  const ids = s.exports.slice(0, 3).map(e => storyId(s.title, e.name))
  return `${s.file} (${s.title}, ${plural(s.exports.length, 'story', 'stories')}): ${ids.join(', ')}${s.exports.length > 3 ? ', ...' : ''}`
}

async function card(r, def, { show, within, words }) {
  const name = def.name
  const word = ['-w', '-F', name]
  const [refs, steps, index] = await Promise.all([
    r.grep(word, [...CODE], within),
    Promise.all([r.grep(['-w', '-F', name], STEPS), words ? r.grep(['-i', '-F', words], STEPS) : []]).then(([a, b]) => [...b, ...a]),
    storyIndex(r, []),
  ])
  const dir = posix.dirname(def.file)
  const touches = new RegExp(`<${escapeRe(name)}\\b|\\bimport\\b.*\\b${escapeRe(name)}\\b|component:\\s*${escapeRe(name)}\\b|\\b${escapeRe(name)}\\(|^\\s+${escapeRe(name)},?$`)
  const real = refs.filter(h => touches.test(h.text))
  const routes = def.routes ?? []
  const opened = routes.length ? await r.grep(routes.flatMap(p => ['-e', `'${p.replace(/\/:.*$/, '')}`]).concat(['-F']), ['*.stories.tsx', '*.stories.ts', '*.stories.jsx', '*.stories.js']) : []
  const storyCounts = new Map(byFile([...real, ...opened].filter(h => isStory(h.file))))
  for (const s of index) if (posix.dirname(s.file) === dir && !storyCounts.size && posix.basename(s.file).startsWith(posix.basename(def.file).split('.')[0])) storyCounts.set(s.file, 1)
  const stories = index.filter(s => storyCounts.has(s.file)).sort((a, b) => (posix.dirname(b.file) === dir) - (posix.dirname(a.file) === dir) || storyCounts.get(b.file) - storyCounts.get(a.file))
  const tests = byFile(real.filter(h => isTest(h.file) && h.file !== def.file))
  const uses = byFile(refs.filter(h => h.file !== def.file && !isStory(h.file) && !isTest(h.file) && !/^\s*(import|export)\b/.test(h.text))).sort((a, b) => isProduct(b[0]) - isProduct(a[0]) || b[1] - a[1])
  const styles = unique(r.lines(def.file).map(l => l.match(/^\s*import\s+['"](\.[^'"]+\.css)['"]/)?.[1]).filter(Boolean).map(s => posix.join(dir, s)))
  const out = []
  out.push(ownerLine(r, def.file))
  out.push('code')
  out.push(...codeAround(r, def.file, def.focus ? Math.max(def.line, def.focus - 2) : def.line, show))
  if (stories.length) {
    out.push(`stories  ${storyLine(stories[0])}`)
    for (const s of stories.slice(1, 3)) out.push(`         ${storyLine(s)}`)
    if (stories.length > 3) out.push(`         and ${stories.length - 3} more story files`)
  } else out.push('stories  none name it')
  out.push(`style    ${styles.length ? styles.join(', ') : 'imports no CSS file'}`)
  out.push(`tests    ${tests.length ? tests.slice(0, 3).map(([f]) => f).join(', ') + (tests.length > 3 ? ` and ${tests.length - 3} more` : '') : 'none name it'}`)
  out.push(`journeys ${steps.length ? steps.slice(0, 3).map(h => `${at(h)} ${clip(h.text.trim(), 60)}`).join('\n         ') + (steps.length > 3 ? `\n         and ${steps.length - 3} more lines` : '') : 'no .steps line names it'}`)
  const total = uses.reduce((n, [, c]) => n + c, 0)
  out.push(uses.length ? `used     ${plural(total, 'time')} in ${plural(uses.length, 'file')}: ${uses.slice(0, 4).map(([f, c]) => `${f} (${c})`).join(', ')}` : 'used     nowhere outside its own file')
  return out
}

function kindWord(hit, name) {
  if (/\b(interface|type)\s/.test(hit.text)) return 'type'
  if (/\bclass\s/.test(hit.text)) return 'class'
  if (/^[A-Z]/.test(name) && /\.(jsx|tsx)$/.test(hit.file)) return 'component'
  if (/\bfunction\b|=>/.test(hit.text)) return 'function'
  return 'constant'
}

async function answerName(r, query, opts) {
  const defs = await definitions(r, query, opts.within)
  if (!defs.length || !/^\S/.test(defs[0].text)) return null
  const best = defs[0]
  const out = [`${query}  ${kindWord(best, query)} at ${at(best)}`]
  out.push(...await card(r, { name: query, file: best.file, line: best.line }, opts))
  if (defs.length > 1) out.push(`also     ${defs.slice(1, 4).map(at).join(', ')}${defs.length > 4 ? ` and ${defs.length - 4} more` : ''}`)
  return out
}

const WORD_RANK = hit => (isProduct(hit.file) ? 0 : isStory(hit.file) ? 2 : isSteps(hit.file) ? 3 : isTest(hit.file) ? 4 : 1) * 10 + (/\.css$/.test(hit.file) ? 5 : 0)

async function answerWords(r, query, opts) {
  const identifier = /^[A-Za-z_$][\w$]*$/.test(query)
  const search = flags => r.grep([...flags, '-F', query], [...CODE, ...STYLE, ...STEPS], opts.within)
  const whole = identifier ? await search(['-w']) : []
  const hits = (whole.length ? whole : await search(['-i'])).sort((a, b) => WORD_RANK(a) - WORD_RANK(b) || a.file.localeCompare(b.file) || a.line - b.line)
  if (!hits.length) return null
  const product = hits.filter(h => isProduct(h.file) || (!isStory(h.file) && !isTest(h.file) && !isSteps(h.file)))
  const first = product[0] ?? hits[0]
  const around = enclosing(r, first)
  const files = byFile(hits)
  const out = [`"${query}"  ${plural(hits.length, 'line')} in ${plural(files.length, 'file')}; drawn at ${at(first)}${around ? ` inside ${around.name} (${at(around)})` : ''}`]
  if (around) {
    out.push(...await card(r, { ...around, focus: first.line }, { ...opts, show: Math.min(opts.show, 5), words: query }))
  } else out.push(ownerLine(r, first.file), ...codeAround(r, first.file, Math.max(1, first.line - 2), Math.min(opts.show, 5)))
  const others = product.filter(h => h !== first).slice(0, 5)
  if (others.length) {
    out.push('other places')
    for (const h of others) out.push(`  ${at(h)}  ${clip(h.text.trim(), 80)}`)
  }
  const kinds = [
    ['stories', hits.filter(h => isStory(h.file))],
    ['tests', hits.filter(h => isTest(h.file))],
    ['journey lines', hits.filter(h => isSteps(h.file))],
  ].filter(([, list]) => list.length)
  if (kinds.length) out.push(`also in  ${kinds.map(([label, list]) => `${list.length} ${label} (${at(list[0])})`).join(', ')}`)
  if (product.length > 6) out.push(`narrow   ${narrowHint(product)}`)
  return out
}

function narrowHint(hits) {
  const folders = byFile(hits.map(h => ({ file: posix.dirname(h.file) }))).slice(0, 3)
  return `${plural(hits.length, 'match', 'matches')}; add words, or --in ${folders.map(([f, c]) => `${f} (${c})`).join(' | ')}`
}

async function answerRoute(r, query, opts) {
  const routes = (await r.grep(['-E', "['\"]/[^'\"]*['\"]"], ['index.tsx'], ['app/src/pages']))
    .flatMap(h => [...h.text.matchAll(/(?:path:\s*|route\(\s*)['"](\/[^'"]*)['"]/g)].map(m => ({ ...h, path: m[1], component: h.text.match(/Component:\s*([A-Z]\w*)/)?.[1] })))
  const bare = query.split('?')[0].replace(/\/$/, '') || '/'
  const matches = p => new RegExp('^' + p.replace(/\/$/, '').split('/').map(s => s.startsWith(':') ? '[^/]+' : escapeRe(s)).join('/') + '$').test(bare)
  const found = routes.filter(h => matches(h.path))
  const near = found.length ? found : routes.filter(h => h.path.startsWith(bare) || bare.startsWith(h.path + '/'))
  const steps = await r.grep(['-F', `go ${bare}`], STEPS)
  if (!near.length) {
    const server = await r.grep(['-F', bare], ['*.ts'], ['server/src'])
    if (!server.length) return null
    const out = [`${query}  not an app route; the server names it in ${plural(byFile(server).length, 'file')}`]
    for (const h of server.filter(h => !isTest(h.file)).slice(0, 5)) out.push(`  ${at(h)}  ${clip(h.text.trim(), 90)}`)
    const tests = server.filter(h => isTest(h.file))
    if (tests.length) out.push(`tests    ${unique(tests.map(h => h.file)).slice(0, 3).join(', ')}`)
    return out
  }
  const best = near[0]
  const area = best.text.match(/area:\s*['"]([^'"]+)['"]/)?.[1]
  const layout = best.text.match(/layout:\s*['"]([^'"]+)['"]/)?.[1]
  const out = [`${query}  route ${best.path} at ${at(best)}${area ? `, area ${area}` : ''}${layout ? `, layout ${layout}` : ''}${best.component ? `, draws ${best.component}` : ''}`]
  if (near.length > 1) out.push(`also     ${near.slice(1, 4).map(h => `${h.path} (${at(h)})`).join(', ')}`)
  if (steps.length) out.push(`journeys ${steps.slice(0, 3).map(at).join(', ')}${steps.length > 3 ? ` and ${steps.length - 3} more` : ''}`)
  if (best.component) {
    const defs = await definitions(r, best.component, [posix.dirname(best.file)])
    const def = defs[0] ?? (await definitions(r, best.component, []))[0]
    if (def) {
      out.push(`${best.component}  ${kindWord(def, best.component)} at ${at(def)}`)
      out.push(...await card(r, { name: best.component, file: def.file, line: def.line, routes: near.filter(h => h.component === best.component).map(h => h.path) }, { ...opts, show: Math.min(opts.show, 6) }))
    }
  }
  return out
}

function tokenSummary(t) {
  const light = t.resolved !== t.value ? `${t.value} = ${t.resolved}` : t.value
  if (t.dark == null) return light
  const dark = t.resolvedDark !== t.dark ? `${t.dark} = ${t.resolvedDark}` : t.dark
  return `light ${light}; dark ${dark}`
}

async function answerToken(r, query) {
  const name = query.replace(/^var\(/, '').replace(/\)$/, '')
  const all = r.tokens()
  const token = all.find(t => t.name === name)
  const [uses, local] = await Promise.all([
    r.grep(['-F', `var(${name}`], [...STYLE, ...CODE]),
    r.grep(['-E', `^[[:space:]]*${escapeRe(name)}[[:space:]]*:`], STYLE),
  ])
  if (!token && !local.length && !uses.length) return null
  const out = []
  if (token) {
    out.push(`${name}  design token at ${r.TOKENS}:${token.at}`)
    out.push(`value    ${clip(tokenSummary(token), WIDTH - 9)}`)
    const same = all.filter(t => t !== token && t.resolved === token.resolved && t.resolvedDark === token.resolvedDark).map(t => t.name)
    if (same.length) out.push(`same as  ${same.slice(0, 5).join(', ')}`)
  } else out.push(`${name}  not a design token; set locally`)
  const sets = local.filter(h => h.file !== r.TOKENS)
  if (sets.length) out.push(`set in   ${sets.slice(0, 4).map(h => `${at(h)} ${clip(h.text.trim(), 50)}`).join('\n         ')}`)
  const files = byFile(uses)
  out.push(`used     ${plural(uses.length, 'time')} in ${plural(files.length, 'file')}${files.length ? ': ' + files.slice(0, 4).map(([f, c]) => `${f} (${c})`).join(', ') : ''}`)
  const near = all.filter(t => t.name !== name && t.name.startsWith(name.split('-').slice(0, 3).join('-'))).slice(0, 6).map(t => `${t.name} ${clip(t.resolved ?? '', 24)}`)
  if (near.length) out.push(`family   ${near.join(', ')}`)
  return out
}

const parityLine = role => `${role.selector} ${role.check}: Linear ${role.linear} (${role.part}, ${clip(role.use, 50)})`

async function answerClass(r, query, opts) {
  const name = query.replace(/^\./, '')
  const pattern = `(^|[^[:alnum:]_-])${escapeRe(name)}($|[^[:alnum:]_-])`
  const [rules, refs] = await Promise.all([
    r.grep(['-E', `\\.${escapeRe(name)}($|[^[:alnum:]_-])`], STYLE, opts.within),
    r.grep(prefiltered([name], pattern), CODE.filter(c => c !== '*.html'), opts.within),
  ])
  const markup = refs.filter(h => /class(Name)?|cls|cx\(|['"`]/.test(h.text))
  const roles = r.parity().filter(role => new RegExp(`\\.${escapeRe(name)}($|[^\\w-])`).test(role.selector))
  if (!rules.length && (!query.startsWith('.') || (!markup.length && !roles.length))) return null
  const first = rules[0] ?? markup[0]
  const out = [`.${name}  CSS class, ${plural(rules.length, 'rule')} in ${plural(byFile(rules).length, 'file')}${first ? `; first at ${at(first)}` : ''}`]
  if (first) out.push(ownerLine(r, first.file))
  if (rules[0]) {
    const lines = r.lines(rules[0].file)
    const body = []
    for (let n = rules[0].line; n <= lines.length && body.length < opts.show; n++) {
      body.push(`  ${String(n).padStart(5)}  ${clip(lines[n - 1], WIDTH - 9)}`)
      if (lines[n - 1].includes('}')) break
    }
    out.push('rule', ...body)
  }
  if (rules.length > 1) out.push(`rules    ${rules.slice(1, 5).map(h => `${at(h)} ${clip(h.text.trim(), 50)}`).join('\n         ')}`)
  const files = byFile(markup)
  out.push(`markup   ${plural(markup.length, 'line')} in ${plural(files.length, 'file')}${files.length ? ': ' + files.slice(0, 4).map(([f, c]) => `${f} (${c})`).join(', ') : ''}`)
  out.push(roles.length ? `parity   ${roles.slice(0, 4).map(parityLine).join('\n         ')}` : 'parity   no parity role measures it (node cli parity lists them)')
  return out
}

const sameValue = (a, b) => {
  const norm = v => String(v ?? '').trim().toLowerCase().replace(/^0+(?=\.)/, '').replace(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/, '#$1$1$2$2$3$3')
  return norm(a) === norm(b)
}

async function answerValue(r, query, opts) {
  const value = query.trim()
  const tokens = r.tokens().filter(t => [t.value, t.resolved, t.dark, t.resolvedDark].some(v => sameValue(v, value)))
  const raw = (await r.grep(['-i', '-E', `(^|[^[:alnum:]_.#-])${escapeRe(value)}($|[^[:alnum:]_-])`], STYLE, opts.within)).filter(h => h.file !== r.TOKENS && !/^\s*--/.test(h.text))
  const number = parseFloat(value)
  const roles = /px$/.test(value) || /^\d+$/.test(value) ? r.parity().filter(role => role.expected === number || role.expected?.size === number || role.expected?.lineHeight === number) : []
  if (!tokens.length && !raw.length && !roles.length) return null
  const out = [`${value}  raw value`]
  out.push(tokens.length ? `tokens   ${tokens.slice(0, 6).map(t => `${t.name} (${t.value === value ? 'set' : 'resolves'} ${t.dark != null && sameValue(t.resolvedDark, value) && !sameValue(t.resolved, value) ? 'in dark' : 'to it'})`).join(', ')}${tokens.length > 6 ? ` and ${tokens.length - 6} more` : ''}` : 'tokens   none hold this value')
  if (tokens.length) out.push(`         ${r.TOKENS}:${tokens[0].at}`)
  const files = byFile(raw)
  out.push(`raw CSS  ${plural(raw.length, 'line')} in ${plural(files.length, 'file')} write it by hand${files.length ? ': ' + files.slice(0, 4).map(([f, c]) => `${f} (${c})`).join(', ') : ''}`)
  for (const h of raw.slice(0, 3)) out.push(`  ${at(h)}  ${clip(h.text.trim(), 80)}`)
  if (roles.length) out.push(`parity   ${roles.slice(0, 4).map(parityLine).join('\n         ')}`)
  return out
}

async function answerStory(r, query) {
  const index = await storyIndex(r, [])
  const q = query.trim()
  for (const s of index) {
    for (const e of s.exports) {
      if (storyId(s.title, e.name) !== q && !(q.endsWith('--') && storyId(s.title, e.name).startsWith(q))) continue
      const lines = r.lines(s.file)
      const component = lines.join('\n').match(/component:\s*([A-Z]\w*)/)?.[1]
      const out = [`${q}  story ${e.name} of ${s.title} at ${s.file}:${e.line}`]
      out.push(`open     node ci/dev.mjs remote stories --only ${q}`)
      out.push(`siblings ${s.exports.filter(x => x !== e).slice(0, 5).map(x => storyId(s.title, x.name)).join(', ')}${s.exports.length > 6 ? ', ...' : ''}`)
      out.push(...codeAround(r, s.file, e.line, 6))
      if (component) out.push(`renders  ${component}; node ci/dev.mjs find ${component}`)
      return out
    }
  }
  const [prefix, story] = q.split('--')
  const ids = index.flatMap(s => s.exports.map(e => ({ id: storyId(s.title, e.name), at: `${s.file}:${e.line}` })))
  const near = ids.filter(x => x.id.endsWith('--' + story) && x.id.startsWith(prefix))
  const close = (near.length ? near : ids.filter(x => x.id.startsWith(prefix + '-') || x.id.startsWith(prefix + '--'))).slice(0, 3)
  if (!close.length) return null
  return [`${q}  no story has this id; nearest`, ...close.map(x => `  node ci/dev.mjs find ${x.id}   ${x.at}`)]
}

async function answerPath(r, query, opts) {
  const files = (await r.files()).filter(f => !opts.within.length || opts.within.some(w => f.startsWith(w.replace(/\/$/, '') + '/')))
  const q = query.replace(/^\.\//, '').replace(/\/$/, '')
  const exact = files.filter(f => f === q || f.endsWith('/' + q))
  const folder = files.filter(f => f.startsWith(q + '/') || f.includes('/' + q + '/'))
  if (exact.length) {
    const file = exact[0]
    const base = posix.basename(file).replace(/\.[^.]+$/, '')
    const lines = r.lines(file)
    const exports = lines.map((l, i) => ({ l, i })).filter(({ l }) => /^export\s/.test(l)).map(({ l, i }) => `${l.match(/^export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|class|type|interface)?\s*([\w$]+)/)?.[1] ?? 'default'}:${i + 1}`)
    const importers = await r.grep(prefiltered([base], `from ['"][^'"]*/${escapeRe(base)}(\\.[a-z]+)?['"]|import\\(['"][^'"]*/${escapeRe(base)}`), CODE)
    const out = [`${file}  ${plural(lines.length, 'line')}${exact.length > 1 ? `; also ${exact.slice(1, 3).join(', ')}` : ''}`]
    out.push(ownerLine(r, file))
    if (exports.length) out.push(`exports  ${exports.slice(0, 10).join(', ')}${exports.length > 10 ? ` and ${exports.length - 10} more` : ''}`)
    out.push('code', ...codeAround(r, file, 1, opts.show))
    const from = byFile(importers.filter(h => h.file !== file))
    out.push(`imported by ${plural(from.length, 'file')}${from.length ? ': ' + from.slice(0, 5).map(([f]) => f).join(', ') : ''}`)
    const beside = files.filter(f => posix.dirname(f) === posix.dirname(file) && f !== file && f.includes(base))
    if (beside.length) out.push(`beside   ${beside.slice(0, 5).join(', ')}`)
    return out
  }
  if (!folder.length) return null
  const dir = folder[0].slice(0, folder[0].indexOf(q) + q.length)
  const inside = folder.filter(f => f.startsWith(dir + '/'))
  const out = [`${dir}/  folder, ${plural(inside.length, 'file')}`]
  out.push(ownerLine(r, dir + '/x'))
  const yml = r.lines(dir + '/pack.yml')
  const deps = yml.filter(l => /^\s+- /.test(l)).map(l => l.trim().slice(2))
  if (deps.length) out.push(`uses     ${deps.slice(0, 8).join(', ')}`)
  const top = new Map()
  for (const f of inside) {
    const rest = f.slice(dir.length + 1)
    const key = rest.includes('/') ? rest.split('/')[0] + '/' : rest
    top.set(key, (top.get(key) ?? 0) + 1)
  }
  const entries = [...top].sort((a, b) => b[0].endsWith('/') - a[0].endsWith('/') || a[0].localeCompare(b[0]))
  out.push(`holds    ${entries.slice(0, 24).map(([k, n]) => k.endsWith('/') ? `${k} (${n})` : k).join(', ')}${entries.length > 24 ? ` and ${entries.length - 24} more` : ''}`)
  return out
}

async function answerCollection(r, query) {
  const hits = await r.grep(['-E', `['"]${escapeRe(query)}['"]`], ['*.ts'], ['server/src'])
  const named = hits.filter(h => /COLLECTION\w*\s*=|collection\s*[:=(]/.test(h.text) && !isTest(h.file))
  if (!named.length) return null
  const best = named[0]
  const out = [`${query}  server collection at ${at(best)}`, ownerLine(r, best.file)]
  out.push(`  ${clip(best.text.trim())}`)
  const constant = best.text.match(/(\w*COLLECTION\w*)\s*=/)?.[1]
  if (constant) {
    const uses = byFile((await r.grep(['-w', '-F', constant], ['*.ts', ...CODE], ['server/src', 'app/src', 'ci'])).filter(h => h.file !== best.file))
    out.push(`used     ${constant} in ${plural(uses.length, 'file')}${uses.length ? ': ' + uses.slice(0, 5).map(([f, c]) => `${f} (${c})`).join(', ') : ''}`)
  }
  const client = await r.grep(['-F', `'${query}'`], CODE, ['app/src/lib'])
  if (client.length) out.push(`client   ${client.slice(0, 3).map(h => `${at(h)} ${clip(h.text.trim(), 60)}`).join('\n         ')}`)
  out.push(`records  node ci/verify.mjs records <run> ${query}`)
  return out
}

function distance(a, b) {
  if (Math.abs(a.length - b.length) > 4) return 99
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const keep = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = keep
    }
  }
  return row[b.length]
}

async function shorterPhrases(r, parts) {
  if (parts.length < 2) return []
  const paths = [...CODE, ...STYLE]
  if (parts.length >= 6) {
    const middle = Math.floor(parts.length / 2)
    const left = parts.slice(0, middle).join(' ')
    const right = parts.slice(middle).join(' ')
    if (!await r.mayContainEither(left, right, paths)) return []
  }
  const shorter = unique(parts.map((_, i) => parts.filter((__, j) => j !== i).join(' ')))
  const counts = await Promise.all(shorter.map(p => r.grep(['-i', '-F', p], paths).then(h => h.length, () => 0)))
  return shorter.filter((_, i) => counts[i])
}

async function guesses(r, query) {
  const [defs, classes, files] = await Promise.all([
    r.grep(['-o', '-E', '(function|class|const)[[:space:]]+[A-Za-z_$][[:alnum:]_$]*'], CODE.filter(c => c !== '*.html'), ['app/src', 'server/src', 'site', 'runner', 'ci']),
    r.grep(['-o', '-E', '^\\.[a-z][[:alnum:]_-]*'], STYLE),
    r.files(),
  ])
  const words = new Set()
  for (const h of defs) words.add(h.text.split(/\s+/).pop())
  for (const h of classes) words.add(h.text)
  for (const t of r.tokens()) words.add(t.name)
  for (const f of files) if (/\.(jsx?|mjs|tsx?|css)$/.test(f)) words.add(posix.basename(f))
  const parts = query.split(/\s+/).filter(Boolean)
  const phrases = await shorterPhrases(r, parts)
  const target = parts.length > 1 ? parts.reduce((a, b) => b.length > a.length ? b : a) : query
  const lower = target.toLowerCase().replace(/^[.]/, '')
  const seen = new Set()
  const scored = [...words].filter(w => w.length > 2).map(w => {
    const l = w.toLowerCase().replace(/^[.]/, '')
    const near = distance(lower, l)
    const contains = (l.includes(lower) || lower.includes(l)) && Math.min(l.length, lower.length) / Math.max(l.length, lower.length) > 0.6
    return { w, l, score: (l.startsWith(lower) ? 0.5 : Math.min(near, contains ? 1 : 99)) + (w === target ? 99 : 0) }
  }).filter(x => x.score <= Math.max(2, Math.floor(lower.length / 4))).sort((a, b) => a.score - b.score || a.w.length - b.w.length).filter(x => !seen.has(x.l) && seen.add(x.l))
  return [...phrases, ...scored.map(x => x.w)].slice(0, 3)
}

const ORDER = {
  route: [answerRoute, answerWords],
  token: [answerToken],
  class: [answerClass],
  value: [answerValue, answerWords],
  story: [answerStory],
  path: [answerPath, answerWords],
  name: [answerName, answerClass, answerCollection, answerPath, answerWords],
  lower: [answerCollection, answerName, answerClass, answerPath, answerWords],
  words: [answerWords],
}

export async function find(query, { repo: r, show = 8, within = [] }) {
  const q = query.trim()
  if (!q) return { found: false, text: 'Give something to find: words on screen, a name, a route, a story id, a class, a token or a value.' }
  const kind = kindOf(q)
  const opts = { show, within }
  for (const step of ORDER[kind]) {
    const lines = await step(r, q, opts)
    if (lines) return { found: true, kind, text: lines.join('\n') }
  }
  const near = await guesses(r, q)
  const where = within.length ? ` in ${within.join(', ')}` : ''
  return {
    found: false,
    kind,
    text: [
      `nothing matches "${q}"${where} as ${kind === 'words' ? 'words in code' : kind === 'lower' ? 'a name or words' : `a ${kind}`}.`,
      near.length ? `nearest  ${near.map(n => `node ci/dev.mjs find ${n.includes(' ') ? `"${n}"` : n}`).join('\n         ')}` : 'nearest  nothing close',
      'narrow   use fewer words, the exact on-screen text, or a name from the code',
    ].join('\n'),
  }
}

export { SOURCE }
