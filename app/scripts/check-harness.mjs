// Static design-system and UX harness: lint rules that read src/ without building or opening a browser.
//   node scripts/check-harness.mjs            errors fail (exit 1), warnings print
//   node scripts/check-harness.mjs --strict   warnings fail too
//   node scripts/check-harness.mjs --rule css/motion-duration-cap   run one rule (repeatable)
//   node scripts/check-harness.mjs --list     print every rule with its severity and reason
//   node scripts/check-harness.mjs --json     machine-readable findings
//   node scripts/check-harness.mjs --root /tmp/app-copy   lint another copy of the app
// The rulebook, with good and bad examples for each rule, is docs/LEGAN-HARNESS-RULES.md.
// Exceptions live in EXCEPTIONS below, each with a reason, an expiry date and who approved it (as in app/AGENTS.md).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootArg = process.argv.indexOf('--root')
// --root <app dir> runs the rules on another copy of the app (used to test the rules themselves)
const APP = rootArg > 0 ? process.argv[rootArg + 1] : fileURLToPath(new URL('..', import.meta.url))
const SRC = join(APP, 'src')
const DS = join(SRC, 'design-system')
const TODAY = new Date().toISOString().slice(0, 10)

// { rule: 'css/motion-duration-cap', file: 'src/design-system/…/X.css', match: 'optional substring of the finding', reason, expires: 'YYYY-MM-DD', approvedBy }
const EXCEPTIONS = [
]

// ---------- files ----------

const walk = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])
const all = walk(SRC)
const rel = f => relative(APP, f).split(sep).join('/')
const cache = new Map()
const read = f => { if (!cache.has(f)) cache.set(f, readFileSync(f, 'utf8')); return cache.get(f) }
const under = (f, dir) => f.startsWith(dir + sep)
const lineAt = (text, i) => { let n = 1; for (let k = 0; k < i && k < text.length; k++) if (text.charCodeAt(k) === 10) n++; return n }

const dsFiles = all.filter(f => under(f, DS))
const dsCss = dsFiles.filter(f => f.endsWith('.css'))
const dsCode = dsFiles.filter(f => /\.jsx?$/.test(f))
const stories = dsFiles.filter(f => f.endsWith('.stories.jsx'))
const pagesDir = join(SRC, 'pages')
const pageCode = all.filter(f => under(f, pagesDir) && /\.jsx?$/.test(f))
// app code outside the design system that draws visible chrome (the rail, the styleguide page)
const appChromeCode = all.filter(f => (under(f, join(SRC, 'shell')) || under(f, join(SRC, 'styleguide'))) && /\.jsx?$/.test(f))

// Blank out comments (keep newlines and offsets) so rules only see code and copy.
// Strings and template literals are kept; a `//` inside a string is not a comment.
function stripJsComments(src) {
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
    // JSX comments {/* … */} are handled by the block-comment branch above
    if (c === '"' || c === "'" || c === '`') quote = c
    out += c; i++
  }
  return out
}
const stripCssComments = src => src.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))

// Flat list of CSS style rules with the at-rules around them.
function cssRules(src) {
  const text = stripCssComments(src), rules = [], stack = []
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '{') {
      const prelude = text.slice(start, i).trim()
      const open = i
      if (prelude.startsWith('@')) { stack.push(prelude); start = i + 1; continue }
      let depth = 1, j = i + 1
      for (; j < text.length && depth; j++) { if (text[j] === '{') depth++; else if (text[j] === '}') depth-- }
      rules.push({ selector: prelude, body: text.slice(open + 1, j - 1), line: lineAt(text, start + (text.slice(start, i).length - text.slice(start, i).trimStart().length)), at: [...stack] })
      i = j - 1; start = j
    } else if (c === '}') { stack.pop(); start = i + 1 } else if (c === ';' && !stack.length) start = i + 1
  }
  return rules
}
const declarations = body => body.split(';').map(d => d.trim()).filter(Boolean).map(d => { const k = d.indexOf(':'); return k < 0 ? null : { prop: d.slice(0, k).trim().toLowerCase(), value: d.slice(k + 1).trim() } }).filter(Boolean)
const splitTop = (s, sepChar = ',') => { const parts = []; let depth = 0, cur = ''; for (const c of s) { if (c === '(') depth++; if (c === ')') depth--; if (c === sepChar && !depth) { parts.push(cur); cur = '' } else cur += c } parts.push(cur); return parts.map(p => p.trim()).filter(Boolean) }

