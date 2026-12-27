import { parse } from '@babel/parser'
import { readdirSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

const layers = ['Foundations', 'Atoms', 'Molecules', 'Organisms', 'Templates']
const under = (file, dir) => file.startsWith(dir + sep)

const subdirs = dir => readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => join(dir, entry.name))
export function partDirectories(ds) {
  return [
    ...subdirs(join(ds, 'components')).flatMap(subdirs),
    ...['layout', 'overlays', 'templates'].flatMap(group => subdirs(join(ds, group))),
  ]
}

const classes = new Map(Object.entries({
  avatar: 'Avatar', btn: 'Button', 'icon-btn': 'IconButton', chip: 'Chip', tab: 'Tabs', kbd: 'Kbd', input: 'Input', textarea: 'Textarea',
  checkbox: 'Checkbox', toggle: 'Toggle', fld: 'Field', sel: 'Select', row: 'Row', 'group-head': 'GroupHead',
  app: 'Frame', rail: 'Rail', side: 'Sidebar', panel: 'Panel', dialog: 'Dialog', popover: 'Popover', 'menu-item': 'Menu', 'menu-search': 'Menu', dtable: 'DataTable',
}))
const nativeInputs = new Set(['file', 'color', 'range', 'hidden'])
const literal = n => n?.type === 'StringLiteral' ? n.value :
  n?.type === 'TemplateLiteral' && !n.expressions.length ? n.quasis[0].value.cooked : undefined

function classNames(expr) {
  if (!expr) return []
  switch (expr.type) {
    case 'StringLiteral': return expr.value.split(/\s+/)
    case 'TemplateLiteral': return expr.quasis.flatMap(q => q.value.cooked?.split(/\s+/) || [])
    case 'BinaryExpression': return expr.operator === '+' ? [...classNames(expr.left), ...classNames(expr.right)] : []
    case 'LogicalExpression': return [...(expr.operator === '&&' ? [] : classNames(expr.left)), ...classNames(expr.right)]
    case 'ConditionalExpression': return [...classNames(expr.consequent), ...classNames(expr.alternate)]
    default: return []
  }
}

export const CODE = /\.[jt]sx?$/
export const STORY = /\.stories\.[jt]sx?$/
export const syntaxOf = file => file.endsWith('.tsx') ? ['jsx', 'typescript'] : /\.[cm]?ts$/.test(file) ? ['typescript'] : ['jsx']
const TYPED = new Set(['TSSatisfiesExpression', 'TSAsExpression', 'TSNonNullExpression', 'TSTypeAssertion', 'ParenthesizedExpression'])
const untyped = node => TYPED.has(node?.type) ? untyped(node.expression) : node

export function storyMeta(program) {
  const declared = untyped(program.body.find(node => node.type === 'ExportDefaultDeclaration')?.declaration)
  if (declared?.type !== 'Identifier') return declared
  const bound = program.body.flatMap(node => node.type === 'VariableDeclaration' ? node.declarations : [])
    .find(node => node.id?.type === 'Identifier' && node.id.name === declared.name)
  return untyped(bound?.init)
}

export function inspectModule(source, file = '') {
  const program = parse(source, { sourceType: 'module', plugins: syntaxOf(file), createImportExpressions: true }).program
  const meta = storyMeta(program)
  const field = name => literal(meta?.properties?.find(p => !p.computed && (p.key?.name || p.key?.value) === name)?.value)
  const imports = [], controls = [], reexports = [], bindings = []
  function visit(node) {
    if (!node?.type) return
    const line = node.loc.start.line
    if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression'].includes(node.type) && node.source) {
      imports.push({ path: literal(node.source), line })
      if (node.type === 'ImportDeclaration') {
        for (const specifier of node.specifiers) {
          if (specifier.imported) bindings.push({ path: literal(node.source), name: specifier.imported.name ?? specifier.imported.value })
        }
      }
      if (node.type === 'ExportNamedDeclaration' && node.exportKind !== 'type') {
        reexports.push({ path: literal(node.source), names: node.specifiers.map(s => s.exported.name ?? s.exported.value) })
      }
    }
    if (node.type === 'CallExpression' && node.callee.name === 'require') {
      imports.push({ path: literal(node.arguments[0]), line })
    }
    if (node.type === 'JSXOpeningElement' && /^[a-z]/.test(node.name.name)) {
      const attr = key => {
        const a = node.attributes.find(x => x.name?.name === key)?.value
        return a?.expression || a
      }
      const tag = node.name.name
      if (tag === 'textarea' || (tag === 'input' && !nativeInputs.has(literal(attr('type'))))) {
        controls.push({ line, tag, component: tag === 'input' ? 'Input' : 'Textarea' })
      }
      for (const name of new Set(classNames(attr('className')))) {
        if (classes.has(name)) controls.push({ line, tag, name, component: classes.get(name) })
      }
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(visit)
      else if (child?.type) visit(child)
    }
  }
  visit(program)
  return { storyTitle: field('title'), storyId: field('id'), imports, controls, reexports, bindings, hasDefault: !!meta }
}

