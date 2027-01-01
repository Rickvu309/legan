import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

const read = path => readFileSync(path, 'utf8')
const load = (app, path) => import(pathToFileURL(join(app, path)).href)
const under = (file, dir) => file.startsWith(dir + sep)
const lineAt = (text, offset) => {
  let line = 1
  for (let i = 0; i < offset && i < text.length; i++) if (text.charCodeAt(i) === 10) line++
  return line
}

const RULE_NAME = '(@[\\w-]+/)?[a-z][\\w-]*(/[\\w-]+)?'
const LINT_DIRECTIVE = new RegExp(`^(//|/\\*)\\s*(eslint|oxlint)-(disable(-line|-next-line)?|enable)\\s+${RULE_NAME}(\\s*,\\s*${RULE_NAME})*\\s*(\\*/)?$`)
const LINEAR_BLUE = /#(?:5e6ad2|5e6bd2|6e7bf2|4e5ac0)\b|rgba?\(\s*94\s*,\s*106\s*,\s*210\b/gi
const COLOR_LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch)\(|(?<![\w-])(?:white|black)(?![\w-])/gi
const COLOR_LITERAL_TEST = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch)\(|(?<![\w-])(?:white|black)(?![\w-])/i
const RAW_COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(/i
const COLOR_PROPS = /^(?:background(?:-color)?|color|border(?:-[a-z]+)?-color|border(?:-(?:top|right|bottom|left))?|outline(?:-color)?|box-shadow|fill|stroke)$/
const SPACING_PROPS = /^(?:padding(?:-(?:top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?|margin(?:-(?:top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?|gap|row-gap|column-gap)$/
const INLINE_SPACING_PROPS = new Set([
  'padding', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'paddingInline', 'paddingBlock',
  'margin', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft', 'marginInline', 'marginBlock',
  'gap', 'rowGap', 'columnGap',
])
const INLINE_COLOR_PROPS = new Set(['color', 'background', 'backgroundColor', 'borderColor', 'outlineColor', 'fill', 'stroke'])
const REUSE_CLASSES = new Map(Object.entries({
  avatar: 'Avatar', btn: 'Button', 'icon-btn': 'IconButton', chip: 'Chip', tab: 'Tabs', kbd: 'Kbd', input: 'Input', textarea: 'Textarea',
  checkbox: 'Checkbox', toggle: 'Toggle', fld: 'Field', sel: 'Select', row: 'Row', 'group-head': 'GroupHead',
  app: 'Frame', rail: 'Rail', side: 'Sidebar', panel: 'Panel', dialog: 'Dialog', popover: 'Popover', 'menu-item': 'Menu', 'menu-search': 'Menu', dtable: 'DataTable',
}))
const DS_ENTRIES = ['index.ts', 'index', 'signin.ts']
const NATIVE_INPUTS = new Set(['file', 'color', 'range', 'hidden'])

const TYPE_WRAPPERS = new Set(['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion', 'TSInstantiationExpression', 'ParenthesizedExpression'])

function bare(node) {
  while (node && TYPE_WRAPPERS.has(node.type)) node = node.expression
  return node
}

function staticClassNames(node) {
  const expr = bare(node)
  if (!expr) return []
  switch (expr.type) {
    case 'StringLiteral': return expr.value.split(/\s+/)
    case 'TemplateLiteral': return expr.quasis.flatMap(q => q.value.cooked?.split(/\s+/) || [])
    case 'BinaryExpression': return expr.operator === '+' ? [...staticClassNames(expr.left), ...staticClassNames(expr.right)] : []
    case 'LogicalExpression': return [...(expr.operator === '&&' ? [] : staticClassNames(expr.left)), ...staticClassNames(expr.right)]
    case 'ConditionalExpression': return [...staticClassNames(expr.consequent), ...staticClassNames(expr.alternate)]
    default: return []
  }
}

function staticLiteral(raw) {
  const node = bare(raw)
  if (node?.type === 'StringLiteral') return node.value
  if (node?.type === 'TemplateLiteral' && !node.expressions.length) return node.quasis[0].value.cooked
  return undefined
}

const EM_DASH = /\u2014|&(?:mdash|#0*8212|#x0*2014);|\\u(?:2014|\{0*2014\})/gi
const MIDDLE_DOT = /\u00b7|&(?:middot|#0*183|#x0*b7);|\\(?:xB7|u(?:00B7|\{0*B7\}))/gi
const MOTION_CAP = 350

const FORM_FIELDS = new Set(['Input', 'Textarea', 'Select', 'Field', 'PrefixInput', 'ColorField', 'Checkbox', 'Toggle', 'form', 'input', 'textarea', 'select'])

const PROP_TRAPS = {
  PrefixInput: {
    ariaLabel: { fix: 'Replace ariaLabel with aria-label on PrefixInput.' },
  },
  EmptyState: {
    description: { fix: 'Replace description with text on EmptyState.' },
  },
  Row: {
    label: { fix: 'Replace label with title on Row.' },
  },
}

const TEXT_CLASS_HINTS = {
  '12px': 'var(--text-xs) or .type-caption / <Text size="xs">',
  '13px': 'var(--text-sm) or <Text size="sm">',
  '14px': 'var(--text-md) or <Text size="md">',
  '15px': 'var(--text-lg) or .type-reading / .type-section / <Text size="lg">',
  '19px': 'var(--text-editor-heading) or .type-editor-heading',
  '20px': 'var(--text-xl) or <Text size="xl">',
  '24px': 'var(--text-2xl) or .type-title / <Text variant="title">',
  '32px': 'var(--text-3xl) or <Text size="3xl">',
  '11px': 'var(--text-2xs) or <Text size="2xs">',
}

function walkFiles(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist' || entry.name === 'storybook-static') return []
    const full = realpathSync(join(dir, entry.name))
    return entry.isDirectory() ? walkFiles(full) : [full]
  })
}

const stripCssComments = src => src.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))

function stripJsComments(src) {
  if (!src.includes('//') && !src.includes('/*')) return src
  let out = '', start = 0, quote = null
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quote) {
      if (c === '\\') i++
      else if (c === quote || (c === '\n' && quote !== '`')) quote = null
      continue
    }
    if (c === '"' || c === "'" || c === '`') quote = c
    if (c !== '/' || (src[i + 1] !== '/' && src[i + 1] !== '*')) continue
    const line = src[i + 1] === '/'
    const end = src.indexOf(line ? '\n' : '*/', i + 2)
    const stop = end < 0 ? src.length : line ? end : end + 2
    out += src.slice(start, i) + src.slice(i, stop).replace(/[^\n]/g, ' ')
    start = stop
    i = stop - 1
  }
  return start ? out + src.slice(start) : src
}

function cssRules(text) {
  let cursor = 0, line = 1
  const nextLine = offset => {
    for (; cursor < offset; cursor++) if (text.charCodeAt(cursor) === 10) line++
    return line
  }
  const rules = []
  const stack = []
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '{') {
      const prelude = text.slice(start, i).trim()
      const open = i
      if (prelude.startsWith('@')) { stack.push(prelude); start = i + 1; continue }
      let depth = 1, j = i + 1
      for (; j < text.length && depth; j++) { if (text[j] === '{') depth++; else if (text[j] === '}') depth-- }
      const body = text.slice(open + 1, j - 1)
      rules.push({ selector: prelude, body, declarations: declarationsWithLines(body, open + 1, nextLine), at: [...stack] })
      i = j - 1
      start = j
    } else if (c === '}') { stack.pop(); start = i + 1 } else if (c === ';' && !stack.length) start = i + 1
  }
  return rules
}