// String literals and JSX text, with their offsets, from comment-free code.
function copyFragments(code) {
  const out = []
  for (const m of code.matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) out.push({ text: m[2], index: m.index, kind: 'string' })
  for (const m of code.matchAll(/>([^<>{}]*[A-Za-z—][^<>{}]*)</g)) {
    // skip arrow functions and comparisons: JSX text follows a tag close, so the char before > is a tag char
    const before = code.slice(Math.max(0, m.index - 1), m.index)
    if (before === '=' || before === '-') continue
    out.push({ text: m[1], index: m.index + 1, kind: 'jsx' })
  }
  return out
}

// ---------- rules ----------

const RULES = []
const rule = (id, severity, why, run) => RULES.push({ id, severity, why, run })

const LINEAR_BLUE = /#(?:5e6ad2|5e6bd2|6e7bf2|4e5ac0)\b|rgba?\(\s*94\s*,\s*106\s*,\s*210\b/gi
rule('brand/no-linear-blue', 'error', "Linear's indigo is Linear's brand. Legan's single accent is Legan Green, var(--accent) (#288164).", report => {
  for (const f of all.filter(f => /\.(css|jsx?|mdx|html)$/.test(f))) {
    // DomainModel.mdx documents the Linear-to-Legan mapping on purpose
    if (f.endsWith(`docs${sep}DomainModel.mdx`)) continue
    const text = read(f)
    for (const m of text.matchAll(LINEAR_BLUE)) {
      const line = text.split('\n')[lineAt(text, m.index) - 1]
      // the Styleguide's DiffView example shows the old accent as the removed line of a diff
      if (f.endsWith('Styleguide.jsx') && /type:\s*'remove'/.test(line)) continue
      report(f, lineAt(text, m.index), `${m[0]} is Linear blue; use var(--accent)`)
    }
  }
})

rule('brand/no-workbench-copy', 'error', 'Legan calls the agent space Work. "Workbench" stays only in routes, icon names, file names and the Linear mapping docs.', report => {
  for (const f of [...dsCode, ...pageCode, ...appChromeCode]) {
    const code = stripJsComments(read(f))
    for (const frag of copyFragments(code)) {
      if (!/\bWorkbench\b/.test(frag.text)) continue
      // module paths and route paths are not copy
      if (frag.kind === 'string' && /^[./@]|\.jsx?$|^\/|^[a-z][\w-]*$/.test(frag.text)) continue
      for (const m of frag.text.matchAll(/\bWorkbench\b/g)) report(f, lineAt(code, frag.index + m.index), `visible copy "${frag.text.trim().slice(0, 60)}" says Workbench; say Work`)
    }
  }
})

rule('copy/no-em-dash', 'error', 'app/AGENTS.md: copy is short, sentence case, no em dashes. Code comments may use them.', report => {
  for (const f of dsFiles.filter(f => /\.(jsx?|mdx)$/.test(f))) {
    const code = f.endsWith('.mdx') ? read(f).replace(/\{\/\*[\s\S]*?\*\/\}/g, m => m.replace(/[^\n]/g, ' ')) : stripJsComments(read(f))
    for (const m of code.matchAll(/—/g)) report(f, lineAt(code, m.index), `em dash in copy: "${code.split('\n')[lineAt(code, m.index) - 1].trim().slice(0, 70)}"; use a period, comma or colon`)
  }
})