export function localPath(file, specifier, src) {
  const path = specifier?.split(/[?#]/)[0]
  if (path?.startsWith('.')) return resolve(dirname(file), path)
  if (/^(?:@|\/?src)\//.test(path)) return resolve(src, path.replace(/^(?:@|\/?src)\//, ''))
  if (path?.startsWith('/')) return resolve(path)
}

export function layerReader(parse = inspectModule) {
  let previous = new Map()
  return options => {
    const current = new Map()
    const inspect = file => {
      const source = options.read(file)
      const held = previous.get(file)
      const entry = held?.source === source ? held : { source, info: parse(source, file) }
      current.set(file, entry)
      return entry.info
    }
    const catalog = checkLayers({ ...options, inspect })
    previous = current
    return catalog
  }
}

export function checkLayers({ ds, files, parts, read, report, inspect = f => inspectModule(read(f), f) }) {
  const pick = name => join(ds, name + '.ts')
  const entry = pick('index')
  const entries = new Set([entry, pick('signin'), pick('dialog'), pick('commandMenu'), pick('styles')])
  const layerOf = new Map()
  const catalog = new Map()
  for (const dir of parts) {
    const stories = files.filter(f => dirname(f) === dir && STORY.test(f)).map(inspect)
    const names = new Set(stories.map(s => s.storyTitle?.match(/^([^/]+)\/.+/)?.[1]))
    const [name] = names
    if (names.size !== 1 || !layers.slice(1).includes(name)) {
      report(dir, 0, 'Declare a single layer in the story title (Atoms, Molecules, Organisms or Templates)')
    } else if ((name === 'Templates') !== under(dir, join(ds, 'templates'))) {
      report(dir, 0, 'Templates belong under templates/ and use a Templates/ story title')
    }
    layerOf.set(dir, name)
    const story = stories[0]
    if (story?.storyTitle) catalog.set(dir, {
      title: story.storyTitle, id: story.storyId, exports: [], uses: new Set(), usedBy: new Set(),
    })
  }

  const known = new Set(files)
  const graph = new Map()
  const owner = file => parts.find(dir => under(file, dir))
  const part = file => layerOf.get(owner(file)) || 'Foundations'
  for (const file of files) {
    if (!CODE.test(file) || STORY.test(file) || entries.has(file) || under(file, join(ds, 'docs')) || file.endsWith('/MotionLab.tsx')) continue
    const edges = []
    for (const dep of inspect(file).imports) {
      if (!dep.path) {
        report(file, dep.line, 'Use a literal import so the dependency can be checked')
        continue
      }
      const path = localPath(file, dep.path, dirname(ds))
      if (!path || (path !== ds && !under(path, ds))) continue
      const target = [path, ...['.ts', '.tsx', '.js', '.jsx'].map(ext => path + ext), join(path, 'index.ts'), join(path, 'index.js')].find(f => known.has(f))
      if (!target) {
        report(file, dep.line, 'No module found for ' + dep.path)
        continue
      }
      if (entries.has(target) || under(target, join(ds, 'docs')) || STORY.test(target) || target.endsWith('/MotionLab.tsx')) {
        report(file, dep.line, 'Runtime parts must import the implementation directly, never the public entry or a specimen')
      } else if (layers.indexOf(part(target)) > layers.indexOf(part(file))) {
        report(file, dep.line, `${part(file)} cannot import ${part(target)} (${dep.path}). Pass content through a slot or move the composition up.`)
      }
      edges.push({ target, line: dep.line })
      const from = catalog.get(owner(file)), to = catalog.get(owner(target))
      if (from && to && from !== to) {
        from.uses.add(to.title)
        to.usedBy.add(from.title)
      }
    }
    graph.set(file, edges)
  }

  const done = new Set(), active = new Set()
  function visit(file) {
    if (done.has(file)) return
    active.add(file)
    for (const { target, line } of graph.get(file) || []) {
      if (active.has(target)) {
        const stack = [...active]
        const chain = [...stack.slice(stack.indexOf(target)), target].map(f => relative(ds, f))
        report(file, line, 'Circular dependency: ' + chain.join(' → '))
      } else visit(target)
    }
    active.delete(file)
    done.add(file)
  }
  graph.forEach((_, file) => visit(file))

  if (known.has(entry)) {
    for (const { path, names } of inspect(entry).reexports) {
      const target = localPath(entry, path, dirname(ds))
      if (target) catalog.get(owner(target))?.exports.push(...names)
    }
  }
  const rank = title => layers.indexOf(title.split('/')[0])
  const order = (a, b) => rank(a) - rank(b) || a.localeCompare(b, 'en')
  const inputs = (a, b) => rank(b) - rank(a) || a.localeCompare(b, 'en')
  return Object.fromEntries([...catalog.values()].map(({ title, uses, usedBy, ...meta }) => [
    title, { ...meta, uses: [...uses].sort(inputs), usedBy: [...usedBy].sort(order) },
  ]))
}

export function attachExamples(catalog, examples) {
  const unused = new Set(examples.keys())
  const entry = '../../src/design-system'
  for (const [title, part] of Object.entries(catalog)) {
    const matches = part.exports.flatMap(name => [name + '.tsx', name + '.jsx']).filter(file => examples.has(file))
    if (matches.length !== 1) throw new Error(`${title} needs one example in .storybook/examples. Found ${matches.length}.`)
    const file = matches[0]
    const { imports, bindings, hasDefault } = inspectModule(examples.get(file), file)
    if (!hasDefault) throw new Error(`${file} needs a default export`)
    if (imports.some(dep => dep.path !== entry && dep.path !== 'react')) {
      throw new Error(`${file} must be usable from a page with only React and the design system`)
    }
    if (!bindings.some(dep => dep.path === entry && part.exports.includes(dep.name))) {
      throw new Error(`${file} must import a public part of ${title}`)
    }
    part.example = file
    unused.delete(file)
  }
  if (unused.size) throw new Error('Unmatched examples: ' + [...unused].join(', '))
}