function declarationsWithLines(body, offset, nextLine) {
  const result = []
  for (const segment of body.split(';')) {
    const trimmed = segment.trim()
    if (trimmed) {
      const colon = trimmed.indexOf(':')
      if (colon > 0) {
        const lead = segment.indexOf(trimmed[0])
        result.push({
          prop: trimmed.slice(0, colon).trim().toLowerCase(),
          value: trimmed.slice(colon + 1).trim(),
          line: nextLine(offset + Math.max(0, lead)),
        })
      }
    }
    offset += segment.length + 1
  }
  return result
}

function splitTop(str, sepChar = ',') {
  const parts = []
  let depth = 0, cur = ''
  for (const c of str) {
    if (c === '(') depth++
    if (c === ')') depth--
    if (c === sepChar && !depth) { parts.push(cur); cur = '' } else cur += c
  }
  parts.push(cur)
  return parts.map(p => p.trim()).filter(Boolean)
}

function resolveTargets(app, targets, changed) {
  const repoRoot = dirname(app)
  const files = new Set()
  const isAuditable = file => /\.(?:css|[cm]?jsx?|tsx?)$/.test(file)

  const addPath = full => {
    if (!existsSync(full)) return false
    const path = realpathSync(full)
    const st = statSync(path)
    if (st.isDirectory()) {
      for (const f of walkFiles(path)) if (isAuditable(f)) files.add(f)
    } else if (isAuditable(path)) {
      files.add(path)
    }
    return true
  }

  if (changed) {
    let gitRoot = repoRoot
    try {
      gitRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: repoRoot, encoding: 'utf8' }).trim()
    } catch {}
    const listed = []
    for (const args of [['diff', '--name-only', 'HEAD'], ['ls-files', '--others', '--exclude-standard']]) {
      try {
        const out = execFileSync('git', args, { cwd: gitRoot, encoding: 'utf8' })
        listed.push(...out.split('\n').map(s => s.trim()).filter(Boolean))
      } catch {}
    }
    for (const rel of new Set(listed)) {
      const full = join(gitRoot, rel)
      if (existsSync(full) && isAuditable(full)) files.add(full)
    }
  }

  for (const raw of targets) {
    const pageDir = join(app, 'src/pages', raw)
    if (existsSync(pageDir) && statSync(pageDir).isDirectory()) {
      addPath(pageDir)
      continue
    }
    const candidates = [resolve(process.cwd(), raw), resolve(repoRoot, raw), resolve(app, raw)]
    const hit = candidates.find(candidate => existsSync(candidate))
    if (!hit) throw new Error(`Cannot find audit target "${raw}".`)
    addPath(hit)
  }

  if (!targets.length && !changed) {
    addPath(join(app, 'src/pages'))
  }

  return [...files].sort()
}

