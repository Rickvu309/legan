import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const read = path => readFileSync(path, 'utf8')
export const load = (app, path) => import(pathToFileURL(join(app, path)).href)

export function findApp(root) {
  for (let dir = resolve(root ?? process.cwd()); ; dir = dirname(dir)) {
    const app = join(dir, 'app')
    if (existsSync(join(app, 'src/pages/StoryPage.jsx')) && existsSync(join(app, '.storybook/partCatalog.mjs'))) {
      if (realpathSync(join(app, 'src/pages')) !== join(realpathSync(dir), 'app/src/pages')) {
        throw new Error('Expected app/src/pages to be inside the checkout.')
      }
      return app
    }
    if (root !== undefined || dir === dirname(dir)) break
  }
  throw new Error('Run legan-ds inside a Legan checkout or pass --root <checkout>.')
}

function parser(app) {
  const require = createRequire(join(app, 'package.json'))
  const { parse } = require('@babel/parser')
  return (code, sourceFilename) => parse(code, { sourceType: 'module', plugins: ['jsx'], sourceFilename }).program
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
        throw new Error(`Cannot read ${file}. ${error.message}`)
      }
      if (feature?.key !== dir.name) throw new Error(`${dir.name}/feature.json must use its folder name as key.`)
      if (typeof feature.label !== 'string' || typeof feature.to !== 'string') {
        throw new Error(`${dir.name}/feature.json must define a label and route (to).`)
      }
      return feature
    })
}

// Inspect route declarations without executing page modules or rendering React.
export function routes(app, manifests = features(app)) {
  const parse = parser(app)
  const registered = new Map(manifests.map(feature => [feature.key, feature.to]))
  const pages = join(app, 'src/pages')
  const result = []
  for (const dir of readdirSync(pages, { withFileTypes: true })) {
    const file = join(pages, dir.name, 'index.jsx')
    if (!dir.isDirectory() || !existsSync(file)) continue
    let program
    try {
      program = parse(read(file), file)
    } catch (error) {
      throw new Error(`Cannot read routes in ${file}. ${error.message}`)
    }
    const declaration = program.body.flatMap(node => node.declaration?.declarations || [])
      .find(node => node.id.name === 'routes')
    if (!declaration) continue
    if (declaration.init?.type !== 'ArrayExpression') throw new Error(`Cannot read routes in ${file}.`)
    for (const item of declaration.init.elements) {
      // The org area uses r(path, Component). Other areas declare path on the route.
      const path = item?.type === 'CallExpression' ? item.arguments[0]
        : item?.properties?.find(p => (p.key?.name ?? p.key?.value) === 'path')?.value
      const route = path?.type === 'StringLiteral' ? path.value
        : path?.type === 'MemberExpression' && path.object.name === 'feature' && path.property.name === 'to'
          ? registered.get(dir.name) : null
      if (!route) throw new Error(`Cannot read route in ${file} at line ${item?.loc.start.line}.`)
      result.push({ path: route, area: dir.name })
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
  const { icons } = await load(app, 'src/design-system/icons/icons.js')
  return Object.keys(icons).sort()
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

export async function tokens(app) {
  const { readThemes } = await load(app, 'scripts/token-contract.mjs')
  const { shared, roles } = readThemes(read(join(app, 'src/design-system/tokens/tokens.css')))
  return [
    ...Array.from(shared, ([name, value]) => ({ name, value })),
    ...Array.from(roles.light, ([name, light]) => ({ name, light, dark: roles.dark.get(name) })),
  ]
}

const normalize = value => value.toLowerCase().replace(/[\s_-]/g, '')

export async function parts(app, query = '', layer) {
  const { readParts } = await load(app, '.storybook/partCatalog.mjs')
  const catalog = Object.entries(readParts()).map(([title, info]) => ({
    title, layer: title.split('/')[0], ...info,
  }))
  if (layer && !catalog.some(p => normalize(p.layer) === normalize(layer))) {
    throw new Error('Use --layer atoms, molecules, organisms or templates.')
  }
  return catalog.filter(p => (!layer || normalize(layer) === normalize(p.layer)) &&
    [p.title, ...p.exports].some(value => normalize(value).includes(normalize(query))))
}

export async function showPart(app, name) {
  const found = await parts(app, name)
  const exact = found.find(p => p.exports.some(exp => normalize(exp) === normalize(name)))
    || found.find(p => normalize(p.title.split('/').at(-1)) === normalize(name))
  const part = exact || (found.length === 1 ? found[0] : null)
  if (!part) {
    if (!found.length) throw new Error(`Unknown part "${name}". Try legan-ds list.`)
    throw new Error('Choose one of ' + found.map(p => p.exports[0]).join(', ') + '.')
  }
  const code = read(join(app, '.storybook/examples', part.example))
    .replace(/(from\s+['"])\.\.\/\.\.\/src\/design-system(?=['"])/g, '$1../../design-system').trim()
  return { ...part, docs: 'https://design.legan.app/?path=/docs/' + part.id, code }
}
