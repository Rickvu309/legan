import { parse as parseBabel } from '@babel/parser'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkLayers, inspectModule, localPath, partDirectories } from './atomic-design.mjs'
import { validateExceptions } from './exceptions.mjs'
import { declarationProblems, MOTION_RULES, pruneTodo, readEasings, readTodo, settleTodo, TODO_FILE } from './motion-rules.mjs'

const rootArg = process.argv.indexOf('--root')
const APP = rootArg > 0 ? resolve(process.argv[rootArg + 1]) : fileURLToPath(new URL('..', import.meta.url))
const SRC = join(APP, 'src')
const DS = join(SRC, 'design-system')
const TODAY = new Date().toISOString().slice(0, 10)

const EXCEPTIONS = []

const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])
const all = walk(SRC)
const rel = f => relative(APP, f).split(sep).join('/')
const cache = new Map()
const read = f => { if (!cache.has(f)) cache.set(f, readFileSync(f, 'utf8')); return cache.get(f) }
const under = (f, dir) => f.startsWith(dir + sep)
const lineAt = (text, i) => { let n = 1; for (let k = 0; k < i && k < text.length; k++) if (text.charCodeAt(k) === 10) n++; return n }

const dsFiles = all.filter(f => under(f, DS))
const dsCss = dsFiles.filter(f => f.endsWith('.css'))
const dsCode = dsFiles.filter(f => /\.[jt]sx?$/.test(f))
const stories = dsFiles.filter(f => /\.stories\.[jt]sx?$/.test(f))
const pagesDir = join(SRC, 'pages')
const pageCode = all.filter(f => under(f, pagesDir) && /\.[jt]sx?$/.test(f))
const appChromeCode = all.filter(f => (under(f, join(SRC, 'shell')) || under(f, join(SRC, 'styleguide'))) && /\.[jt]sx?$/.test(f))
const shellDir = join(SRC, 'shell')
const productFiles = all.filter(f => under(f, pagesDir) || under(f, shellDir))
const productCss = productFiles.filter(f => f.endsWith('.css'))
const productCode = productFiles.filter(f => /\.[jt]sx?$/.test(f))

const uncommented = new Map()
function stripJsComments(src) {
  if (!src.includes('//') && !src.includes('/*')) return src
  if (uncommented.has(src)) return uncommented.get(src)
  let out = '', i = 0, quote = null
  while (i < src.length) {
    const c = src[i], n = src[i + 1]
    if (quote) {
      out += c
      if (c === '\\') { out += n ?? ''; i += 2; continue }
      if (c === quote || (c === '\n' && quote !== '`')) quote = null
      i++; continue
    }
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') { out += ' '; i++ } continue }
    if (c === '/' && n === '*') { const end = src.indexOf('*/', i + 2); const stop = end < 0 ? src.length : end + 2; for (; i < stop; i++) out += src[i] === '\n' ? '\n' : ' '; continue }
    if (c === '"' || c === "'" || c === '`') quote = c
    out += c; i++
  }
  uncommented.set(src, out)
  return out
}
const stripCssComments = src => src.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))

const stylesheets = new Map()
function cssRules(src) {
  if (stylesheets.has(src)) return stylesheets.get(src)
  const text = stripCssComments(src), rules = [], stack = []
  let start = 0, counted = 0, line = 1
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '{') {
      const prelude = text.slice(start, i).trim()
      const open = i
      if (prelude.startsWith('@')) { stack.push(prelude); start = i + 1; continue }
      let depth = 1, j = i + 1
      for (; j < text.length && depth; j++) { if (text[j] === '{') depth++; else if (text[j] === '}') depth-- }
      const selectorAt = i - text.slice(start, i).trimStart().length
      while (counted < selectorAt) if (text.charCodeAt(counted++) === 10) line++
      const body = text.slice(open + 1, j - 1)
      rules.push({ selector: prelude, body, declarations: declarations(body), line, at: [...stack] })
      i = j - 1; start = j
    } else if (c === '}') { stack.pop(); start = i + 1 } else if (c === ';' && !stack.length) start = i + 1
  }
  stylesheets.set(src, rules)
  return rules
}
const declarations = body => body.split(';').map(d => d.trim()).filter(Boolean).map(d => { const k = d.indexOf(':'); return k < 0 ? null : { prop: d.slice(0, k).trim().toLowerCase(), value: d.slice(k + 1).trim() } }).filter(Boolean)
const splitTop = (s, sepChar = ',') => { const parts = []; let depth = 0, cur = ''; for (const c of s) { if (c === '(') depth++; if (c === ')') depth--; if (c === sepChar && !depth) { parts.push(cur); cur = '' } else cur += c } parts.push(cur); return parts.map(p => p.trim()).filter(Boolean) }

function copyFragments(code) {
  const out = []
  for (const m of code.matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) out.push({ text: m[2], index: m.index, kind: 'string' })
  for (const m of code.matchAll(/>([^<>{}]*[A-Za-z][^<>{}]*)</g)) {
    const before = code.slice(Math.max(0, m.index - 1), m.index)
    if (before === '=' || before === '-') continue
    out.push({ text: m[1], index: m.index + 1, kind: 'jsx' })
  }
  return out
}

const RULES = []
const rule = (id, severity, why, run) => RULES.push({ id, severity, why, run })

const LINEAR_BLUE = /#(?:5e6ad2|5e6bd2|6e7bf2|4e5ac0)\b|rgba?\(\s*94\s*,\s*106\s*,\s*210\b/gi
rule('brand/no-linear-blue', 'error', "Linear's indigo is Linear's brand. Legan's single accent is Legan Green, var(--accent) (#0E4A2E).", report => {
  for (const f of all.filter(f => /\.(css|[jt]sx?|mdx|html)$/.test(f))) {
    if (f.endsWith(`docs${sep}DomainModel.mdx`)) continue
    const text = read(f)
    for (const m of text.matchAll(LINEAR_BLUE)) {
      const line = text.split('\n')[lineAt(text, m.index) - 1]
      if (f.endsWith('Styleguide.tsx') && /type:\s*'remove'/.test(line)) continue
      report(f, lineAt(text, m.index), `${m[0]} is Linear blue; use var(--accent)`)
    }
  }
})

rule('brand/no-workbench-copy', 'error', 'Legan calls the agent space Work. "Workbench" stays only in legacy route redirects and the Linear mapping docs.', report => {
  for (const f of [...dsCode, ...pageCode, ...appChromeCode]) {
    const code = stripJsComments(read(f))
    if (!code.includes('Workbench')) continue
    for (const frag of copyFragments(code)) {
      if (!/\bWorkbench\b/.test(frag.text)) continue
      if (frag.kind === 'string' && /^[./@]|\.[jt]sx?$|^\/|^[a-z][\w-]*$/.test(frag.text)) continue
      for (const m of frag.text.matchAll(/\bWorkbench\b/g)) report(f, lineAt(code, frag.index + m.index), `visible copy "${frag.text.trim().slice(0, 60)}" says Workbench; say Work`)
    }
  }
})

const storybook = join(APP, '.storybook')
const copyFiles = [...all, ...(existsSync(storybook) ? walk(storybook) : []), join(APP, 'index.html')]
  .filter(f => /\.(css|[cm]?[jt]sx?|mdx|html)$/.test(f) && existsSync(f))

function checkPunctuation(pattern, mark, report) {
  for (const f of copyFiles) {
    const source = read(f)
    const code = /\.[cm]?[jt]sx?$/.test(f) ? stripJsComments(source) : source
    for (const match of code.matchAll(pattern)) {
      report(f, lineAt(code, match.index), 'Remove the ' + mark + '. Use natural wording or separate metadata with spacing.')
    }
  }
}