const DEEP = /(?:from\s*|import\s*\(\s*|import\s+)['"]((?:\.\.?\/)+design-system\/(?:components|layout|overlays|icons|hooks|foundations|tokens|provider)\/[^'"]*)['"]/g
rule('ds/entry-only-imports', 'error', 'Pages import UI only from the design-system entry, so the entry stays the public API and the CSS cascade order holds.', report => {
  for (const f of pageCode) {
    const code = stripJsComments(read(f))
    for (const m of code.matchAll(DEEP)) report(f, lineAt(code, m.index), `deep import '${m[1]}'; import from '${m[1].slice(0, m[1].indexOf('design-system') + 'design-system'.length)}'`)
  }
})

const REL_IMPORT = /(?:from\s*|import\s*\(\s*|import\s+)['"](\.[^'"]*)['"]/g
rule('ds/no-app-imports', 'error', 'Design-system code is a self-contained atomic package and never imports app state, stores, shell or pages outside src/design-system/. Pass workspace data via DesignSystemProvider.', report => {
  for (const f of dsCode.filter(f => !f.endsWith('.stories.jsx'))) {
    const code = stripJsComments(read(f))
    for (const m of code.matchAll(REL_IMPORT)) {
      const target = resolve(dirname(f), m[1])
      if (target !== DS && !under(target, DS)) report(f, lineAt(code, m.index), `design-system imports outside its boundary ('${m[1]}'); inject app data through DesignSystemProvider instead`)
    }
  }
})

const RAW_HEX = /#[0-9a-f]{3,8}\b/gi
rule('ds/no-raw-hex-in-css', 'error', 'Design-system CSS consumes semantic tokens from tokens.css so Light and Dark themes work everywhere without hardcoded colors.', report => {
  const tokensFile = join(DS, 'tokens', 'tokens.css')
  for (const f of dsCss) {
    if (f === tokensFile) continue
    const text = stripCssComments(read(f)).replace(/url\([^)]*\)/g, m => ' '.repeat(m.length))
    for (const m of text.matchAll(RAW_HEX)) report(f, lineAt(text, m.index), `raw hex color ${m[0]}; use a semantic token from tokens/tokens.css`)
  }
})

// every part folder: components/<group>/<Name>, layout/<Name>, overlays/<Name>
const partDirs = [
  ...readdirSync(join(DS, 'components')).flatMap(g => statSync(join(DS, 'components', g)).isDirectory() ? readdirSync(join(DS, 'components', g)).map(n => join(DS, 'components', g, n)) : []),
  ...['layout', 'overlays'].flatMap(g => readdirSync(join(DS, g)).map(n => join(DS, g, n))),
].filter(d => statSync(d).isDirectory())
const classesIn = text => new Set([...stripCssComments(text).matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map(m => m[1]))
const dsClasses = new Set(dsCss.flatMap(f => [...classesIn(read(f))]))

rule('ds/complete-part-trio', 'error', 'A part is Name.jsx + Name.css + Name.stories.jsx in one folder (README "Adding a part"), so it is styled, documented and tested.', report => {
  for (const d of partDirs) {
    const name = basename(d), files = readdirSync(d)
    const jsx = files.find(n => n === `${name}.jsx`) || files.find(n => n.endsWith('.jsx') && !n.endsWith('.stories.jsx'))
    const css = files.find(n => n === `${name}.css`) || files.find(n => n.endsWith('.css'))
    if (!jsx && !css) { report(d, 0, `part folder ${name}/ has neither ${name}.jsx nor ${name}.css`); continue }
    if (!files.some(n => n.endsWith('.stories.jsx'))) report(d, 0, `${name}/ has no stories; add ${name}.stories.jsx with a Playground`)
    if (jsx && !css) {
      // a part drawn only with SVG and shared classes needs no CSS file; one that invents class names does
      const code = stripJsComments(read(join(d, jsx)))
      const used = [...code.matchAll(/className=(?:"([^"]+)"|'([^']+)'|\{`([^`]+)`\})/g)].flatMap(m => (m[1] || m[2] || m[3]).replace(/\$\{[^}]*\}/g, ' ').split(/\s+/)).filter(c => /^[a-z][\w-]*$/.test(c))
      const missing = [...new Set(used)].filter(c => !dsClasses.has(c))
      if (missing.length) report(join(d, jsx), 0, `${name}/ has no ${name}.css but uses classes no design-system CSS defines: ${missing.map(c => '.' + c).join(', ')}`)
    }
    for (const n of files.filter(n => /\.jsx$/.test(n))) {
      const code = stripJsComments(read(join(d, n)))
      for (const m of code.matchAll(/import\s+['"]\.\/([^'"]+\.css)['"]/g)) if (!files.includes(m[1])) report(join(d, n), lineAt(code, m.index), `imports ./${m[1]}, which does not exist`)
    }
  }
})

rule('ds/exported-from-index', 'error', 'A part the entry does not export cannot be used by pages and drifts out of Storybook and the styleguide.', report => {
  const index = stripJsComments(read(join(DS, 'index.js')))
  const referenced = new Set([...index.matchAll(/['"](\.\/[^'"]+)['"]/g)].map(m => join(DS, m[1])))
  for (const d of partDirs) {
    const files = readdirSync(d)
    const modules = files.filter(n => /\.jsx?$/.test(n) && !n.endsWith('.stories.jsx'))
    if (modules.length) {
      for (const n of modules) if (!referenced.has(join(d, n))) report(join(d, n), 0, `${rel(join(d, n))} is not exported from src/design-system/index.js`)
    } else {
      // CSS-only part (Input): the entry imports its CSS
      for (const n of files.filter(n => n.endsWith('.css'))) if (!referenced.has(join(d, n))) report(join(d, n), 0, `CSS-only part ${n} is not imported by src/design-system/index.js`)
    }
  }
})

const OLD_NAMES = ['Tip', 'Empty', 'Vessel']
rule('ds/glossary-names', 'error', 'GLOSSARY.md fixes the names: Tooltip not Tip, EmptyState not Empty, LeganLogo not Vessel, --hover-row/--hover-control not --hover-a/--hover-b.', report => {
  const names = OLD_NAMES.join('|')
  for (const f of [...dsCode, ...pageCode]) {
    const code = stripJsComments(read(f))
    const isStory = f.endsWith('.stories.jsx')
    // a story named Empty is a state ("the empty list"), not a part, so story exports are not checked
    if (!isStory) {
      for (const m of code.matchAll(new RegExp(`export\\s+(?:default\\s+)?(?:const|let|function|class)\\s+(${names})\\b`, 'g'))) report(f, lineAt(code, m.index), `exports ${m[1]}; the glossary name is ${{ Tip: 'Tooltip', Empty: 'EmptyState', Vessel: 'LeganLogo' }[m[1]]}`)
      for (const m of code.matchAll(/export\s*\{([^}]*)\}/g)) for (const n of m[1].split(',').map(s => s.trim().split(/\s+as\s+/).pop())) if (OLD_NAMES.includes(n)) report(f, lineAt(code, m.index), `exports ${n}; use the glossary name`)
    }
    for (const m of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]([^'"]*design-system[^'"]*|\.{1,2}\/[^'"]*)['"]/g)) {
      if (under(f, pagesDir) && !m[2].includes('design-system')) continue
      for (const n of m[1].split(',').map(s => s.trim().split(/\s+as\s+/)[0])) if (OLD_NAMES.includes(n)) report(f, lineAt(code, m.index), `imports ${n} from '${m[2]}'; use the glossary name`)
    }
  }
  for (const f of dsFiles.filter(f => /\.(css|jsx?|mdx)$/.test(f))) {
    const text = f.endsWith('.css') ? stripCssComments(read(f)) : f.endsWith('.mdx') ? read(f) : stripJsComments(read(f))
    for (const m of text.matchAll(/--hover-[ab](?![\w-])/g)) report(f, lineAt(text, m.index), `${m[0]} was renamed; use --hover-row or --hover-control`)
  }
})

const RAW_COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(/i
const COLOR_PROPS = /^(?:background(?:-color)?|color|border(?:-[a-z]+)?-color|border(?:-(?:top|right|bottom|left))?|outline(?:-color)?|box-shadow|fill|stroke)$/
rule('css/no-raw-hover-color', 'error', 'Hover and press colors come from tokens (--hover-row, --hover-control, --hover-raised, --press) so they read darker than any surface; an opaque control on a tinted row uses color-mix with a surface token.', report => {
  for (const f of dsCss) for (const r of cssRules(read(f))) {
    if (!/:hover|:active/.test(r.selector) || r.at.some(a => a.startsWith('@keyframes'))) continue
    for (const d of declarations(r.body)) {
      if (!COLOR_PROPS.test(d.prop)) continue
      // color-mix(in srgb, var(--surface), #0D1016 7%) is the approved form for an opaque hover
      const value = d.value.replace(/color-mix\((?:[^()]|\([^()]*\))*var\(--[\w-]+\)(?:[^()]|\([^()]*\))*\)/g, 'TOKEN_MIX')
      // white on a filled button (.primary, .danger) keeps its icon and text white
      if (d.prop === 'color' && /^(?:#fff|#ffffff)$/i.test(value)) continue
      if (RAW_COLOR.test(value)) report(f, r.line, `${r.selector.replace(/\s+/g, ' ')} { ${d.prop}: ${d.value} } uses a raw color in a hover/press rule; use var(--hover-control) and friends`)
    }
  }
})

rule('css/no-bare-focus-outline', 'error', 'The focus ring shows only after keyboard navigation ([data-focus=key]); a :focus outline flashes on every click.', report => {
  for (const f of dsCss) for (const r of cssRules(read(f))) {
    for (const sel of splitTop(r.selector)) {
      if (!/:focus(?![-\w])/.test(sel) || sel.includes('[data-focus=key]')) continue
      const outline = declarations(r.body).find(d => /^outline(?:-style|-width|-color)?$/.test(d.prop) && !/^(?:none|0|0px)(?:\s*!important)?$/.test(d.value))
      if (outline) report(f, r.line, `${sel} sets outline: ${outline.value} on :focus; use [data-focus=key] … :focus-visible`)
    }
  }
})

const tokenDurations = Object.fromEntries([...read(join(DS, 'tokens', 'tokens.css')).matchAll(/(--duration-[\w-]+)\s*:\s*([\d.]+m?s)/g)].map(m => [m[1], m[2]]))
const ms = t => { t = t.trim(); const v = t.match(/^var\((--[\w-]+)\)$/); if (v) t = tokenDurations[v[1]] || '0ms'; const m = t.match(/^(-?[\d.]+)(m?s)$/); return m ? parseFloat(m[1]) * (m[2] === 's' ? 1000 : 1) : null }
const MOTION_CAP = 350
// showcase surfaces animate slowly on purpose so the curve can be seen
const MOTION_SHOWCASE = [join(DS, 'docs'), join(DS, 'foundations', 'MotionLab.css')]
rule('css/motion-duration-cap', 'error', `Interactive motion stays snappy: no transition or one-shot animation longer than ${MOTION_CAP}ms. Ambient loops (infinite) are exempt.`, report => {
  for (const f of dsCss.filter(f => !MOTION_SHOWCASE.some(s => f === s || under(f, s)))) for (const r of cssRules(read(f))) {
    if (r.at.some(a => a.startsWith('@keyframes'))) continue
    for (const d of declarations(r.body)) {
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

// a shared class is defined once, in its owner; foundations may add shared interaction states
const RESERVED = {
  btn: 'components/actions/Button/Button.css', 'icon-btn': 'components/actions/IconButton/IconButton.css', chip: 'components/data-display/Chip/Chip.css',
  side: 'layout/Sidebar/Sidebar.css', panel: 'layout/Panel/Panel.css', row: 'layout/List/List.css', 'group-head': 'layout/List/List.css',
  popover: 'overlays/Popover/Popover.css', menu: 'overlays/Menu/Menu.css', dialog: 'overlays/Dialog/Dialog.css', toast: 'overlays/OverlayHost/OverlayHost.css',
  tip: 'overlays/Tooltip/Tooltip.css', halo: 'foundations/utilities.css',
}
rule('css/no-global-class-collision', 'error', 'Shared classes (.btn, .side, .row …) are defined once by their owner. Redefining one at top level elsewhere restyles it in every screen; scope it with an own class (.btn.ws-btn) instead.', report => {
  for (const f of all.filter(f => f.endsWith('.css'))) {
    if (under(f, join(DS, 'foundations'))) continue
    for (const r of cssRules(read(f))) {
      if (r.at.some(a => a.startsWith('@keyframes'))) continue
      for (const sel of splitTop(r.selector)) {
        // a bare base rule: the reserved class alone, optionally with pseudo-classes or attributes, no other class, no combinator
        const m = sel.match(/^\.([\w-]+)((?::{1,2}[\w-]+(?:\([^)]*\))?|\[[^\]]*\])*)$/)
        if (!m || !(m[1] in RESERVED)) continue
        if (f === join(DS, ...RESERVED[m[1]].split('/'))) continue
        report(f, r.line, `"${sel}" redefines the shared .${m[1]} (owned by ${RESERVED[m[1]]}); add an own class: .${m[1]}.<prefix>-name`)
      }
    }
  }
})

rule('icons/valid-icon-references', 'error', 'An icon name nothing defines renders an empty box. Design-system parts use only the shared icons in icons.js.', report => {
  const iconsText = read(join(DS, 'icons', 'icons.js'))
  const defined = new Set([...iconsText.matchAll(/^\s*["']?([A-Za-z_][\w]*)["']?\s*:\s*['"`]<svg/gm)].map(m => m[1]))
  for (const f of dsCode) for (const m of read(f).matchAll(/registerIcons\(\s*\{([\s\S]*?)\}\s*\)/g)) for (const k of m[1].matchAll(/["']?([A-Za-z_]\w*)["']?\s*:\s*['"`]<svg/g)) defined.add(k[1])
  for (const f of dsCode) {
    const code = stripJsComments(read(f))
    const refs = [
      ...[...code.matchAll(/<Icon\b[^>]*?\bname=(?:"([^"]+)"|'([^']+)'|\{\s*['"]([^'"]+)['"]\s*\})/g)].map(m => ({ name: m[1] || m[2] || m[3], index: m.index })),
      ...[...code.matchAll(/\bicon=(?:"([^"]+)"|'([^']+)'|\{\s*['"]([^'"]+)['"]\s*\})/g)].map(m => ({ name: m[1] || m[2] || m[3], index: m.index })),
      // icon: 'name' in data tables (STATUSES, story args), and fieldIcon / KIND_ICONS style maps
      ...[...code.matchAll(/\b(?:icon|fieldIcon)\s*:\s*['"]([A-Za-z_]\w*)['"]/g)].map(m => ({ name: m[1], index: m.index })),
    ]
    for (const r of refs) if (!defined.has(r.name)) report(f, lineAt(code, r.index), `icon "${r.name}" is not in src/design-system/icons/icons.js`)
  }
})

// the object literal starting at the { at or after `from`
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
    // play: async ({ canvasElement }) => { … }  or  async play({ canvasElement }) { … }
    for (const m of code.matchAll(/\bplay\s*[:(]/g)) {
      const open = code.slice(m.index).search(/(?:=>|\))\s*\{/)
      if (open < 0) continue
      const base = code.indexOf('{', m.index + open)
      const body = objectAt(code, base)
      for (const q of body.matchAll(/\.(querySelector|querySelectorAll|getElementsByClassName|getElementsByTagName|getElementById)\(/g)) report(f, lineAt(code, base + q.index), `play uses .${q[1]}(); query with within(canvasElement).getByRole / getByLabelText / getByText`)
    }
  }
})

// ---------- run ----------

const args = process.argv.slice(2)
const strict = args.includes('--strict'), json = args.includes('--json')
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
// the exception registry is itself checked: complete, unexpired and still needed
EXCEPTIONS.forEach((e, i) => {
  const at = `scripts/check-harness.mjs`
  const missing = ['rule', 'file', 'reason', 'expires', 'approvedBy'].filter(k => !e[k])
  if (missing.length) findings.push({ rule: 'harness/exception-registry', severity: 'error', file: at, line: 0, message: `exception #${i + 1} is missing ${missing.join(', ')}` })
  else if (!/^\d{4}-\d{2}-\d{2}$/.test(e.expires)) findings.push({ rule: 'harness/exception-registry', severity: 'error', file: at, line: 0, message: `exception #${i + 1} expires "${e.expires}"; use YYYY-MM-DD` })
  else if (e.expires < TODAY) findings.push({ rule: 'harness/exception-registry', severity: 'error', file: at, line: 0, message: `exception for ${e.rule} in ${e.file} expired on ${e.expires}; fix the code or renew it with a new approval` })
  else if (!RULES.some(r => r.id === e.rule)) findings.push({ rule: 'harness/exception-registry', severity: 'error', file: at, line: 0, message: `exception #${i + 1} names unknown rule ${e.rule}` })
  else if (!used.has(i) && (!only.length || only.includes(e.rule))) findings.push({ rule: 'harness/exception-registry', severity: strict ? 'error' : 'warning', file: at, line: 0, message: `exception for ${e.rule} in ${e.file} matches nothing; remove it` })
})

findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule))
const errors = findings.filter(f => f.severity === 'error'), warnings = findings.filter(f => f.severity === 'warning')
const ran = RULES.filter(r => !only.length || only.includes(r.id))
if (json) {
  console.log(JSON.stringify({ rules: ran.map(r => r.id), errors: errors.length, warnings: warnings.length, findings }, null, 2))
} else {
  for (const f of findings) console.log(`${f.file}${f.line ? ':' + f.line : ''}  ${f.severity === 'error' ? 'error  ' : 'warning'}  ${f.rule}  ${f.message}`)
  const byRule = {}
  for (const f of findings) byRule[f.rule] = (byRule[f.rule] || 0) + 1
  if (findings.length) {
    console.log(`\nBy rule:`)
    for (const [id, n] of Object.entries(byRule).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${id}`)
    console.log(`\nRules and examples: docs/LEGAN-HARNESS-RULES.md. A justified exception goes in EXCEPTIONS in scripts/check-harness.mjs with reason, expires and approvedBy.`)
  }
  console.log(`\ncheck-harness: ${errors.length ? 'failed' : 'ok'} (${ran.length} rules, ${errors.length} error(s), ${warnings.length} warning(s)${strict ? ', strict' : ''}${EXCEPTIONS.length ? `, ${used.size}/${EXCEPTIONS.length} exceptions used` : ''})`)
}
process.exit(errors.length ? 1 : 0)
