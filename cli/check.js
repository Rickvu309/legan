import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { heavySlot } from '../app/scripts/heavy-slot.mjs'
import { inventory, read } from './project.js'
import { validateFeature, validateSlug } from './create.js'

const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export async function check(app, slugs, progress, options = {}) {
  const checks = []
  const steps = []
  const run = (name, args, env = {}) => {
    progress(name)
    const started = Date.now()
    const result = spawnSync(process.execPath, args, {
      cwd: app, encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 8 * 1024 * 1024,
    })
    if (result.error) throw result.error
    if (result.status !== 0) {
      const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim()
      throw new Error(`${name} failed\n${output || result.signal}`)
    }
    checks.push(name)
    steps.push({ name, seconds: Number(((Date.now() - started) / 1000).toFixed(1)) })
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
  if (!slugs.length) return { checks, steps }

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
    const require = createRequire(join(app, 'package.json'))
    const pkg = require.resolve('storybook/package.json')
    const bin = require(pkg).bin
    const storybook = join(dirname(pkg), typeof bin === 'string' ? bin : bin.storybook)
    output = mkdtempSync(join(tmpdir(), 'legan-stories-'))
    cleanup = true
    try {
      run('Storybook build', ['scripts/heavy-slot.mjs', 'node cli check: Storybook build', '--', process.execPath, storybook, 'build', '--quiet', '--output-dir', output])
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
    const living = new Set()
    const stopLiving = () => {
      for (const child of living) child.kill()
    }
    const runChild = (name, args, env = {}) => new Promise((resolve, reject) => {
      progress(name)
      const started = Date.now()
      const child = spawn(process.execPath, args, {
        cwd: app, env: { ...process.env, ...env },
      })
      living.add(child)
      let stdout = ''
      let stderr = ''
      const take = (text, chunk) => {
        const next = text + chunk
        return next.length > 8 * 1024 * 1024 ? next.slice(-8 * 1024 * 1024) : next
      }
      child.stdout.on('data', chunk => { stdout = take(stdout, chunk) })
      child.stderr.on('data', chunk => { stderr = take(stderr, chunk) })
      child.on('error', error => {
        living.delete(child)
        reject(error)
      })
      child.on('close', (status, signal) => {
        living.delete(child)
        if (status !== 0) {
          const text = [stdout, stderr].filter(Boolean).join('\n').trim()
          reject(new Error(`${name} failed\n${text || signal}`))
          return
        }
        resolve({ name, seconds: Number(((Date.now() - started) / 1000).toFixed(1)) })
      })
    })
    const runChain = async jobs => {
      const done = []
      for (const job of jobs) done.push(await runChild(job.name, job.args, job.env))
      return done
    }
    const themeChain = theme => {
      const args = ['scripts/check-stories.mjs', output, '--theme', theme, '--narrow', '--a11y']
      return [
        { name: `Initial and empty states (${theme})`, args: [...args, '--only', storyPattern, '--browse'] },
        { name: `Stories, narrow layout and accessibility (${theme})`, args: [...args, '--only', '^(introduction-overview--docs|' + storiesList.map(escapeRegex).join('|') + ')$'] },
      ]
    }
    const release = await heavySlot('node cli check: stories')
    try {
      const tasks = [
        runChain(themeChain('light')),
        runChain(themeChain('dark')),
        runChild('Page layout and typography', ['scripts/check-linear-parity.mjs', output], { ONLY: storyPattern }).then(step => [step]),
      ]
      const settled = await Promise.allSettled(tasks)
      const failed = settled.find(result => result.status === 'rejected')
      if (failed) {
        stopLiving()
        await Promise.allSettled(tasks)
        throw failed.reason
      }
      for (const step of settled.flatMap(result => result.value)) {
        checks.push(step.name)
        steps.push(step)
      }
      return { checks, stories: storiesList, steps }
    } finally {
      release()
    }
  } finally {
    if (cleanup) rmSync(output, { recursive: true, force: true })
  }
}
