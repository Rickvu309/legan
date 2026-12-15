import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { inventory, read } from './project.js'
import { validateFeature, validateSlug } from './create.js'

export async function check(app, slugs, progress) {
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
  for (const slug of slugs) {
    validateSlug(slug)
    const feature = project.features.get(slug)
    if (!feature) throw new Error(`No feature metadata for "${slug}" in src/pages.`)
    validateFeature(project, feature)
    if (!project.routes.some(r => r.path === feature.to && r.area === slug)) {
      throw new Error(`Missing route ${feature.to} in src/pages/${slug}/index.jsx.`)
    }
  }

  run('Tokens', ['scripts/check-tokens.mjs'])
  run('Icons', ['scripts/check-icons.mjs'])
  run('Design system', ['scripts/check-harness.mjs', '--strict'])
  if (!slugs.length) return { checks }

  const require = createRequire(join(app, 'package.json'))
  const pkg = require.resolve('storybook/package.json')
  const bin = require(pkg).bin
  const storybook = join(dirname(pkg), typeof bin === 'string' ? bin : bin.storybook)
  const output = mkdtempSync(join(tmpdir(), 'legan-stories-'))
  try {
    run('Storybook build', [storybook, 'build', '--quiet', '--output-dir', output])
    const { entries } = JSON.parse(read(join(output, 'index.json')))
    if (!entries['introduction-overview--docs']) throw new Error('Missing Storybook Overview.')
    for (const slug of slugs) {
      const { label } = project.features.get(slug)
      for (const state of ['page', 'fresh']) {
        const id = 'pages-feature-' + slug + '--' + state
        if (!entries[id]) throw new Error(`Missing Storybook entry ${id}.`)
        if (entries[id].title !== 'Pages/Features/' + label) {
          throw new Error(`Use "Pages/Features/${label}" as the title in ${slug}/Feature.stories.jsx.`)
        }
      }
    }
    const prefix = 'pages-feature-(' + slugs.join('|') + ')--'
    const stories = new RegExp('^' + prefix)
    for (const theme of ['light', 'dark']) {
      const args = ['scripts/check-stories.mjs', output, '--theme', theme, '--narrow', '--a11y']
      run(`Initial and empty states (${theme})`, [...args, '--only', stories.source, '--browse'])
      run(`Stories, narrow layout and accessibility (${theme})`, [
        ...args, '--only', '^(introduction-overview--docs$|' + prefix + ')',
      ])
    }
    run('Page layout and typography', ['scripts/check-linear-parity.mjs', output], { ONLY: stories.source })
    return { checks, stories: Object.keys(entries).filter(id => stories.test(id)) }
  } finally {
    rmSync(output, { recursive: true, force: true })
  }
}