function buildTokenLookups(tokensCss) {
  const spacingByPx = new Map()
  const fontSizeByPx = new Map()
  const radiusByPx = new Map()
  const durations = {}
  for (const match of tokensCss.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;}\n]+)/gi)) {
    const name = match[1]
    const value = match[2].trim()
    if (name.startsWith('--space-') && value !== '0px') spacingByPx.set(value, name)
    if (name.startsWith('--text-')) fontSizeByPx.set(value, name)
    if (name.startsWith('--r-') && !radiusByPx.has(value)) radiusByPx.set(value, name)
    if (name.startsWith('--duration-') || name.startsWith('--speed-')) durations[name] = value
  }
  radiusByPx.set('999px', '--r-pill')
  return { spacingByPx, fontSizeByPx, radiusByPx, durations }
}

function durationMs(token, durations) {
  let raw = token.trim()
  const varMatch = raw.match(/^var\((--[\w-]+)\)$/)
  if (varMatch) raw = durations[varMatch[1]] || '0ms'
  const num = raw.match(/^(-?[\d.]+)(m?s)$/)
  return num ? parseFloat(num[1]) * (num[2] === 's' ? 1000 : 1) : null
}

function startsWithHashRoute(node) {
  const expr = bare(node)
  if (!expr) return null
  if (expr.type === 'StringLiteral' && expr.value.startsWith('#/')) return expr.value
  if (expr.type === 'TemplateLiteral' && expr.quasis[0]?.value?.cooked?.startsWith('#/')) return expr.quasis[0].value.cooked
  if (expr.type === 'BinaryExpression' && expr.operator === '+') return startsWithHashRoute(expr.left)
  return null
}

function jsxElementsIn(node, found = []) {
  if (!node || typeof node !== 'object') return found
  if (node.type === 'JSXElement') found.push(node)
  for (const key in node) {
    if (key === 'loc' || key === 'start' || key === 'end' || !Object.hasOwn(node, key)) continue
    const child = node[key]
    if (Array.isArray(child)) child.forEach(item => jsxElementsIn(item, found))
    else if (child && typeof child.type === 'string') jsxElementsIn(child, found)
  }
  return found
}

function jsxText(element) {
  return element.children.map(child => child.type === 'JSXText' ? child.value
    : child.type === 'JSXExpressionContainer' ? staticLiteral(child.expression) ?? ''
    : child.type === 'JSXElement' ? jsxText(child) : '').join('').trim()
}

function attrValue(attrs, name) {
  const attr = attrs.find(a => a.type === 'JSXAttribute' && a.name?.name === name)
  if (!attr) return undefined
  if (attr.value == null) return true
  return staticLiteral(attr.value.type === 'JSXExpressionContainer' ? attr.value.expression : attr.value) ?? null
}

function jsxName(node) {
  if (!node) return null
  if (node.type === 'JSXIdentifier') return node.name
  if (node.type === 'JSXMemberExpression') return jsxName(node.object) + '.' + jsxName(node.property)
  return null
}

function propKeyName(raw) {
  const node = bare(raw)
  if (!node) return null
  if (node.type === 'Identifier') return node.name
  if (node.type === 'StringLiteral') return node.value
  return null
}