rule('copy/no-em-dash', 'error', 'Keep em dashes out of product copy and Storybook.', report => {
  checkPunctuation(/\u2014|&(?:mdash|#0*8212|#x0*2014);|\\u(?:2014|\{0*2014\})/gi, 'em dash', report)
})

rule('copy/no-middle-dot', 'error', 'Keep middle dots out of product copy and Storybook.', report => {
  checkPunctuation(/\u00b7|&(?:middot|#0*183|#x0*b7);|\\(?:xB7|u(?:00B7|\{0*B7\}))/gi, 'middle dot', report)
})

const appCode = all.filter(f => !under(f, DS) && /\.[jt]sx?$/.test(f))
const moduleCache = new Map()
const inspect = f => {
  if (!moduleCache.has(f)) moduleCache.set(f, inspectModule(read(f), f))
  return moduleCache.get(f)
}

rule('ds/entry-only-imports', 'error', 'Pages, shell and auth consume UI through the public entry. The sign-in screens, the page that offers the apps, the page of text left behind, the page that connects an agent and the choices it shares with Settings may use the smaller signin.ts entry, the question before logging out may use the dialog.ts entry, the boot script may use the frameSizes.ts entry, only the local styleguide may also show documentation specimens, and stories may use the design system\'s testing helpers.', report => {
  for (const f of appCode) {
    for (const dep of inspect(f).imports) {
      const target = localPath(f, dep.path, SRC)
      if (!target || !under(target, DS) || target === join(DS, 'index.ts') || target === join(DS, 'index')) continue
      if (under(f, join(SRC, 'styleguide')) && under(target, join(DS, 'docs'))) continue
      if (target === join(DS, 'signin.ts') && ['auth', 'choose', 'unsent', 'oauth', 'lib/agentChoices'].some(folder => under(f, join(SRC, folder)))) continue
      if (target === join(DS, 'dialog.ts') && under(f, join(SRC, 'leaving'))) continue
      if (target === join(DS, 'frameSizes.ts') && f === join(SRC, 'boot.ts')) continue
      if (/\.stories\.[jt]sx?$/.test(f) && under(target, join(DS, 'testing'))) continue
      report(f, dep.line, `deep import '${dep.path}'. Import from '${relative(dirname(f), DS)}'`)
    }
  }
})

rule('ds/no-app-imports', 'error', 'The design system receives workspace data through props and DesignSystemProvider.', report => {
  for (const f of dsCode) {
    for (const dep of inspect(f).imports) {
      const target = localPath(f, dep.path, SRC)
      if (target && target !== DS && !under(target, DS)) report(f, dep.line, `design-system imports outside its boundary ('${dep.path}'). Inject app data through props or DesignSystemProvider`)
    }
  }
})

rule('ds/reuse-controls', 'error', 'Use shared text controls and do not recreate a component by copying its CSS class onto a native element.', report => {
  const input = join(DS, 'components', 'forms', 'Input', 'Input.tsx')
  for (const f of [...appCode, ...dsCode]) {
    if (f === input) continue
    for (const { line, tag, name, component } of inspect(f).controls) {
      if (name && under(f, DS)) continue
      report(f, line, `Use <${component}> instead of <${tag}${name ? ' className="' + name + '"' : ''}>`)
    }
  }
})

const COLOR_LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch)\(|(?<![\w-])(?:white|black)(?![\w-])/gi
rule('ds/no-raw-hex-in-css', 'error', 'Components and pages consume color roles from tokens.css in both themes.', report => {
  const tokensDir = join(DS, 'tokens')
  for (const f of all.filter(f => f.endsWith('.css'))) {
    if (under(f, tokensDir)) continue
    const text = stripCssComments(read(f)).replace(/url\([^)]*\)/g, m => ' '.repeat(m.length))
    for (const m of text.matchAll(COLOR_LITERAL)) report(f, lineAt(text, m.index), `literal color ${m[0]}; use a semantic token from tokens/tokens.css`)
  }
})

const partDirs = partDirectories(DS)
rule('ds/atomic-layers', 'error', 'Runtime parts may compose lower layers and acyclic peers. The Storybook title declares the layer.', report => {
  checkLayers({ ds: DS, files: dsFiles, parts: [...partDirs, join(DS, 'icons')], inspect, report })
})

const classesIn = text => new Set([...stripCssComments(text).matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map(m => m[1]))
const dsClasses = new Set(dsCss.flatMap(f => [...classesIn(read(f))]))

rule('ds/complete-part-trio', 'error', 'A part is Name.tsx + Name.css + Name.stories.tsx in one folder (README "Adding a part"), so it is styled, documented and tested.', report => {
  for (const d of partDirs) {
    const name = basename(d), files = readdirSync(d)
    const jsx = files.find(n => n === `${name}.tsx`) || files.find(n => /\.[jt]sx$/.test(n) && !/\.stories\.[jt]sx?$/.test(n))
    const css = files.find(n => n === `${name}.css`) || files.find(n => n.endsWith('.css'))
    if (!jsx && !css) { report(d, 0, `part folder ${name}/ has neither ${name}.tsx nor ${name}.css`); continue }
    if (!files.some(n => /\.stories\.[jt]sx?$/.test(n))) report(d, 0, `${name}/ has no stories; add ${name}.stories.tsx with a Playground`)
    if (jsx && !css) {
      const code = stripJsComments(read(join(d, jsx)))
      const used = [...code.matchAll(/className=(?:"([^"]+)"|'([^']+)'|\{`([^`]+)`\})/g)].flatMap(m => (m[1] || m[2] || m[3]).replace(/\$\{[^}]*\}/g, ' ').split(/\s+/)).filter(c => /^[a-z][\w-]*$/.test(c))
      const missing = [...new Set(used)].filter(c => !dsClasses.has(c))
      if (missing.length) report(join(d, jsx), 0, `${name}/ has no ${name}.css but uses classes no design-system CSS defines: ${missing.map(c => '.' + c).join(', ')}`)
    }
    for (const n of files.filter(n => /\.[jt]sx?$/.test(n))) {
      const code = stripJsComments(read(join(d, n)))
      for (const m of code.matchAll(/import\s+['"]\.\/([^'"]+\.css)['"]/g)) if (!files.includes(m[1])) report(join(d, n), lineAt(code, m.index), `imports ./${m[1]}, which does not exist`)
    }
  }
})

rule('ds/exported-from-index', 'error', 'A part the entry does not export cannot be used by pages and drifts out of Storybook and the styleguide.', report => {
  const index = stripJsComments(read(join(DS, 'index.ts')))
  const referenced = new Set([...index.matchAll(/['"](\.\/[^'"]+)['"]/g)].map(m => join(DS, m[1])))
  for (const d of partDirs) {
    const files = readdirSync(d)
    const modules = files.filter(n => /\.[jt]sx?$/.test(n) && !/\.stories\.[jt]sx?$/.test(n))
    if (modules.length) {
      for (const n of modules) if (!referenced.has(join(d, n))) report(join(d, n), 0, `${rel(join(d, n))} is not exported from src/design-system/index.ts`)
    } else {
      for (const n of files.filter(n => n.endsWith('.css'))) if (!referenced.has(join(d, n))) report(join(d, n), 0, `CSS-only part ${n} is not imported by src/design-system/index.ts`)
    }
  }
})

const OLD_NAMES = ['Tip', 'Empty', 'Vessel']
rule('ds/styles-in-order', 'error', 'Every part stylesheet is listed in design-system/styles.ts. The product build loads a part with the pages that use it, so a stylesheet missing there lands after page styles that adjust it, and equal rules swap winners.', report => {
  const list = join(DS, 'styles.ts')
  if (!existsSync(list)) return
  const listed = new Set([...read(list).matchAll(/import '(\.\/[^']+\.css)'/g)].map(m => join(DS, m[1])))
  for (const f of dsCss) if (partDirs.some(d => under(f, d)) && !listed.has(f)) report(f, 0, `is not in src/design-system/styles.ts; add import './${relative(DS, f).split(sep).join('/')}' above './foundations/utilities.css'`)
  for (const f of listed) if (!existsSync(f)) report(list, 0, `lists ${rel(f)}, which does not exist`)
})

rule('ds/glossary-names', 'error', 'GLOSSARY.md fixes the names: Tooltip not Tip, EmptyState not Empty, LeganLogo not Vessel, --hover-row/--hover-control not --hover-a/--hover-b.', report => {
  const names = OLD_NAMES.join('|')
  for (const f of [...dsCode, ...pageCode]) {
    const code = stripJsComments(read(f))
    const isStory = /\.stories\.[jt]sx?$/.test(f)
    if (!isStory) {
      for (const m of code.matchAll(new RegExp(`export\\s+(?:default\\s+)?(?:const|let|function|class)\\s+(${names})\\b`, 'g'))) report(f, lineAt(code, m.index), `exports ${m[1]}; the glossary name is ${{ Tip: 'Tooltip', Empty: 'EmptyState', Vessel: 'LeganLogo' }[m[1]]}`)
      for (const m of code.matchAll(/export\s*\{([^}]*)\}/g)) for (const n of m[1].split(',').map(s => s.trim().split(/\s+as\s+/).pop())) if (OLD_NAMES.includes(n)) report(f, lineAt(code, m.index), `exports ${n}; use the glossary name`)
    }
    for (const m of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]([^'"]*design-system[^'"]*|\.{1,2}\/[^'"]*)['"]/g)) {
      if (under(f, pagesDir) && !m[2].includes('design-system')) continue
      for (const n of m[1].split(',').map(s => s.trim().split(/\s+as\s+/)[0])) if (OLD_NAMES.includes(n)) report(f, lineAt(code, m.index), `imports ${n} from '${m[2]}'; use the glossary name`)
    }
  }
  for (const f of dsFiles.filter(f => /\.(css|[jt]sx?|mdx)$/.test(f))) {
    const text = f.endsWith('.css') ? stripCssComments(read(f)) : f.endsWith('.mdx') ? read(f) : stripJsComments(read(f))
    for (const m of text.matchAll(/--hover-[ab](?![\w-])/g)) report(f, lineAt(text, m.index), `${m[0]} was renamed; use --hover-row or --hover-control`)
  }
})

const RAW_COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(/i
const COLOR_PROPS = /^(?:background(?:-color)?|color|border(?:-[a-z]+)?-color|border(?:-(?:top|right|bottom|left))?|outline(?:-color)?|box-shadow|fill|stroke)$/
const scaleOf = (prefix, tokens) => new Map([...tokens.matchAll(new RegExp(`(--${prefix}-[\\w-]+):\\s*([\\d.]+(?:px)?);`, 'g'))].map(m => [m[2], m[1]]))
rule('css/scale-token', 'error', 'A corner, font size or font weight that has a token uses the token, so the scale has one source.', report => {
  const tokens = read(join(DS, 'tokens', 'tokens.css'))
  const scales = [[/^border(?:-[a-z]+)*-radius$/, scaleOf('r', tokens)], [/^font-size$/, scaleOf('text', tokens)], [/^font-weight$/, scaleOf('weight', tokens)]]
  for (const f of all.filter(f => f.endsWith('.css') && !under(f, join(DS, 'tokens')))) for (const r of cssRules(read(f))) for (const d of r.declarations) {
    const scale = scales.find(([prop]) => prop.test(d.prop))?.[1]
    for (const value of scale ? d.value.split(/\s+/) : []) if (scale.has(value)) report(f, r.line, `${r.selector.replace(/\s+/g, ' ')} { ${d.prop}: ${d.value} } writes ${value} by hand; use var(${scale.get(value)})`)
  }
})

const SHADOW_WORDS = new Set(['inset', 'none', 'transparent', 'inherit', 'initial', 'unset', 'revert', 'important', 'drop-shadow', 'var', 'calc', 'color-mix', 'in', 'srgb', 'oklab'])
const shadowOf = ({ prop, value }) => /^(?:box|text)-shadow$/.test(prop) ? value : prop === 'filter' ? (value.match(/drop-shadow\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g) ?? []).join(' ') : ''
const LENGTH = String.raw`(?:-?[\d.]+[a-z]*|calc\([^()]*\))`
const SHADOW_BLUR = new RegExp(String.raw`(?<![\w.%-])${LENGTH}\s+${LENGTH}\s+(${LENGTH})(?![\w.%-])`, 'gi')
rule('css/shadow-token', 'error', 'A soft shadow is a --shadow-* token, and the color of a hard ring comes from a token or a color-mix of one, so both themes and the Factory look can change it in one place.', report => {
  for (const f of all.filter(f => f.endsWith('.css') && !under(f, join(DS, 'tokens')))) for (const r of cssRules(read(f))) for (const d of r.declarations) {
    const shadow = shadowOf(d), at = `${r.selector.replace(/\s+/g, ' ')} { ${d.prop}: ${d.value} }`
    const raw = [...shadow.matchAll(/#[\da-f]+|(?<![\w.-])[a-z][\w-]*/gi)].map(m => m[0]).filter(word => !SHADOW_WORDS.has(word.toLowerCase()))
    for (const word of raw) report(f, r.line, `${at} writes a shadow color by hand; take ${word} from a color token or a --shadow-* token`)
    if (!raw.length) for (const [, blur] of shadow.matchAll(SHADOW_BLUR)) if (parseFloat(blur) !== 0) report(f, r.line, `${at} writes a soft shadow by hand; a blur of ${blur} takes the whole shadow from a --shadow-* token`)
  }
})

const CLAMPS = /^(?:-webkit-)?line-clamp$/
const HIDES = /^hidden\b/
const CLAMP_BOX = /^-webkit-(?:inline-)?box\b/
const OPEN_CLAMP = /^(?:none|initial|unset|revert)\b/
const FIRST_LINE = 'var(--first-line)'
const TAKES_BACK = /-\s*(?:1\s*\*\s*)?var\(--first-line\)/
const lastOf = (declarations, props) => declarations.findLast(d => props.test(d.prop))?.value ?? ''
rule('css/shorten-keeps-accents', 'error', 'overflow: hidden cuts the top accent off a capital such as Ế. Text that ends in an ellipsis is cut at its sides only, with overflow: var(--shorten) and a min-width in the same rule; code that measures the text keeps overflow: hidden with padding-block. A line clamp keeps overflow: hidden, takes padding-top: var(--first-line) for the accents of its first line and gives it back with its top margin.', report => {
  for (const f of all.filter(f => f.endsWith('.css'))) for (const r of cssRules(read(f))) {
    const style = new Map(r.declarations.map(d => [d.prop, d.value]))
    const at = r.selector.replace(/\s+/g, ' '), overflow = style.get('overflow') ?? style.get('overflow-x') ?? ''
    if (overflow.startsWith('var(--shorten)')) {
      if (!style.has('min-width')) report(f, r.line, `${at} shortens with var(--shorten) and sets no min-width; a flex or grid item then keeps its full width, so add min-width: 0`)
    } else if (/^ellipsis\b/.test(style.get('text-overflow') ?? '') && HIDES.test(overflow) && !style.has('padding-block') && ![...style.keys()].some(prop => CLAMPS.test(prop))) {
      report(f, r.line, `${at} shortens text with overflow: ${overflow}; use overflow: var(--shorten) with a min-width`)
    }
    const clamps = r.declarations.some(d => CLAMPS.test(d.prop) && !OPEN_CLAMP.test(d.value))
    if (clamps && (CLAMP_BOX.test(style.get('display') ?? '') || HIDES.test(overflow))) {
      const room = lastOf(r.declarations, /^padding(?:-top|-block(?:-start)?)?$/).includes(FIRST_LINE)
      const back = TAKES_BACK.test(lastOf(r.declarations, /^margin(?:-top|-block(?:-start)?)?$/))
      if (!room || !back) report(f, r.line, `${at} clamps lines and cuts the accent of the first one; add padding-top: ${FIRST_LINE} and take it off the top margin: calc(-1 * ${FIRST_LINE})`)
    }
  }
  for (const f of all.filter(f => /\.[jt]sx$/.test(f) && !/\.stories\.[jt]sx$/.test(f))) {
    const code = stripJsComments(read(f))
    for (const m of code.matchAll(/\{[^{}]*\b(?:WebkitLineClamp|lineClamp):[^{}]*\}/g)) {
      if (!/\bpaddingTop:\s*[^,}]*var\(--first-line\)/.test(m[0]) || !/\bmarginTop:\s*[^,}]*-\s*(?:1\s*\*\s*)?var\(--first-line\)/.test(m[0])) report(f, lineAt(code, m.index), `an inline style clamps lines and cuts the accent of the first one; add paddingTop: '${FIRST_LINE}' and marginTop: 'calc(-1 * ${FIRST_LINE})'`)
    }
    for (const m of code.matchAll(/\{[^{}]*\btextOverflow:\s*['"]ellipsis['"][^{}]*\}/g)) {
      const hidden = m[0].match(/\boverflow(?:X)?:\s*['"](hidden\b[^'"]*)/)
      if (hidden && !/\bpaddingBlock:/.test(m[0])) report(f, lineAt(code, m.index), `an inline style shortens text with overflow: ${hidden[1]}; use overflow: 'var(--shorten)' with a minWidth`)
    }
  }
})

rule('css/no-raw-hover-color', 'error', 'Hover and press colors come from tokens (--hover-row, --hover-control, --hover-raised, --press) so they read darker than any surface; an opaque control on a tinted row uses color-mix with a surface token.', report => {
  for (const f of [...dsCss, ...productCss]) for (const r of cssRules(read(f))) {
    if (!/:hover|:active/.test(r.selector) || r.at.some(a => a.startsWith('@keyframes'))) continue
    for (const d of r.declarations) {
      if (!COLOR_PROPS.test(d.prop)) continue
      const value = d.value.replace(/color-mix\((?:[^()]|\([^()]*\))*var\(--[\w-]+\)(?:[^()]|\([^()]*\))*\)/g, 'TOKEN_MIX')
      if (d.prop === 'color' && /^(?:#fff|#ffffff)$/i.test(value)) continue
      if (RAW_COLOR.test(value)) report(f, r.line, `${r.selector.replace(/\s+/g, ' ')} { ${d.prop}: ${d.value} } uses a raw color in a hover/press rule; use var(--hover-control) and friends`)
    }
  }
})

rule('css/no-bare-focus-outline', 'error', 'The focus ring shows only after keyboard navigation ([data-focus=key]); a :focus outline flashes on every click.', report => {
  for (const f of [...dsCss, ...productCss]) for (const r of cssRules(read(f))) {
    for (const sel of splitTop(r.selector)) {
      if (!/:focus(?![-\w])/.test(sel) || sel.includes('[data-focus=key]')) continue
      const outline = r.declarations.find(d => /^outline(?:-style|-width|-color)?$/.test(d.prop) && !/^(?:none|0|0px)(?:\s*!important)?$/.test(d.value))
      if (outline) report(f, r.line, `${sel} sets outline: ${outline.value} on :focus; use [data-focus=key] … :focus-visible`)
    }
  }
})

const topLevel = (s, cut) => { const parts = []; let depth = 0, cur = ''; for (const c of s) { if (c === '(' || c === '[') depth++; if (c === ')' || c === ']') depth--; if (!depth && cut(c)) { if (cur) parts.push(cur); cur = '' } else cur += c } if (cur) parts.push(cur); return parts }
const compounds = selector => topLevel(selector.trim(), c => /[\s>+~]/.test(c))
const pseudoGroups = compound => { const groups = []; let depth = 0, open = -1; for (let i = 0; i < compound.length; i++) { const c = compound[i]; if (c === '(' && !depth++) open = i; if (c === ')' && !--depth) groups.push({ name: /:([\w-]+)$/.exec(compound.slice(0, open))?.[1] ?? '', body: compound.slice(open + 1, i) }) } return groups }
const outside = compound => { let out = '', depth = 0; for (const c of compound) { if (c === '(') depth++; else if (c === ')') depth--; else if (!depth) out += c } return out }
const named = compound => /[.#[]/.test(outside(compound)) || pseudoGroups(compound).some(g => /^(?:is|where)$/.test(g.name) && splitTop(g.body).every(arm => named(compounds(arm).at(-1) ?? '')))
rule('css/has-names-its-subject', 'error', 'After :has(), every later part of the selector names a class, an id or an attribute. Chrome keeps one list of what to restyle for all :has() rules, so a bare tag there restyles every such element on the page at each key typed, and * or :not() restyles the whole page. Give the part a class, or set the state as a class from React. Rules under @media print are exempt: they are not read on screen.', report => {
  for (const f of all.filter(f => f.endsWith('.css'))) for (const r of cssRules(read(f))) {
    if (!r.selector.includes(':has(') || r.at.some(a => /^@media\s+print\b/.test(a))) continue
    for (const sel of splitTop(r.selector)) {
      const parts = compounds(sel), from = parts.findIndex(p => p.includes(':has('))
      const bare = from < 0 ? undefined : parts.slice(from + 1).find(p => !named(p))
      if (bare) report(f, r.line, `${sel.replace(/\s+/g, ' ')} restyles every ${/^[a-z][\w-]*/i.exec(bare)?.[0] ?? 'element'} under its :has() at each change; give "${bare}" a class, an id or an attribute`)
    }
  }
})

const tokenDurations = Object.fromEntries([...read(join(DS, 'tokens', 'tokens.css')).matchAll(/(--duration-[\w-]+)\s*:\s*([\d.]+m?s)/g)].map(m => [m[1], m[2]]))
const ms = t => { t = t.trim(); const v = t.match(/^var\((--[\w-]+)\)$/); if (v) t = tokenDurations[v[1]] || '0ms'; const m = t.match(/^(-?[\d.]+)(m?s)$/); return m ? parseFloat(m[1]) * (m[2] === 's' ? 1000 : 1) : null }
const MOTION_CAP = 350
const MOTION_SHOWCASE = [join(DS, 'docs'), join(DS, 'foundations', 'MotionLab.css')]
rule('css/motion-duration-cap', 'error', `Interactive motion stays snappy: no transition or one-shot animation longer than ${MOTION_CAP}ms. Ambient loops (infinite) are exempt.`, report => {
  for (const f of [...dsCss, ...productCss].filter(f => !MOTION_SHOWCASE.some(s => f === s || under(f, s)))) for (const r of cssRules(read(f))) {
    if (r.at.some(a => a.startsWith('@keyframes'))) continue
    for (const d of r.declarations) {
      let durations = []
      if (d.prop === 'transition' || d.prop === 'animation') {
        for (const item of splitTop(d.value)) {
          if (d.prop === 'animation' && /\binfinite\b/.test(item)) continue
          const first = splitTop(item, ' ').map(ms).find(v => v !== null)
          if (first != null) durations.push(first)
        }
      } else if (d.prop === 'transition-duration' || d.prop === 'animation-duration') {
        if (d.prop === 'animation-duration' && /\binfinite\b/.test(r.body)) continue
        durations = splitTop(d.value).map(ms).filter(v => v !== null)
      }
      const slow = durations.filter(v => v > MOTION_CAP)
      if (slow.length) report(f, r.line, `${r.selector.replace(/\s+/g, ' ')} { ${d.prop}: ${d.value} } runs ${Math.max(...slow)}ms; keep interactive motion at ${MOTION_CAP}ms or less`)
    }
  }
})

const easings = readEasings(read(join(DS, 'tokens', 'tokens.css')))
const motionCss = [...dsCss, ...productCss].filter(f => !MOTION_SHOWCASE.some(s => f === s || under(f, s)))
const allCss = all.filter(f => f.endsWith('.css'))
const keyframesName = r => r.at.find(a => a.startsWith('@keyframes'))?.replace(/^@(?:-webkit-)?keyframes\s+/, '').trim() ?? null
const keyframeProps = new Map()
for (const f of allCss) for (const r of cssRules(read(f))) {
  const name = keyframesName(r)
  if (!name) continue
  if (!keyframeProps.has(name)) keyframeProps.set(name, new Set())
  for (const d of r.declarations) keyframeProps.get(name).add(d.prop)
}
const shown = selector => selector.replace(/\s+/g, ' ')
const OVERLAYS = ['popover', 'hcard', 'dialog', 'ap', 'side-peek', 'cmdm', 'selbar']
const ENTRANCES = new Set(['as-enter', 'enter', 'rise', 'pop', 'fade'])
const motionCode = [...dsCode, ...productCode].filter(f => !/\.(?:stories|test)\.[jt]sx?$/.test(f) && f !== join(DS, 'foundations', 'motion.ts') && f !== join(DS, 'foundations', 'MotionLab.tsx') && !under(f, join(DS, 'docs')))
const lineText = (code, index) => code.slice(code.lastIndexOf('\n', index) + 1, (code.indexOf('\n', index) + 1 || code.length + 1) - 1).trim()
const callArgs = (code, open) => { let depth = 0; for (let j = open; j < code.length; j++) { if (code[j] === '(') depth++; else if (code[j] === ')' && !--depth) return code.slice(open + 1, j) } return code.slice(open + 1) }

const motionFindings = (() => {
  let found = null
  return () => {
    if (found) return found
    found = []
    const add = (rule, file, line, subject, message) => found.push({ rule, file: rel(file), at: file, line, subject, message })
    for (const f of motionCss) {
      const rules = cssRules(read(f))
      const lit = new Map()
      const hoverable = new Set(rules.flatMap(r => splitTop(r.selector)).map(s => /^(.*?):(?:hover|active)$/.exec(s)?.[1]).filter(Boolean))
      for (const r of rules) {
        const hovered = splitTop(r.selector).some(s => hoverable.has(s) || /:(?:hover|active)/.test(s))
        const inKeyframes = Boolean(keyframesName(r))
        const inReduce = r.at.some(a => /prefers-reduced-motion\s*:\s*reduce/.test(a))
        for (const d of r.declarations) {
          for (const p of declarationProblems({ prop: d.prop, value: d.value, body: r.body, inKeyframes, inReduce, hovered, easings, keyframeProps })) {
            const subject = inKeyframes ? `@keyframes ${keyframesName(r)} { ${d.prop} }` : `${d.prop}: ${d.value}`
            add(p.rule, f, r.line, subject, inKeyframes ? `@keyframes ${keyframesName(r)} ${p.message}` : `${shown(r.selector)} ${p.message}`)
          }
          if (!inKeyframes && /^transition$/.test(d.prop) && splitTop(d.value).some(item => /^(?:background|background-color|color)\b/.test(item))) for (const s of splitTop(r.selector)) lit.set(s, r)
          if (!inKeyframes && d.prop === 'animation' && under(f, pagesDir)) {
            for (const item of splitTop(d.value)) {
              const name = splitTop(item, ' ').find(t => ENTRANCES.has(t))
              if (name && !/\.(?:arrived|[\w-]+-new)(?![\w-])/.test(r.selector) && !OVERLAYS.some(o => new RegExp(`\\.${o}(?![\\w-])`).test(r.selector))) add('css/entrance-on-arrival', f, r.line, `animation: ${item}`, `${shown(r.selector)} plays the entrance ${name} on every mount; put it under .arrived so only what arrives after mount enters`)
            }
          }
        }
        const body = r.declarations
        if (!under(f, join(DS, 'foundations')) && body.some(d => /^(?:-webkit-)?background-clip$/.test(d.prop) && /\btext\b/.test(d.value)) && body.some(d => /^animation(?:-name)?$/.test(d.prop) && !/^none\b/.test(d.value))) {
          add('css/shimmer-owner', f, r.line, 'background-clip: text with an animation', `${shown(r.selector)} draws its own text shimmer; use the shimmer class from design-system/foundations`)
        }
      }
      for (const r of rules) {
        if (keyframesName(r)) continue
        for (const s of splitTop(r.selector)) {
          const hover = /^(.*?):hover$/.exec(s)
          if (!hover || !lit.has(hover[1])) continue
          if (/--speed-highlight-in/.test(r.body)) continue
          add('css/highlight-in-zero', f, r.line, ':hover without var(--speed-highlight-in)', `${s} lights up over the base transition; add transition-duration: var(--speed-highlight-in), or use the .hl utility`)
        }
        const animated = r.declarations.some(d => /^animation(?:-name)?$/.test(d.prop) && !/^none\b/.test(d.value) && !/\binfinite\b/.test(d.value))
        if (!animated) continue
        for (const o of OVERLAYS) {
          if (!splitTop(r.selector).some(s => new RegExp(`^\\.${o}(?:\\[[^\\]]*\\]|:{1,2}[\\w-]+)*$`).test(s))) continue
          const jsx = readdirSync(dirname(f)).filter(n => /\.[jt]sx?$/.test(n) && !/\.(?:stories|test)\.[jt]sx?$/.test(n)).map(n => join(dirname(f), n))
          if (!jsx.some(j => /\b(?:useExit|exitGhost)(?:<[^<>()]*>)?\(/.test(stripJsComments(read(j))))) add('css/enter-needs-exit', f, r.line, `.${o} { animation }`, `.${o} animates in, but no part beside it calls useExit, so it vanishes in one frame; call useExit in its component`)
        }
      }
    }
    const defined = new Map()
    for (const f of motionCss) for (const r of cssRules(read(f))) {
      const name = keyframesName(r)
      if (!name) continue
      if (!defined.has(name)) defined.set(name, [])
      const entry = defined.get(name).find(e => e.file === f) ?? (defined.get(name).push({ file: f, line: r.line, parts: [] }), defined.get(name).at(-1))
      entry.parts.push(`${r.selector.replace(/\s+/g, '')}{${r.declarations.map(d => `${d.prop}:${d.value.replace(/\s+/g, ' ')}`).sort().join(';')}}`)
    }
    const used = new Set()
    for (const f of allCss) for (const r of cssRules(read(f))) for (const d of r.declarations) {
      if (!/^animation(?:-name)?$/.test(d.prop)) continue
      for (const item of splitTop(d.value)) for (const t of splitTop(item, ' ')) used.add(t)
    }
    const jsText = all.filter(f => /\.[jt]sx?$/.test(f)).map(f => stripJsComments(read(f))).join('\n')
    const bodies = new Map()
    for (const [name, entries] of [...defined].sort((a, b) => a[0].localeCompare(b[0]))) {
      for (const e of entries) {
        if (!used.has(name) && !new RegExp(`['"\`][^'"\`\\n]*(?<![\\w-])${name.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')}(?![\\w-])`).test(jsText)) add('css/no-unused-keyframes', e.file, e.line, `@keyframes ${name}`, `@keyframes ${name} is never played by a CSS animation or a JS animate; remove it`)
        const key = e.parts.sort().join('')
        if (bodies.has(key) && bodies.get(key) !== name) add('css/no-duplicate-keyframes', e.file, e.line, `@keyframes ${name}`, `@keyframes ${name} is the same motion as @keyframes ${bodies.get(key)}; play that one`)
        else if (!bodies.has(key)) bodies.set(key, name)
      }
    }
    const SCROLL_OWNED = ['pages/assist/chat.tsx', 'pages/assist/kit/follow.tsx', 'pages/assist/SessionView.tsx', 'pages/assist/AgentPanel.tsx', 'pages/assist/work/SessionPage.tsx', 'pages/assist/work/ChatPage.tsx'].map(p => join(SRC, ...p.split('/')))
    for (const f of motionCode) {
      const code = stripJsComments(read(f))
      for (const found of code.matchAll(/(\.animate|\buseExit|\bexitGhost|\buseFlip)(?:<[^<>()]*>)?\(/g)) {
        const m = Object.assign([found[1] + '('], { index: found.index })
        if (/function\s*$/.test(code.slice(Math.max(0, m.index - 12), m.index))) continue
        const args = callArgs(code, found.index + found[0].length - 1)
        const named = [...args.matchAll(/\b(duration|delay)\s*:\s*\d/g)].map(x => x[1])
        const positional = /^(?:\.animate)/.test(m[0]) ? [] : splitTop(args).slice(1).filter(a => /^\d+(?:\.\d+)?$/.test(a))
        if (named.length || positional.length) add('js/motion-token-only', f, lineAt(code, m.index), `${m[0]}${[...args.matchAll(/\b(?:duration|delay)\s*:\s*[\d.]+/g)].map(x => x[0]).concat(positional).join(', ')})`, `${m[0].replace('(', '')} is given ${[...named.map(n => `${n}: <number>`), ...positional].join(' and ')}; read the duration from the motion tokens in design-system/foundations/motion.ts`)
      }
      for (const m of code.matchAll(/function\s+(?:useExit|exitGhost|useFlip)\s*(?:<[^()]*?>)?\s*\(([^)]*)\)/g)) {
        if (/\b(?:duration|delay)\s*=\s*\d/.test(m[1])) add('js/motion-token-only', f, lineAt(code, m.index), `${m[0].replace(/\(.*$/s, '')}(${m[1].match(/\b(?:duration|delay)\s*=\s*[\d.]+/g).join(', ')})`, `${lineText(code, m.index).slice(0, 80)} defaults a duration to a number; default it to a motion token`)
      }
      for (const m of code.matchAll(/cubic-bezier\([^)]*\)/g)) add('js/motion-token-only', f, lineAt(code, m.index), m[0], 'writes a cubic-bezier curve in JS; read the easing from design-system/foundations/motion.ts')
      if (SCROLL_OWNED.includes(f)) {
        const own = code.search(/\b(?:function\s+useFollow|const\s+useFollow\s*=)/)
        const ownBody = own < 0 ? '' : objectAt(code, own)
        const ownEnd = own < 0 ? -1 : code.indexOf(ownBody, own) + ownBody.length
        for (const m of code.matchAll(/\bscrollIntoView\(|\bscrollTop\s*=(?!=)/g)) {
          if (own >= 0 && m.index > own && m.index < ownEnd) continue
          add('js/thread-scroll-owner', f, lineAt(code, m.index), m[0].replace(/\s+/g, ' '), `${m[0].replace(/\s*=$/, ' =')} scrolls the thread outside useFollow; let useFollow own the thread's scroll`)
        }
      }
      for (const m of code.matchAll(/\bkeys=(?:\{\s*\[?\s*)?(['"`])Ctrl[ +][^'"`\n]*\1/g)) add('js/keys-use-mod', f, lineAt(code, m.index), m[0], 'keys spells Ctrl, which is wrong on a Mac; write Mod and let Kbd show ⌘ or Ctrl')
      if (under(f, join(pagesDir, 'assist')) && /\.[jt]sx$/.test(f)) {
        for (const m of code.matchAll(/<[A-Za-z][\w.]*\b/g)) {
          let depth = 0, j = m.index + 1
          for (; j < code.length; j++) { const c = code[j]; if (c === '{') depth++; else if (c === '}') depth--; else if (c === '>' && !depth) break }
          const tag = code.slice(m.index, j + 1)
          if (/\brole=(["'])status\1|\brole=\{\s*['"]status['"]\s*\}/.test(tag) && /\bkey=/.test(tag)) add('js/status-stable-key', f, lineAt(code, m.index), `role="status" ${/\bkey=(?:\{[^}]*\}|(["'])[^"']*\1)/.exec(tag)[0]}`, `a role="status" element has a key, so each change mounts a new live region that screen readers may not announce; keep one region and change its text`)
        }
      }
    }
    return found
  }
})()

const motionTodo = readTodo(APP)
const motionStale = []
for (const [id, why] of Object.entries(MOTION_RULES)) rule(id, 'error', `${why} Hits already on main sit in ${TODO_FILE}, which can only shrink.`, report => {
  const mine = motionFindings().filter(f => f.rule === id)
  const { fresh, stale } = settleTodo(mine, motionTodo.filter(line => line.startsWith(`${id} | `)))
  for (const f of fresh) report(f.at, f.line, f.message)
  motionStale.push(...stale)
})

const RESERVED = {
  btn: 'components/actions/Button/Button.css', 'icon-btn': 'components/actions/IconButton/IconButton.css', chip: 'components/data-display/Chip/Chip.css',
  side: 'layout/Sidebar/Sidebar.css', panel: 'layout/Panel/Panel.css', row: 'layout/Row/Row.css', 'group-head': 'layout/List/List.css',
  popover: 'overlays/Popover/Popover.css', menu: 'overlays/Menu/Menu.css', dialog: 'overlays/Dialog/Dialog.css', toast: 'overlays/OverlayHost/OverlayHost.css',
  tip: 'overlays/Tooltip/Tooltip.css', halo: 'foundations/utilities.css', 'scroll-fade': 'foundations/scroll-fade.css', 'text-fade': 'foundations/scroll-fade.css', 'text-fade-block': 'foundations/scroll-fade.css',
}
rule('css/no-global-class-collision', 'error', 'Shared classes (.btn, .side, .row …) are defined once by their owner. Redefining one at top level elsewhere restyles it in every screen; scope it with an own class (.btn.ws-btn) instead.', report => {
  for (const f of all.filter(f => f.endsWith('.css'))) {
    if (under(f, join(DS, 'foundations'))) continue
    for (const r of cssRules(read(f))) {
      if (r.at.some(a => a.startsWith('@keyframes'))) continue
      for (const sel of splitTop(r.selector)) {
        const m = sel.match(/^\.([\w-]+)((?::{1,2}[\w-]+(?:\([^)]*\))?|\[[^\]]*\])*)$/)
        if (!m || !(m[1] in RESERVED)) continue
        if (f === join(DS, ...RESERVED[m[1]].split('/'))) continue
        report(f, r.line, `"${sel}" redefines the shared .${m[1]} (owned by ${RESERVED[m[1]]}); add an own class: .${m[1]}.<prefix>-name`)
      }
    }
  }
})

const FADE_OWNER = join(DS, 'foundations', 'scroll-fade.css')
const SURFACE = /var\(--(?:shell|panel|raised|paper|field|viewer-bar|side-bg|scroll-fade-bg)\b/
rule('css/edge-fade-owner', 'error', 'A fade of the surface color over content is drawn only by .scroll-fade (foundations/scroll-fade.css), which shows it once content has scrolled past the edge. A hand-made one stays on at rest and washes out the row next to it.', report => {
  for (const f of all.filter(f => f.endsWith('.css') && f !== FADE_OWNER && !under(f, join(DS, 'docs')))) {
    for (const r of cssRules(read(f))) {
      if (r.at.some(a => a.startsWith('@keyframes'))) continue
      const body = r.declarations
      if (body.some(d => d.prop === 'z-index' && /^-\d/.test(d.value))) continue
      for (const d of body) {
        if (!/^background(?:-image)?$/.test(d.prop)) continue
        for (const g of d.value.match(/linear-gradient\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g) || []) {
          if (/\btransparent\b/.test(g) && SURFACE.test(g)) report(f, r.line, `${r.selector.replace(/\s+/g, ' ')} fades the surface over the content next to it; put .scroll-fade on the scroll container (src/design-system/foundations/scroll-fade.css) and set --scroll-fade-inset or --scroll-fade-end on it`)
        }
      }
    }
  }
})

rule('icons/valid-icon-references', 'error', 'An icon name nothing defines renders an empty box. Design-system parts use only the shared icons in icons.js; pages and shell may also use the icons they register.', report => {
  const iconsText = dsCode.filter(f => f === join(DS, 'icons', 'icons.ts') || f.endsWith('-icons.ts')).map(read).join('\n')
  const shared = new Set([...iconsText.matchAll(/^\s*["']?([A-Za-z_][\w]*)["']?\s*:\s*['"`]<svg/gm)].map(m => m[1]))
  const registered = files => {
    const names = new Set(shared)
    for (const f of files) for (const m of read(f).matchAll(/registerIcons\(\s*\{([\s\S]*?)\}\s*\)/g)) for (const k of m[1].matchAll(/["']?([A-Za-z_]\w*)["']?\s*:\s*['"`]<svg/g)) names.add(k[1])
    return names
  }
  const dsDefined = registered(dsCode)
  const productDefined = registered(all.filter(f => !under(f, DS) && /\.[jt]sx?$/.test(f)))
  for (const f of [...dsCode, ...productCode]) {
    const defined = under(f, DS) ? dsDefined : productDefined
    const code = stripJsComments(read(f))
    const refs = [
      ...[...code.matchAll(/<Icon\b[^>]*?\bname=(?:"([^"]+)"|'([^']+)'|\{\s*['"]([^'"]+)['"]\s*\})/g)].map(m => ({ name: m[1] || m[2] || m[3], index: m.index })),
      ...[...code.matchAll(/\bicon=(?:"([^"]+)"|'([^']+)'|\{\s*['"]([^'"]+)['"]\s*\})/g)].map(m => ({ name: m[1] || m[2] || m[3], index: m.index })),
      ...[...code.matchAll(/\b(?:icon|fieldIcon)\s*:\s*['"]([A-Za-z_]\w*)['"]/g)].map(m => ({ name: m[1], index: m.index })),
    ]
    for (const r of refs) if (!defined.has(r.name)) report(f, lineAt(code, r.index), `icon "${r.name}" is not in src/design-system/icons/icons.ts${under(f, DS) ? '' : ' or registered with registerIcons'}`)
  }
})

rule('routing/no-raw-hash-links', 'error', "Links go through the router so they read #/… locally and /<workspace>/… in the product. Pass to=\"/issue/ADV-1\" to a design-system part, or href={hrefTo('/issue/ADV-1')} on a plain <a>.", report => {
  const HASH_HREF = /\bhref=(?:(["'])#\/[^"']*\1|\{[^{}]*?(["'`])#\/)/g
  for (const f of productCode) {
    const code = stripJsComments(read(f))
    for (const m of code.matchAll(HASH_HREF)) report(f, lineAt(code, m.index), `hash link built by hand; pass to="/…" to a design-system part or use href={hrefTo('/…')}`)
  }
})

const ALLOC_METHODS = new Set(['filter', 'map', 'slice', 'concat', 'flatMap', 'toSorted', 'toReversed', 'entries', 'keys', 'values'])
const PRIMITIVE_METHODS = new Set(['join', 'some', 'every', 'includes', 'find', 'findIndex', 'indexOf', 'lastIndexOf', 'reduce'])

function walkAst(node, visit) {
  if (!node || typeof node !== 'object') return
  visit(node)
  for (const [k, v] of Object.entries(node)) {
    if (k === 'loc' || k === 'start' || k === 'end' || k === 'tokens' || k === 'comments') continue
    if (Array.isArray(v)) for (const item of v) walkAst(item, visit)
    else if (v && typeof v === 'object' && 'type' in v) walkAst(v, visit)
  }
}

function allocatesRef(expr) {
  if (!expr) return false
  if (expr.type === 'ParenthesizedExpression' || expr.type === 'TSAsExpression' || expr.type === 'TSSatisfiesExpression' || expr.type === 'TSNonNullExpression') {
    return allocatesRef(expr.expression)
  }
  if (expr.type === 'ArrayExpression' || expr.type === 'ObjectExpression') return true
  if (expr.type === 'ConditionalExpression') return allocatesRef(expr.consequent) || allocatesRef(expr.alternate)
  if (expr.type === 'LogicalExpression') return allocatesRef(expr.left) || allocatesRef(expr.right)
  if ((expr.type === 'CallExpression' || expr.type === 'OptionalCallExpression')
    && (expr.callee?.type === 'MemberExpression' || expr.callee?.type === 'OptionalMemberExpression')
    && expr.callee.property?.type === 'Identifier') {
    const name = expr.callee.property.name
    if (PRIMITIVE_METHODS.has(name)) return false
    if (ALLOC_METHODS.has(name)) return true
  }
  return false
}

const NESTED_FN = new Set(['FunctionExpression', 'ArrowFunctionExpression', 'FunctionDeclaration', 'ObjectMethod', 'ClassMethod', 'ClassPrivateMethod'])

function collectReturns(node, out) {
  if (!node || typeof node !== 'object') return
  if (NESTED_FN.has(node.type)) return
  if (node.type === 'ReturnStatement' && node.argument) out.push(node.argument)
  for (const [k, v] of Object.entries(node)) {
    if (k === 'loc' || k === 'start' || k === 'end' || k === 'tokens' || k === 'comments') continue
    if (Array.isArray(v)) for (const item of v) collectReturns(item, out)
    else if (v && typeof v === 'object' && 'type' in v) collectReturns(v, out)
  }
}

function returnedExprs(fn) {
  if (!fn) return []
  if (fn.body?.type !== 'BlockStatement') return [fn.body]
  const out = []
  collectReturns(fn.body, out)
  return out
}

let productFindings
function checkProduct() {
  if (productFindings) return productFindings
  const selectors = [], nullValues = []
  for (const f of productCode) {
    if (/\.(?:stories|test)\.[jt]sx?$/.test(f)) continue
    const code = read(f)
    if (!/useStore|Select|\\u/.test(code)) continue
    const plugins = ['jsx', ...(f.endsWith('.ts') || f.endsWith('.tsx') ? ['typescript'] : [])]
    let ast
    try {
      ast = parseBabel(code, { sourceType: 'module', plugins })
    } catch {
      continue
    }
    walkAst(ast.program, node => {
      if (node.type === 'CallExpression' && node.callee?.type === 'Identifier' && node.callee.name === 'useStore') {
        const fn = node.arguments?.[0]
        if (!fn || (fn.type !== 'ArrowFunctionExpression' && fn.type !== 'FunctionExpression')) return
        if (returnedExprs(fn).some(allocatesRef)) selectors.push([f, node.loc?.start.line ?? 0])
      }
      if (node.type !== 'JSXOpeningElement' || node.name?.type !== 'JSXIdentifier' || node.name.name !== 'Select') return
      for (const attr of node.attributes ?? []) {
        if (attr.type !== 'JSXAttribute' || attr.name?.type !== 'JSXIdentifier' || attr.name.name !== 'value') continue
        const expr = attr.value?.type === 'JSXExpressionContainer' ? attr.value.expression : null
        if (expr?.type === 'NullLiteral' || (expr?.type === 'Identifier' && expr.name === 'undefined')) nullValues.push([f, attr.loc?.start.line ?? 0])
      }
    })
  }
  productFindings = { selectors, nullValues }
  return productFindings
}

rule('store/no-allocating-selector', 'error', 'useStore selectors must return existing store values or primitives; deriving a fresh array or object inside useStore causes an infinite render loop. Derive with useMemo outside useStore.', report => {
  for (const [file, line] of checkProduct().selectors) report(file, line, 'useStore selector allocates a new array or object reference; select the raw slice and derive with useMemo')
})

rule('ds/select-no-null-value', 'error', 'Select coerces option values with String(o.value); pass non-null string sentinel values (for example "all") instead of null or undefined.', report => {
  for (const [file, line] of checkProduct().nullValues) report(file, line, 'Select passed null or undefined value; use an explicit string sentinel value instead')
})

rule('code/no-number-cast', 'error', 'Text cast to a number is not a number: a menu width given as text drops the smallest and largest width without a word. Pass a number.', report => {
  for (const f of all.filter(f => /\.[jt]sx?$/.test(f))) {
    const code = stripJsComments(read(f))
    for (const m of code.matchAll(/\bas\s+unknown\s+as\s+number\b(?!\s*\[)/g)) report(f, lineAt(code, m.index), 'as unknown as number hides a value that is not a number; pass a number')
  }
})

const SOURCE_OWNER = join(SRC, 'lib', 'triage.ts')
rule('channels/source-lookup', 'error', 'A request’s channel is data. Its label, icon, noun and via come from sourceOf(kind) in src/lib/triage.ts, which also reads right for a channel this build does not know. Code elsewhere never compares a kind or channel to a channel id, and never indexes SOURCES.', report => {
  const owner = stripJsComments(read(SOURCE_OWNER))
  const known = [...objectAt(owner, owner.search(/\bSOURCES\s*=/)).matchAll(/^\s*['"]?([a-z][a-z0-9-]*)['"]?\s*:\s*\{/gm)].map(m => m[1])
  if (!known.length) { report(SOURCE_OWNER, 0, 'no SOURCES descriptors found; keep the channel descriptors in const SOURCES = { kind: { label, icon, noun, via } }'); return }
  const id = `(['"\`])(${known.join('|')})\\1`
  const subject = String.raw`(?:(?<![\w$.])(?:kind|channel)|\bsource\??\.kind|\??\.channel)\b`
  const compare = new RegExp(`${subject}\\s*[!=]==?\\s*${id}|${id}\\s*[!=]==?\\s*${subject}`, 'g')
  const second = new RegExp(`(?<![\\w$.])['"]?(${known.join('|')})['"]?\\s*:\\s*\\{[^{}]*?\\b(label|icon|noun|via)\\s*:`, 'g')
  const fix = 'read the words from sourceOf(kind) in src/lib/triage.ts (label, icon, noun, via); per-channel setup goes in a table keyed by kind'
  for (const f of appCode.filter(f => f !== SOURCE_OWNER && !/\.(?:stories|test)\.[jt]sx?$/.test(f))) {
    const code = stripJsComments(read(f))
    for (const m of code.matchAll(compare)) report(f, lineAt(code, m.index), `${m[0].replace(/\s+/g, ' ')} picks behaviour or words by channel id; ${fix}`)
    for (const m of code.matchAll(second)) report(f, lineAt(code, m.index), `${m[1]}: { ${m[2]}: … } is a second channel descriptor map; ${fix}`)
    for (const m of code.matchAll(/\bSOURCES\s*(?:\?\.)?\[/g)) report(f, lineAt(code, m.index), `SOURCES[…] renders nothing for a channel this build does not know; ${fix}`)
  }
})

const objectAt = (code, from) => { const i = code.indexOf('{', from); if (i < 0) return ''; let depth = 0; for (let j = i; j < code.length; j++) { if (code[j] === '{') depth++; else if (code[j] === '}' && !--depth) return code.slice(i, j + 1) } return code.slice(i) }
rule('stories/csf3-structure', 'error', 'Every part story file is CSF3: a default export with a title, and a Playground story with every prop on controls.', report => {
  for (const f of stories) {
    const code = stripJsComments(read(f))
    const def = code.match(/export\s+default\s+(\{|[A-Za-z_$][\w$]*)/)
    if (!def) { report(f, 0, 'no default export; export default { title, component, args }'); continue }
    let meta = def[1] === '{' ? objectAt(code, def.index) : ''
    if (def[1] !== '{') { const decl = code.match(new RegExp(`(?:const|let|var)\\s+${def[1]}\\s*=\\s*`)); meta = decl ? objectAt(code, decl.index) : '' }
    const title = meta.match(/\btitle\s*:\s*(['"`])([^'"`]+)\1/)
    if (!title) { report(f, lineAt(code, def.index), 'default export has no title'); continue }
    if (/^(?:Foundations|Introduction|Docs)\//.test(title[2])) continue
    if (!/export\s+(?:const|function|let)\s+Playground\b/.test(code) && !/export\s*\{[^}]*\bPlayground\b[^}]*\}/.test(code)) report(f, lineAt(code, def.index), `"${title[2]}" has no Playground story (README: Playground with every prop on controls, then one story per state)`, 'warning')
  }
})

rule('stories/accessible-queries', 'warning', 'play tests query like a user: by role, label or text through within(canvasElement). A class selector passes while the part is unusable.', report => {
  for (const f of stories) {
    const code = stripJsComments(read(f))
    for (const m of code.matchAll(/\bplay\s*[:(]/g)) {
      const open = code.slice(m.index).search(/(?:=>|\))\s*\{/)
      if (open < 0) continue
      const base = code.indexOf('{', m.index + open)
      const body = objectAt(code, base)
      for (const q of body.matchAll(/\.(querySelector|querySelectorAll|getElementsByClassName|getElementsByTagName|getElementById)\(/g)) report(f, lineAt(code, base + q.index), `play uses .${q[1]}(); query with within(canvasElement).getByRole / getByLabelText / getByText`)
    }
  }
})

const flowsDir = join(APP, 'scripts', 'flows')
const storyFiles = [...all, ...(existsSync(flowsDir) ? walk(flowsDir) : [])].filter(f => /\.stories\.[jt]sx?$/.test(f))
rule('stories/overlay-visible-waits', 'error', 'a play test waits for overlay content to be visible. Menus, popovers, dialogs and toasts fade in from opacity 0, and under load a check made the moment the part appears can land on that first frame.', report => {
  for (const f of storyFiles) {
    const code = stripJsComments(read(f))
    for (const m of code.matchAll(/expect\(\s*await\s+screen\.find(\w+)\((?:[^()\n]|\([^()\n]*\))*\)\s*\)\s*\.toBeVisible\(\)/g)) {
      report(f, lineAt(code, m.index), `expect(await screen.find${m[1]}(…)).toBeVisible() checks once; use await waitFor(() => expect(screen.get${m[1]}(…)).toBeVisible())`)
    }
    for (const m of code.matchAll(/(?:const|let)\s+(\w+)\s*=\s*(?:within\(\s*)?await\s+screen\.find\w+\(/g)) {
      const end = code.indexOf('\nexport ', m.index)
      const scope = code.slice(m.index, end < 0 ? code.length : end)
      const once = new RegExp(`(?<!waitFor\\(\\(\\) => )expect\\(\\s*${m[1]}(?:\\.(?:get|find|query)\\w*\\((?:[^()\\n]|\\([^()\\n]*\\))*\\))?\\s*\\)\\.toBeVisible\\(\\)`, 'g')
      for (const v of scope.matchAll(once)) report(f, lineAt(code, m.index + v.index), `${m[1]} comes from screen.find…, so expect(${m[1]}…).toBeVisible() checks overlay content once; wrap it in await waitFor(() => …)`)
    }
  }
})

const args = process.argv.slice(2)
const strict = args.includes('--strict'), json = args.includes('--json'), prune = args.includes('--prune')
const only = args.flatMap((a, i) => a === '--rule' ? [args[i + 1]] : a.startsWith('--rule=') ? [a.slice(7)] : [])
if (args.includes('--list')) {
  for (const r of RULES) console.log(`${r.id.padEnd(32)} ${r.severity.padEnd(7)} ${r.why}`)
  console.log(`\nstories/csf3-structure reports a missing Playground as a warning; a missing default export or title is an error. --strict turns every warning into an error.`)
  process.exit(0)
}
const unknown = only.filter(id => !RULES.some(r => r.id === id))
if (unknown.length) { console.error(`check-harness: unknown rule ${unknown.join(', ')} (see --list)`); process.exit(2) }

const findings = [], used = new Set()
const fileKey = f => rel(f)
for (const r of RULES.filter(r => !only.length || only.includes(r.id))) {
  const seen = new Set()
  r.run((file, line, message, severity = r.severity) => {
    const key = `${fileKey(file)}:${line}:${message}`
    if (seen.has(key)) return
    seen.add(key)
    const x = EXCEPTIONS.findIndex(e => e.rule === r.id && fileKey(file) === e.file && (!e.match || message.includes(e.match)) && e.expires >= TODAY)
    if (x >= 0) { used.add(x); return }
    findings.push({ rule: r.id, severity: strict ? 'error' : severity, file: fileKey(file), line, message })
  })
}
findings.push(...validateExceptions(EXCEPTIONS, {
  today: TODAY,
  required: ['rule', 'file', 'reason', 'expires', 'approvedBy'],
  file: 'scripts/check-harness.mjs',
  knownRules: new Set(RULES.map(r => r.id)),
  used,
  only,
  strict,
}))

findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule))
const errors = findings.filter(f => f.severity === 'error'), warnings = findings.filter(f => f.severity === 'warning')
const ran = RULES.filter(r => !only.length || only.includes(r.id))
const listedLeft = prune && motionStale.length ? pruneTodo(APP, motionStale) : null
if (json) {
  console.log(JSON.stringify({ rules: ran.map(r => r.id), errors: errors.length, warnings: warnings.length, findings, motionStale, pruned: listedLeft === null ? 0 : motionStale.length }, null, 2))
} else {
  for (const line of motionStale) console.log(`${TODO_FILE}  ${prune ? 'pruned ' : 'stale  '}  ${line}`)
  if (motionStale.length) console.log(prune
    ? `\n${motionStale.length} fixed motion hit(s) removed from ${TODO_FILE}; ${listedLeft} still listed. Commit the shorter list.`
    : `\n${motionStale.length} motion hit(s) in ${TODO_FILE} are fixed but still listed. This does not fail. Remove them with: npm --prefix app run check:harness -- --prune`)
  for (const f of findings) console.log(`${f.file}${f.line ? ':' + f.line : ''}  ${f.severity === 'error' ? 'error  ' : 'warning'}  ${f.rule}  ${f.message}`)
  const byRule = {}
  for (const f of findings) byRule[f.rule] = (byRule[f.rule] || 0) + 1
  if (findings.length) {
    console.log(`\nBy rule:`)
    for (const [id, n] of Object.entries(byRule).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${id}`)
    console.log(`\nRun npm run check:harness -- --list to see every rule. A justified exception goes in EXCEPTIONS in scripts/check-harness.mjs with reason, expires (<= 92d) and approvedBy.`)
  }
  console.log(`\ncheck-harness: ${errors.length ? 'failed' : 'ok'} (${ran.length} rules, ${errors.length} error(s), ${warnings.length} warning(s)${strict ? ', strict' : ''}${EXCEPTIONS.length ? `, ${used.size}/${EXCEPTIONS.length} exceptions used` : ''})`)
}
process.exit(errors.length ? 1 : 0)
