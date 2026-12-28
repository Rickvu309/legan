import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  createParser,
  filterTokens,
  introspectPart,
  intentScore,
  matchesIntent,
  readFullCatalog,
  readSemanticTokens,
  searchSemanticIcons,
} from './introspect.js'

export const read = path => readFileSync(path, 'utf8')
export const load = (app, path) => import(pathToFileURL(join(app, path)).href)

export function findApp(root) {
  for (let dir = resolve(root ?? process.cwd()); ; dir = dirname(dir)) {
    const app = join(dir, 'app')
    if (existsSync(join(app, 'src/pages/StoryPage.tsx')) && existsSync(join(app, '.storybook/partCatalog.mjs'))) {
      if (realpathSync(join(app, 'src/pages')) !== join(realpathSync(dir), 'app/src/pages')) {
        throw new Error('Expected app/src/pages to be inside the checkout.')
      }
      return app
    }
    if (root !== undefined || dir === dirname(dir)) break
  }
  throw new Error('Run legan-ds inside a Legan checkout or pass --root <checkout>.')
}

function features(app) {
  const pages = join(app, 'src/pages')
  return readdirSync(pages, { withFileTypes: true })
    .filter(dir => dir.isDirectory() && existsSync(join(pages, dir.name, 'feature.json')))
    .map(dir => {
      const file = join(pages, dir.name, 'feature.json')
      let feature
      try {
        feature = JSON.parse(read(file))
      } catch (error) {
        throw new Error(`Cannot read ${file}. ${error.message}`, { cause: error })
      }
      if (feature?.key !== dir.name) throw new Error(`${dir.name}/feature.json must use its folder name as key.`)
      if (typeof feature.label !== 'string' || typeof feature.to !== 'string') {
        throw new Error(`${dir.name}/feature.json must define a label and route (to).`)
      }
      return feature
    })
}

export function pageEntry(pages, area) {
  const file = join(pages, area, 'index.tsx')
  return existsSync(file) ? file : undefined
}
const untypedList = node => ['TSSatisfiesExpression', 'TSAsExpression'].includes(node?.type) ? untypedList(node.expression) : node

export function routes(app, manifests = features(app)) {
  const parse = createParser(app)
  const registered = new Map(manifests.map(feature => [feature.key, feature.to]))
  const pages = join(app, 'src/pages')
  const result = []
  for (const dir of readdirSync(pages, { withFileTypes: true })) {
    const file = dir.isDirectory() && pageEntry(pages, dir.name)
    if (!file) continue
    let program
    try {
      program = parse(read(file), file)
    } catch (error) {
      throw new Error(`Cannot read routes in ${file}. ${error.message}`, { cause: error })
    }
    const declaration = program.body.flatMap(node => node.declaration?.declarations || [])
      .find(node => node.id.name === 'routes')
    if (!declaration) continue
    const list = untypedList(declaration.init)
    if (list?.type !== 'ArrayExpression') throw new Error(`Cannot read routes in ${file}.`)
    for (const item of list.elements) {
      const path = item?.type === 'CallExpression' ? item.arguments[0]
        : item?.properties?.find(p => (p.key?.name ?? p.key?.value) === 'path')?.value
      const route = path?.type === 'StringLiteral' ? path.value
        : path?.type === 'MemberExpression' && path.object.name === 'feature' && path.property.name === 'to'
          ? registered.get(dir.name) : null
      if (!route) throw new Error(`Cannot read route in ${file} at line ${item?.loc.start.line}.`)
      result.push({ path: route, area: dir.name, entry: basename(file) })
    }
  }
  return result.sort((a, b) => a.path.localeCompare(b.path))
}

export function ownsPath(pattern, path) {
  const segments = pattern.split('/').filter(Boolean)
  const actual = path.split('/').filter(Boolean)
  return segments.length === actual.length && segments.every((s, i) => s.startsWith(':') || s === actual[i])
}

export async function icons(app) {
  const { icons } = await load(app, 'src/design-system/icons/icons.ts')
  return Object.keys(icons).sort()
}

export async function semanticIcons(app, query = '') {
  return searchSemanticIcons(await icons(app), query)
}

export async function inventory(app) {
  const manifests = features(app)
  return {
    features: new Map(manifests.map(feature => [feature.key, feature])),
    routes: routes(app, manifests),
    sidebar: JSON.parse(read(join(app, 'src/shell/workspaceItems.json'))),
    icons: new Set(await icons(app)),
  }
}

export async function tokens(app, query = '', category) {
  const { readThemes } = await load(app, 'scripts/token-contract.mjs')
  const list = await readSemanticTokens(app, readThemes)
  return filterTokens(list, query, category)
}

export async function parityRoles(app, query = '', check) {
  const { loadRoles, describeExpected } = await load(app, 'scripts/linear-roles.mjs')
  const roles = await loadRoles()
  const checks = [...new Set(roles.map(role => role.check))]
  if (check && !checks.includes(check)) throw new Error(`Unknown check "${check}". Use ${checks.join(', ')}.`)
  const wanted = query.toLowerCase()
  return roles
    .filter(role => !check || role.check === check)
    .filter(role => [role.selector, role.part, role.label, role.use].some(text => text.toLowerCase().includes(wanted)))
    .map(({ selector, check, scope, part, use, role, unmeasured, label, expected, witness }) => ({
      selector, check, scope, part, use, role: role ?? null, unmeasured: unmeasured ?? null, label, expected,
      linear: describeExpected({ check, expected }), witness,
    }))
}

const normalize = value => value.toLowerCase().replace(/[\s_.-]/g, '')
const VALID_LAYERS = ['atoms', 'molecules', 'organisms', 'templates', 'hooks', 'utilities']

export async function parts(app, query = '', layer, intent) {
  const { readParts } = await load(app, '.storybook/partCatalog.mjs')
  const catalog = await readFullCatalog(app, readParts, { layer })
  if (layer && !VALID_LAYERS.includes(normalize(layer))) {
    throw new Error('Use --layer atoms, molecules, organisms, templates, hooks or utilities.')
  }
  const found = catalog.filter(p => {
    if (layer && normalize(layer) !== normalize(p.layer)) return false
    if (intent && !matchesIntent(p, intent)) return false
    if (!query) return true
    if ([p.title, p.description, ...p.exports].some(value => normalize(value || '').includes(normalize(query)))) return true
    return matchesIntent(p, query)
  })
  if (!intent) return found
  const scores = new Map(found.map(p => [p, intentScore(p, intent)]))
  return found.sort((a, b) => scores.get(b) - scores.get(a))
}

export async function showPart(app, name, options) {
  const { readParts } = await load(app, '.storybook/partCatalog.mjs')
  const catalog = await readFullCatalog(app, readParts, { details: false })
  const norm = normalize(name)
  const exact = catalog.find(p => p.exports.some(exp => normalize(exp) === norm))
    || catalog.find(p => normalize(p.title.split('/').at(-1)) === norm)
    || catalog.find(p => normalize(p.title) === norm)
  const found = exact ? [exact] : catalog.filter(p => [p.title, ...p.exports].some(v => normalize(v).includes(norm)))
  const part = exact || (found.length === 1 ? found[0] : null)
  if (!part) {
    if (!found.length) throw new Error(`Unknown part "${name}". Try legan-ds list.`)
    throw new Error('Choose one of ' + found.map(p => p.exports[0]).join(', ') + '.')
  }
  return introspectPart(app, part, name, options)
}