export async function audit(app, targets = [], options = {}) {
  const started = Date.now()
  const repoRoot = dirname(app)
  const srcDir = realpathSync(join(app, 'src'))
  const dsDir = join(srcDir, 'design-system')
  const pagesDir = join(srcDir, 'pages')
  const tokensFile = join(dsDir, 'tokens/tokens.css')
  const tokensCss = read(tokensFile)
  const { spacingByPx, fontSizeByPx, radiusByPx, durations } = buildTokenLookups(tokensCss)

  const require = createRequire(join(app, 'package.json'))
  const { parse: babelParse } = require('@babel/parser')
  const postcss = require('postcss')
  const tokenize = require('postcss/lib/tokenize')
  const { inspectTokens } = await load(app, 'scripts/token-contract.mjs')
  const { localPath } = await load(app, 'scripts/atomic-design.mjs')
  const motion = await load(app, 'scripts/motion-rules.mjs')
  const easings = motion.readEasings(tokensCss)
  const motionListed = new Set(motion.readTodo(app))
  const motionShowcase = [join(dsDir, 'docs'), join(dsDir, 'foundations', 'MotionLab.css')]

  const files = resolveTargets(app, targets, !!options.changed)
  const allSrcFiles = walkFiles(srcDir).filter(f => /\.(css|[jt]sx?|mdx)$/.test(f))
  const definedTokens = new Set()
  const dsTokens = new Set()
  const { icons } = await load(app, 'src/design-system/icons/icons.ts')
  const validIcons = new Set(Object.keys(icons))

  for (const f of allSrcFiles) {
    const src = read(f)
    const relSrc = relative(srcDir, f).split(sep).join('/')
    if (src.includes('--')) {
      const tok = inspectTokens(relSrc, src)
      for (const name of tok.defined) {
        definedTokens.add(name)
        if (relSrc.startsWith('design-system/')) dsTokens.add(name)
      }
    }
    if (/\.[jt]sx?$/.test(f) && src.includes('registerIcons')) {
      for (const m of src.matchAll(/registerIcons\(\s*\{([\s\S]*?)\}\s*\)/g)) {
        for (const k of m[1].matchAll(/["']?([A-Za-z_]\w*)["']?\s*:\s*['"`]<svg/g)) validIcons.add(k[1])
      }
    }
  }

  const findings = []
  const seen = new Set()
  const add = (file, line, severity, rule, message, fix) => {
    const rel = relative(repoRoot, file).split(sep).join('/')
    const key = `${rel}:${line}:${rule}:${message}`
    if (seen.has(key)) return
    seen.add(key)
    findings.push({ file: rel, line, severity, rule, message, fix })
  }

  for (const file of files) {
    const source = read(file)
    const ext = extname(file).slice(1)
    const isCss = ext === 'css'
    const isJs = /^(?:[cm]?jsx?|tsx?)$/.test(ext)
    const isDs = under(file, dsDir)
    const isStory = /\.stories\.[jt]sx?$/.test(file)
    const isPage = under(file, pagesDir) && !isStory

    let parsedAst = null
    if (isJs) {
      const plugins = ext === 'ts' ? ['typescript'] : ext === 'tsx' ? ['typescript', 'jsx'] : ['jsx']
      try {
        parsedAst = babelParse(source, { sourceType: 'module', plugins, createImportExpressions: true, sourceFilename: file })
        for (const c of parsedAst.comments || []) {
          if (c.start === 0 && source.startsWith('#!')) continue
          const text = source.slice(c.start, c.end)
          if (LINT_DIRECTIVE.test(text)) continue
          add(file, c.loc.start.line, 'error', 'comments/no-comments', `Comment found: ${text.replace(/\s+/g, ' ').trim().slice(0, 60)}`, 'Remove the comment. Name identifiers clearly and put rationale in commit messages.')
        }
      } catch {}
    } else if (isCss) {
      const cssTokens = tokenize(new postcss.Input(source, { from: file }))
      while (!cssTokens.endOfFile()) {
        const [type, text, start] = cssTokens.nextToken()
        if (type === 'comment') {
          add(file, lineAt(source, start), 'error', 'comments/no-comments', `CSS comment found: ${text.replace(/\s+/g, ' ').trim().slice(0, 60)}`, 'Remove the CSS comment.')
        }
      }
    }

    const uncommented = isJs ? stripJsComments(source) : isCss ? stripCssComments(source) : source

    for (const m of uncommented.matchAll(EM_DASH)) {
      add(file, lineAt(uncommented, m.index), 'error', 'copy/no-em-dash', 'Em dash is banned in product copy and code.', 'Use natural wording, commas or spacing instead of an em dash.')
    }
    for (const m of uncommented.matchAll(MIDDLE_DOT)) {
      add(file, lineAt(uncommented, m.index), 'error', 'copy/no-middle-dot', 'Middle dot is banned in product copy and code.', 'Separate metadata with spacing or layout gaps instead of a middle dot.')
    }
    for (const m of uncommented.matchAll(LINEAR_BLUE)) {
      add(file, lineAt(uncommented, m.index), 'error', 'brand/no-linear-blue', `${m[0]} is Linear indigo, not Legan Green.`, 'Use var(--accent) instead.')
    }

    if (under(file, srcDir)) {
      const relSrc = relative(srcDir, file).split(sep).join('/')
      const tok = inspectTokens(relSrc, source)
      const scope = isDs ? dsTokens : definedTokens
      for (const used of tok.used) {
        if (!scope.has(used.name)) {
          add(file, used.line, 'error', 'tokens/undefined-token', `Undefined CSS token ${used.name}.`, 'Use a semantic token from src/design-system/tokens/tokens.css (run legan-ds tokens).')
        }
      }
    }

    if (isCss && file !== tokensFile) {
      const withoutUrls = uncommented.replace(/url\([^)]*\)/g, m => ' '.repeat(m.length))
      for (const m of withoutUrls.matchAll(COLOR_LITERAL)) {
        add(file, lineAt(withoutUrls, m.index), 'error', 'ds/no-raw-hex-in-css', `Literal color ${m[0]} in CSS.`, 'Replace with a semantic color token from tokens.css (run legan-ds tokens).')
      }

      const rules = cssRules(uncommented)
      const motionChecked = under(file, srcDir) && !motionShowcase.some(d => file === d || under(file, d))
      const hoverable = new Set(rules.flatMap(r => splitTop(r.selector)).map(sel => /^(.*?):(?:hover|active)$/.exec(sel)?.[1]).filter(Boolean))
      for (const rule of rules) {
        const inKeyframes = rule.at.some(a => a.startsWith('@keyframes'))
        const decls = rule.declarations
        if (motionChecked) {
          const keyframes = rule.at.find(a => a.startsWith('@keyframes'))?.replace(/^@(?:-webkit-)?keyframes\s+/, '').trim()
          const inReduce = rule.at.some(a => /prefers-reduced-motion\s*:\s*reduce/.test(a))
          const hovered = splitTop(rule.selector).some(sel => hoverable.has(sel) || /:(?:hover|active)/.test(sel))
          const shown = rule.selector.replace(/\s+/g, ' ')
          for (const d of decls) {
            for (const p of motion.declarationProblems({ prop: d.prop, value: d.value, body: rule.body, inKeyframes, inReduce, hovered, easings })) {
              const subject = inKeyframes ? `@keyframes ${keyframes} { ${d.prop} }` : `${d.prop}: ${d.value}`
              if (motionListed.has(motion.todoKey({ rule: p.rule, file: relative(app, file).split(sep).join('/'), subject }))) continue
              add(file, d.line, 'error', p.rule, `${inKeyframes ? `@keyframes ${keyframes}` : shown} ${p.message}`, 'Use the motion tokens: var(--duration-…), var(--speed-highlight-…) and var(--ease-…). Run bun run --cwd app check:harness -- --list to see each rule.')
            }
          }
        }

        if (!inKeyframes && /:hover|:active/.test(rule.selector)) {
          for (const d of decls) {
            if (!COLOR_PROPS.test(d.prop)) continue
            const cleaned = d.value.replace(/color-mix\((?:[^()]|\([^()]*\))*var\(--[\w-]+\)(?:[^()]|\([^()]*\))*\)/g, 'TOKEN_MIX')
            if (d.prop === 'color' && /^(?:#fff|#ffffff)$/i.test(cleaned)) continue
            if (RAW_COLOR.test(cleaned)) {
              add(file, d.line, 'error', 'css/raw-hover-color', `${rule.selector.replace(/\s+/g, ' ')} uses raw color in ${d.prop}: ${d.value}.`, 'Use var(--hover-row), var(--hover-control), var(--hover-raised) or var(--press).')
            }
          }
        }

        for (const sel of splitTop(rule.selector)) {
          if (!/:focus(?![-\w])/.test(sel) || sel.includes('[data-focus=key]')) continue
          const outline = decls.find(d => /^outline(?:-style|-width|-color)?$/.test(d.prop) && !/^(?:none|0|0px)(?:\s*!important)?$/.test(d.value))
          if (outline) {
            add(file, outline.line, 'error', 'css/bare-focus-outline', `${sel} sets outline on :focus without [data-focus=key].`, 'Scope keyboard focus rings with [data-focus=key] ... :focus-visible.')
          }
        }

        if (!inKeyframes) {
          for (const d of decls) {
            let msList = []
            if (d.prop === 'transition' || d.prop === 'animation') {
              for (const item of splitTop(d.value)) {
                if (d.prop === 'animation' && /\binfinite\b/.test(item)) continue
                const first = splitTop(item, ' ').map(t => durationMs(t, durations)).find(v => v !== null)
                if (first != null) msList.push(first)
              }
            } else if (d.prop === 'transition-duration' || d.prop === 'animation-duration') {
              if (d.prop === 'animation-duration' && /\binfinite\b/.test(rule.body)) continue
              msList = splitTop(d.value).map(t => durationMs(t, durations)).filter(v => v !== null)
            }
            const slow = msList.filter(v => v > MOTION_CAP)
            if (slow.length) {
              add(file, d.line, 'error', 'css/motion-duration-cap', `${d.prop}: ${d.value} runs ${Math.max(...slow)}ms (cap is ${MOTION_CAP}ms).`, 'Use var(--duration-fast), var(--duration-base), var(--duration-medium) or var(--duration-slow).')
            }

            if (SPACING_PROPS.test(d.prop)) {
              for (const m of d.value.matchAll(/(?<![\w.-])(\d+(?:\.\d+)?)px\b/g)) {
                const px = m[0]
                const tok = spacingByPx.get(px)
                if (tok) {
                  add(file, d.line, 'warning', 'css/raw-spacing', `Raw spacing ${px} in ${d.prop}.`, `Use var(${tok}).`)
                }
              }
            }

            if (d.prop === 'font-size') {
              const m = d.value.match(/^(\d+(?:\.\d+)?)px$/)
              if (m) {
                const px = m[0]
                const tok = fontSizeByPx.get(px)
                const hint = TEXT_CLASS_HINTS[px] || (tok ? `var(${tok})` : 'a --text-* token, .type-* class or <Text>')
                add(file, d.line, 'warning', 'css/raw-font-size', `Raw font-size: ${px}.`, `Use ${hint}.`)
              }
            }

            if (d.prop === 'border-radius') {
              for (const m of d.value.matchAll(/(?<![\w.-])(\d+(?:\.\d+)?)px\b/g)) {
                const px = m[0]
                const tok = radiusByPx.get(px)
                if (tok) {
                  add(file, d.line, 'warning', 'css/raw-radius', `Raw border-radius ${px}.`, `Use var(${tok}).`)
                }
              }
            }
          }
        }
      }
    }

    if (isJs && parsedAst) {
      for (const m of uncommented.matchAll(/<Icon\b[^>]*?\bname=(?:"([^"]+)"|'([^']+)'|\{[\s(]*['"]([^'"]+)['"](?:\s*\)|\s*!|\s+(?:as|satisfies)\s+[\w.]+)*\s*\})/g)) {
        const iconName = m[1] || m[2] || m[3]
        if (!validIcons.has(iconName)) {
          add(file, lineAt(uncommented, m.index), 'error', 'icons/valid-icon-references', `Unknown icon "${iconName}".`, 'Choose a valid icon name with legan-ds icons.')
        }
      }

      const program = parsedAst.program
      const inputFile = join(dsDir, 'components/forms/Input/Input.tsx')
      const inSrc = under(file, srcDir)
      const checkDeepImport = (spec, line) => {
        if (!inSrc || isDs || !spec) return
        const target = localPath(file, spec, srcDir)
        if (!target || !under(target, dsDir) || DS_ENTRIES.some(name => target === join(dsDir, name))) return
        if (under(file, join(srcDir, 'styleguide')) && under(target, join(dsDir, 'docs'))) return
        if (/\.stories\.[jt]sx?$/.test(file) && under(target, join(dsDir, 'testing'))) return
        add(file, line, 'error', 'ds/entry-only-imports', `Deep import '${spec}' bypasses the design system entry.`, `Import from '${relative(dirname(file), dsDir).split(sep).join('/')}'.`)
      }

      const dsImports = new Map()
      let importsEmptyState = false
      let importsToast = false
      let exportsRoutesOrPage = false
      let rendersListOrCollection = false
      let usesDataTableEmpty = false
      let mutatesStore = false
      const storeMutators = new Set(['insert', 'patch', 'remove', 'update'])

      for (const node of program.body) {
        if (node.type === 'ImportDeclaration') {
          const spec = node.source.value
          if (spec.endsWith('/design-system') || spec.endsWith('/design-system/index.ts') || spec === '../../design-system') {
            for (const s of node.specifiers) {
              if (s.type !== 'ImportSpecifier') continue
              const imported = s.imported.name ?? s.imported.value
              const local = s.local.name
              dsImports.set(local, imported)
              if (imported === 'EmptyState') importsEmptyState = true
              if (imported === 'toast' || imported === 'copyWithToast') importsToast = true
            }
          }
        }
        if (node.type === 'ExportNamedDeclaration' && node.declaration) {
          if (node.declaration.type === 'VariableDeclaration') {
            for (const d of node.declaration.declarations) {
              if (d.id.type === 'Identifier' && (d.id.name === 'routes' || /Page$/.test(d.id.name))) exportsRoutesOrPage = true
            }
          } else if (node.declaration.type === 'FunctionDeclaration' && /Page$/.test(node.declaration.id?.name || '')) {
            exportsRoutesOrPage = true
          }
        }
      }

      let actionMenuDepth = 0
      const visit = (node, inJsxExpr = false) => {
        if (!node || typeof node !== 'object') return

        if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression'].includes(node.type) && node.source) {
          checkDeepImport(staticLiteral(node.source), node.loc.start.line)
        }
        if (node.type === 'CallExpression' && bare(node.callee).type === 'Identifier' && bare(node.callee).name === 'require') {
          checkDeepImport(staticLiteral(node.arguments[0]), node.loc.start.line)
        }

        const visibleCopy = node.type === 'JSXText' ? node.value : node.type === 'JSXExpressionContainer' ? staticLiteral(node.expression) : undefined
        if (visibleCopy && /\bWorkbench\b/.test(visibleCopy)) {
          add(file, node.loc.start.line, 'error', 'brand/no-workbench-copy', `Visible copy says "Workbench": "${visibleCopy.trim().slice(0, 50)}".`, 'Use the product name "Work" in user-facing copy.')
        }

        if (node.type === 'CallExpression' || node.type === 'OptionalCallExpression') {
          const callee = bare(node.callee)
          if (callee.type === 'Identifier' && storeMutators.has(callee.name)) {
            mutatesStore = true
          }
          if (inJsxExpr && (callee.type === 'MemberExpression' || callee.type === 'OptionalMemberExpression') && propKeyName(callee.property) === 'map') {
            rendersListOrCollection = true
          }
        }

        if (node.type === 'JSXElement' && !isDs && !isStory) {
          const opening = node.openingElement
          const tag = jsxName(opening.name)
          const footerAttr = opening.attributes.find(a => a.type === 'JSXAttribute' && a.name?.name === 'footer')
          if ((dsImports.get(tag) || tag) === 'Dialog' && footerAttr?.value?.type === 'JSXExpressionContainer') {
            const componentOf = el => {
              const name = jsxName(el.openingElement.name)
              return dsImports.get(name) || name
            }
            const fields = node.children.flatMap(child => jsxElementsIn(child))
              .some(el => FORM_FIELDS.has(componentOf(el)))
            const buttons = jsxElementsIn(footerAttr.value.expression).filter(el => componentOf(el) === 'Button')
            const isCancel = el => /^cancel$/i.test(jsxText(el))
            const confirms = buttons.some(el => {
              const attrs = el.openingElement.attributes
              const variant = attrValue(attrs, 'variant')
              const kind = attrValue(attrs, 'kind')
              const emphasis = variant !== undefined ? variant : kind !== undefined ? kind : 'secondary'
              return !isCancel(el) && emphasis !== 'ghost' && emphasis !== 'secondary'
                && attrValue(attrs, 'form') === undefined && attrValue(attrs, 'type') !== 'submit'
            })
            if (!fields && buttons.length === 2 && buttons.some(isCancel) && confirms) {
              add(file, opening.loc.start.line, 'error', 'craft/hand-rolled-confirm', 'Hand-rolled confirmation: Dialog with a Cancel button and a confirm button.', "Use confirmDialog({ title, body, confirm, tone: 'danger', onConfirm }) from ../../design-system. It handles Enter, Escape, focus and async pending.")
            }
          }
        }

        if (node.type === 'JSXOpeningElement') {
          const tag = jsxName(node.name)
          const line = node.loc.start.line
          const attrs = node.attributes.filter(a => a.type === 'JSXAttribute')
          const getAttr = name => attrs.find(a => a.name?.name === name)

          if (inSrc && file !== inputFile && tag && /^[a-z]/.test(tag)) {
            const typeAttr = getAttr('type')?.value
            const typeVal = staticLiteral(typeAttr?.type === 'JSXExpressionContainer' ? typeAttr.expression : typeAttr)
            if (tag === 'textarea' || (tag === 'input' && !NATIVE_INPUTS.has(typeVal))) {
              const comp = tag === 'input' ? 'Input' : 'Textarea'
              add(file, line, 'error', 'ds/reuse-controls', `Use <${comp}> instead of <${tag}>.`, `Import ${comp} from ../../design-system.`)
            }
            if (!isDs) {
              const clsAttr = getAttr('className')?.value
              const clsExpr = clsAttr?.type === 'JSXExpressionContainer' ? clsAttr.expression : clsAttr
              for (const cls of new Set(staticClassNames(clsExpr))) {
                if (REUSE_CLASSES.has(cls)) {
                  const comp = REUSE_CLASSES.get(cls)
                  add(file, line, 'error', 'ds/reuse-controls', `Use <${comp}> instead of <${tag} className="${cls}">.`, `Import ${comp} from ../../design-system.`)
                }
              }
            }
          }

          const hrefAttr = getAttr('href')
          if (hrefAttr && !isStory) {
            const expr = hrefAttr.value?.type === 'JSXExpressionContainer' ? hrefAttr.value.expression : hrefAttr.value
            const badHash = startsWithHashRoute(expr)
            if (badHash) {
              add(file, hrefAttr.loc.start.line, 'error', 'routing/raw-hash-link', `Raw hash link "${badHash}" breaks path-based workspace routing.`, "Use hrefTo('/...') from '../../lib/router.ts'.")
            }
          }

          if (!isDs && !isStory) {
            if (tag === 'table') {
              add(file, line, 'warning', 'ds/raw-primitive', 'Raw <table> element in page JSX.', 'Use <DataTable stackOnNarrow showActions> from ../../design-system.')
            }
            if (tag === 'button' && !getAttr('className')) {
              add(file, line, 'warning', 'ds/raw-primitive', 'Unclassed native <button> in page JSX.', 'Use <Button> or <IconButton> from ../../design-system.')
            }
          }

          const dsComponent = dsImports.get(tag) || tag
          if (dsComponent === 'Collection' || dsComponent === 'DataTable' || dsComponent === 'Board') {
            rendersListOrCollection = true
          }
          if (dsComponent === 'DataTable' && getAttr('empty')) {
            usesDataTableEmpty = true
          }

          if (!isDs && !isStory && !actionMenuDepth && dsComponent === 'IconButton' && attrValue(attrs, 'icon') === 'more'
            && (getAttr('aria-haspopup') || getAttr('aria-expanded'))) {
            add(file, line, 'error', 'craft/hand-rolled-menu', 'Hand-rolled more menu: IconButton icon="more" wired to a popover by hand.', 'Use <ActionMenu items={...} label="..."> from ../../design-system. It sets the ARIA state, returns focus and stops row clicks.')
          }
          if (Object.hasOwn(PROP_TRAPS, dsComponent)) {
            const traps = PROP_TRAPS[dsComponent]
            for (const attr of attrs) {
              const attrName = attr.name?.name
              if (attrName && Object.hasOwn(traps, attrName)) {
                add(file, attr.loc.start.line, 'error', 'ds/prop-trap', `<${tag} ${attrName}=...> is a known design system prop mismatch.`, traps[attrName].fix)
              }
            }
          }

          const styleAttr = getAttr('style')
          const styleExpr = styleAttr?.value?.type === 'JSXExpressionContainer' ? bare(styleAttr.value.expression) : null
          if (!isDs && !isStory && styleExpr?.type === 'ObjectExpression') {
            for (const prop of styleExpr.properties) {
              if (prop.type !== 'ObjectProperty' || prop.computed) continue
              const key = propKeyName(prop.key)
              const val = bare(prop.value)
              const isNum = val.type === 'NumericLiteral' && val.value !== 0
              const isStr = val.type === 'StringLiteral'
              if (INLINE_COLOR_PROPS.has(key) && isStr && COLOR_LITERAL_TEST.test(val.value)) {
                add(file, prop.loc.start.line, 'warning', 'ds/inline-style', `Inline style sets literal color ${key}: "${val.value}".`, 'Use a semantic token from tokens.css or a design system tone prop.')
              } else if (INLINE_SPACING_PROPS.has(key) && (isNum || (isStr && /\d+px/.test(val.value)))) {
                add(file, prop.loc.start.line, 'warning', 'ds/inline-style', `Inline style sets literal spacing ${key}.`, 'Use <Stack gap={...} padding={...}>, <Inline> or a --space-* CSS token.')
              } else if (key === 'fontSize' && (isNum || (isStr && /\d+px/.test(val.value)))) {
                add(file, prop.loc.start.line, 'warning', 'ds/inline-style', `Inline style sets literal fontSize.`, 'Use <Text size="..."> or a .type-* utility class.')
              } else if (key === 'borderRadius' && (isNum || (isStr && /\d+px/.test(val.value)))) {
                add(file, prop.loc.start.line, 'warning', 'ds/inline-style', `Inline style sets literal borderRadius.`, 'Use a --r-* radius token in CSS or a shared surface component.')
              } else if (key === 'maxWidth' && (isNum || (isStr && /\d+px/.test(val.value)))) {
                add(file, prop.loc.start.line, 'warning', 'ds/inline-style', `Inline style sets magic maxWidth.`, 'Use <SettingsPage> for 640px pages or a scoped CSS class with design tokens.')
              }
            }
          }
        }

        const nextInJsx = inJsxExpr || node.type === 'JSXExpressionContainer'
        const tag = node.type === 'JSXElement' && jsxName(node.openingElement.name)
        const opensActionMenu = !!tag && (dsImports.get(tag) || tag) === 'ActionMenu'
        if (opensActionMenu) actionMenuDepth++
        for (const k in node) {
          if (k === 'loc' || k === 'start' || k === 'end' || !Object.hasOwn(node, k)) continue
          const child = node[k]
          if (Array.isArray(child)) child.forEach(item => visit(item, nextInJsx))
          else if (child && typeof child.type === 'string') visit(child, nextInJsx)
        }
        if (opensActionMenu) actionMenuDepth--
      }

      visit(program, false)

      if (isPage && exportsRoutesOrPage && basename(file) !== 'StoryPage.tsx') {
        if (rendersListOrCollection && !importsEmptyState && !usesDataTableEmpty) {
          add(file, 1, 'warning', 'craft/missing-states', 'Page renders a list or collection without an EmptyState.', 'Import EmptyState from ../../design-system and render empty and no-match states.')
        }
        if (mutatesStore && !importsToast) {
          add(file, 1, 'warning', 'craft/missing-states', 'Page mutates store state without toast confirmation feedback.', 'Import toast from ../../design-system and confirm user mutations.')
        }
      }
    }
  }

  findings.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'error' ? -1 : 1
    return a.file.localeCompare(b.file) || a.line - b.line || a.rule.localeCompare(b.rule)
  })

  const errors = findings.filter(f => f.severity === 'error').length
  const warnings = findings.filter(f => f.severity === 'warning').length
  const score = Math.max(0, 100 - errors * 10 - warnings * 3)
  const passed = errors === 0 && (!options.strict || warnings === 0)

  return {
    passed,
    targets: targets.length ? targets : options.changed ? ['--changed'] : ['app/src/pages'],
    filesChecked: files.length,
    durationMs: Date.now() - started,
    score,
    summary: { errors, warnings, total: findings.length },
    findings,
  }
}
