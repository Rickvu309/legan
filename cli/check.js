import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { inventory, read } from './project.js'
import { validateFeature, validateSlug } from './create.js'

const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function buildStorybook(app, output) {
  const require = createRequire(join(app, 'package.json'))
  const pkg = require.resolve('storybook/package.json')
  const bin = require(pkg).bin
  const storybook = join(dirname(pkg), typeof bin === 'string' ? bin : bin.storybook)
  const result = spawnSync(process.execPath, ['scripts/heavy-slot.mjs', 'node cli check: Storybook build', '--', process.execPath, storybook, 'build', '--quiet', '--output-dir', output], {
    cwd: app, encoding: 'utf8', env: process.env, maxBuffer: 8 * 1024 * 1024,
  })
  if (result.error) throw result.error
  if (result.status !== 0) {
    const text = [result.stdout, result.stderr].filter(Boolean).join('\n').trim()
    throw new Error(`Storybook build failed\n${text || result.signal}`)
  }
}

export async function check(app, slugs, progress, options = {}) {
  const checks = []
  const run = (name, args, env = {}) => {
    progress(name)
    const result = spawnSync(process.execPath, args, {
      cwd: app, encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 8 * 1024 * 1024,
    })
    if (result.error) throw result.error
    if (result.status !== 0) {
      const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim()
      throw new Error(`${name} failed\n${output || result.signal}`)
    }
    checks.push(name)
  }

  const project = slugs.length ? await inventory(app) : null
  const targets = []
  for (const slug of slugs) {
    validateSlug(slug)
    const feature = project.features.get(slug)
    if (feature) {
      validateFeature(project, feature)
      if (!project.routes.some(r => r.path === feature.to && r.area === slug)) {
        throw new Error(`Missing route ${feature.to} in the routes of src/pages/${slug}.`)
      }
      targets.push({ slug, kind: 'feature', feature })
      continue
    }
    const pageDir = join(app, 'src/pages', slug)
    if (existsSync(pageDir) && statSync(pageDir).isDirectory()) {
      targets.push({ slug, kind: 'area' })
      continue
    }
    throw new Error(`No feature metadata or page area for "${slug}" in src/pages.`)
  }

  run('Tokens', ['scripts/check-tokens.mjs'])
  run('Icons', ['scripts/check-icons.mjs'])
  run('Design system', ['scripts/check-harness.mjs', '--strict'])
  if (!slugs.length) return { checks }

  let output
  let cleanup = false
  if (options.storybookDir) {
    output = resolve(options.storybookDir)
    if (!existsSync(join(output, 'index.json'))) {
      throw new Error(`No Storybook build at ${output}. Expected index.json.`)
    }
  } else if (options.noBuild) {
    output = join(app, 'storybook-static')
    if (!existsSync(join(output, 'index.json'))) {
      throw new Error('No Storybook build at app/storybook-static. Run without --no-build or pass --storybook-dir <path>.')
    }
  } else {
    output = mkdtempSync(join(tmpdir(), 'legan-stories-'))
    cleanup = true
    progress('Storybook build')
    try {
      buildStorybook(app, output)
      checks.push('Storybook build')
    } catch (error) {
      rmSync(output, { recursive: true, force: true })
      throw error
    }
  }

  try {
    const { entries } = JSON.parse(read(join(output, 'index.json')))
    if (!entries['introduction-overview--docs']) throw new Error('Missing Storybook Overview.')
    const allEntries = Object.values(entries)
    const matchedIds = new Set()

    for (const target of targets) {
      if (target.kind === 'feature') {
        const { slug, feature } = target
        for (const state of ['page', 'fresh']) {
          const id = 'pages-feature-' + slug + '--' + state
          if (!entries[id]) throw new Error(`Missing Storybook entry ${id}.`)
          if (entries[id].title !== 'Pages/Features/' + feature.label) {
            throw new Error(`Use "Pages/Features/${feature.label}" as the title in ${slug}/Feature.stories.tsx.`)
          }
        }
        const prefix = 'pages-feature-' + slug + '--'
        for (const id of Object.keys(entries)) if (id.startsWith(prefix)) matchedIds.add(id)
      } else {
        const { slug } = target
        const areaPrefix = './src/pages/' + slug + '/'
        const found = allEntries.filter(entry =>
          entry.type === 'story' && typeof entry.importPath === 'string' && entry.importPath.startsWith(areaPrefix),
        )
        if (!found.length) throw new Error(`No Storybook stories found for page area "${slug}".`)
        for (const entry of found) matchedIds.add(entry.id)
      }
    }

    const storiesList = [...matchedIds].sort()
    const storyPattern = '^(' + storiesList.map(escapeRegex).join('|') + ')$'
    for (const theme of ['light', 'dark']) {
      const args = ['scripts/check-stories.mjs', output, '--theme', theme, '--narrow', '--a11y']
      run(`Initial and empty states (${theme})`, [...args, '--only', storyPattern, '--browse'])
      run(`Stories, narrow layout and accessibility (${theme})`, [
        ...args, '--only', '^(introduction-overview--docs|' + storiesList.map(escapeRegex).join('|') + ')$',
      ])
    }
    run('Page layout and typography', ['scripts/check-linear-parity.mjs', output], { ONLY: storyPattern })
    return { checks, stories: storiesList }
  } finally {
    if (cleanup) rmSync(output, { recursive: true, force: true })
  }
}
