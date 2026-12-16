import { closeSync, lstatSync, mkdirSync, openSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { inventory, load, ownsPath, read } from './project.js'

const templates = { collection: 'file', issues: 'issues', settings: 'railSettings' }

// A file named pack.yml in templates/ would itself be a pack, so the template lives here.
const pack = `layer: feature
public: [data.js, feature.json, index.jsx]
dependencies:
  - app/src/data
  - app/src/design-system#runtime
  - app/src/lib
  - app/src/shell
`

export function validateSlug(slug) {
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 100) {
    throw new Error('Use a short lowercase feature name like release-notes.')
  }
}

function copy(value, option) {
  if (typeof value !== 'string' || !value.trim() || /\p{Cc}/u.test(value)) {
    throw new Error(`Use a single, nonempty line for --${option}.`)
  }
  if (/[\u2014\u00b7]/u.test(value)) throw new Error(`Avoid em dashes and middle dots in --${option}.`)
  if (/\bworkbench\b/i.test(value)) throw new Error(`Use the product name "Work" in --${option}.`)
  return value.trim().replace(/\s+/g, ' ')
}

function render(template, filename, feature) {
  const source = read(new URL(`./templates/${template}/${filename}`, import.meta.url))
  const fields = {
    FEATURE: feature.key.replace(/(^|-)([a-z0-9])/g, (_, prefix, ch) => ch.toUpperCase()),
    TITLE: JSON.stringify('Pages/Features/' + feature.label),
    ID: JSON.stringify('pages-feature-' + feature.key),
  }
  return source.replace(/__(FEATURE|TITLE|ID)__/g, (_, key) => fields[key])
}

export function validateFeature(project, feature) {
  const { key, to, icon } = feature
  const label = copy(feature.label, 'title')
  if (label.includes('/')) throw new Error('Use a title without a slash. Storybook uses slashes for groups.')
  if (!/^\/[a-z][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*$/.test(to)) throw new Error('Use a static path such as /release-notes.')
  if (to.startsWith('/auth') || ['/login', '/signup', '/design-system'].includes(to)) throw new Error(`${to} is reserved by the app.`)
  const conflict = project.routes.find(route => route.area !== key && ownsPath(route.path, to))
  if (conflict) throw new Error(`${to} conflicts with ${conflict.path} in src/pages/${conflict.area}.`)
  const others = [...project.features.values()].filter(page => page.key !== key)
  const labels = ['Issues', 'More', ...project.sidebar.map(item => item.label), ...others.map(item => item.label)]
  if (labels.some(name => name.toLowerCase() === label.toLowerCase())) {
    throw new Error(`"${label}" is already in the sidebar. Use --title to choose a different name.`)
  }
  if (!project.icons.has(icon)) throw new Error(`Unknown icon "${icon}". Try legan-ds icons.`)
  const metadata = { key, label, icon, to }
  if (feature.item !== undefined) metadata.item = copy(feature.item, 'item')
  return metadata
}

export async function planFeature(app, slug, options = {}) {
  validateSlug(slug)
  const template = options.template ?? 'collection'
  if (!Object.hasOwn(templates, template)) throw new Error('Use --template collection, issues or settings.')
  if (template !== 'collection' && options.item !== undefined) throw new Error('--item only applies to a collection.')
  const directory = 'src/pages/' + slug
  if (lstatSync(join(app, directory), { throwIfNoEntry: false })) throw new Error(directory + ' already exists. No files changed.')

  const feature = validateFeature(await inventory(app), {
    key: slug,
    label: options.title ?? slug[0].toUpperCase() + slug.slice(1).replaceAll('-', ' '),
    icon: options.icon ?? templates[template],
    to: options.route ?? '/' + slug,
    item: template === 'collection' ? options.item ?? 'item' : undefined,
  })

  const sources = {
    'feature.json': JSON.stringify(feature, null, 2) + '\n',
    'pack.yml': pack,
  }
  const { inspectModule } = await load(app, 'scripts/atomic-design.mjs')
  const entry = inspectModule(read(join(app, 'src/design-system/index.js')))
  const exported = new Set(entry.reexports.flatMap(dep => dep.names))
  for (const file of ['data.js', 'index.jsx', 'Feature.stories.jsx']) {
    const code = render(template, file, feature)
    for (const { path, name } of inspectModule(code).bindings) {
      if (path === '../../design-system' && !exported.has(name)) throw new Error(`Missing design system export ${name}.`)
    }
    sources[file] = code
  }
  return {
    template, feature, directory, sources,
    files: Object.keys(sources).map(name => directory + '/' + name),
    appUrl: 'http://localhost:5173/?in#' + feature.to,
    storyUrl: 'http://localhost:6006/?path=/story/pages-feature-' + slug + '--page',
  }
}

// Reserve the folder exclusively, even if a second invocation races this one.
// Track each file before writing so a partial write can also be rolled back.
export function writeFeature(app, plan) {
  const destination = join(app, plan.directory)
  mkdirSync(destination)
  const created = []
  try {
    for (const [name, code] of Object.entries(plan.sources)) {
      const file = join(destination, name)
      const fd = openSync(file, 'wx')
      created.push(file)
      try { writeFileSync(fd, code) } finally { closeSync(fd) }
    }
  } catch (error) {
    for (const file of created) unlinkSync(file)
    try { rmdirSync(destination) } catch { /* Leave unrelated files alone. */ }
    throw error
  }
}
