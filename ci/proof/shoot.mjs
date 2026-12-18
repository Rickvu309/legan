import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, extname, join, resolve, sep } from 'node:path'
import { waitForPreview } from '../../app/scripts/story-probe.mjs'
import { openBrowser } from '../verify/core/browser.mjs'
import { compare, describeDifference } from './png.mjs'
import { HEIGHT, labelOf, shotName, slugOf } from './targets.mjs'

const SCALE = 2
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' }

const exec = (cmd, args, { cwd, env = process.env }) => new Promise(done => {
  console.log(`$ ${[cmd, ...args].join(' ')}  (in ${cwd})`)
  const child = spawn(cmd, args, { cwd, env, stdio: 'inherit' })
  child.on('error', error => done({ code: 1, error }))
  child.on('close', code => done({ code: code ?? 1 }))
})

async function must(step, cmd, args, options) {
  const { code } = await exec(cmd, args, options)
  if (code !== 0) throw new Error(`${step} failed with exit code ${code}`)
}

function serve(dir) {
  const root = resolve(dir)
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    const file = resolve(join(root, path === '/' ? 'index.html' : path))
    if (!file.startsWith(root + sep)) {
      res.writeHead(403)
      return res.end()
    }
    try {
      const body = readFileSync(file)
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
      res.end(body)
    } catch {
      res.writeHead(404)
      res.end()
    }
  })
  return new Promise(ok => server.listen(0, '127.0.0.1', () => ok({ origin: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })))
}

export async function buildSide(app, { stories, routes, out }) {
  const env = { ...process.env, PATH: join(app, 'node_modules/.bin') + delimiter + process.env.PATH, LEGAN_CHECK_FLOWS: '1' }
  const built = {}
  if (stories) {
    built.storybook = join(out, 'storybook')
    await must(`Storybook build in ${app}`, 'storybook', ['build', '-o', built.storybook, '--quiet'], { cwd: app, env })
  }
  if (routes) {
    built.demo = join(out, 'demo')
    await must(`demo build in ${app}`, 'vite', ['build', '--outDir', built.demo, '--emptyOutDir'], { cwd: app, env })
  }
  return built
}

async function settle(page) {
  await page.js('document.fonts.ready.then(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok(true)))))')
  await page.quiet(5000).catch(() => {})
}

async function capture(page, target, { storybook, demo }, file) {
  await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: target.width, height: HEIGHT, deviceScaleFactor: SCALE, mobile: false })
  await page.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: target.theme }] })
  await page.go('about:blank')
  if (target.story) {
    const url = new URL('/iframe.html', storybook)
    url.search = new URLSearchParams({ id: target.story, viewMode: 'story', globals: `theme:${target.theme}`, embed: 'true' })
    await page.go(url.href)
    const preview = await waitForPreview(page.js, { id: target.story, type: 'story' }, { timeout: 30000, settle: 300 })
    if (preview?.error || preview?.timeout) throw new Error(`story ${target.story}: ${preview.error ?? 'it did not render in 30 s'}`)
  } else {
    await page.go(`file://${join(demo, 'index.html')}?in#${target.route}`)
    await page.js(`new Promise((ok, no) => { const end = Date.now() + 20000; const look = () => document.querySelector('main')?.textContent.trim() ? ok(true) : Date.now() > end ? no(new Error('the route ${target.route.replace(/'/g, '')} drew no main region')) : setTimeout(look, 50); look() })`)
  }
  await settle(page)
  await page.screenshot(file)
}

async function shootPages(targets, sides, out) {
  const servers = []
  const where = {}
  for (const [side, built] of Object.entries(sides)) {
    where[side] = { demo: built.demo }
    if (built.storybook) {
      const server = await serve(built.storybook)
      servers.push(server)
      where[side].storybook = server.origin
    }
  }
  const page = await openBrowser({ width: 1440, height: HEIGHT, scale: SCALE })
  try {
    const shot = []
    for (const { target, at } of targets) {
      const slug = slugOf(target, at)
      const files = {}
      for (const side of ['before', 'after']) {
        files[side] = join(out, `${side}-${slug}.png`)
        try {
          await capture(page, target, where[side], files[side])
        } catch (error) {
          files[side] = null
          files[`${side}Error`] = error.message.split('\n')[0]
        }
      }
      shot.push({ at, target, ...files })
    }
    return shot
  } finally {
    await page.close()
    for (const server of servers) server.close()
  }
}

async function shootDrives(targets, base, out) {
  const { stackDown, stackUp } = await import('../verify/core/stack-control.mjs')
  const { run } = await import('../verify/drive.mjs')
  const shot = []
  const head = await stackUp({ build: true })
  let before
  try {
    before = await stackUp({ ref: base })
    for (const { target, at } of targets) {
      const lines = []
      const io = { out: line => lines.push(line), err: line => console.log(line), env: process.env, cwd: process.cwd() }
      await run([head.run, '--base-run', before.run, '--json', ...target.steps], io)
      const report = JSON.parse(lines.findLast(line => line.startsWith('{')) ?? '{}')
      const name = shotName(target.steps)
      const last = target.steps.at(-1)
      const pair = (report.pairs ?? []).findLast(p => p.step === last)
      const slug = slugOf(target, at)
      const entry = { at, target }
      const lastStep = (report.steps ?? []).at(-1)
      const afterShot = pair?.after ?? (lastStep?.ok && lastStep.out?.shot && report.dir ? join(report.dir, lastStep.out.shot) : null)
      for (const [side, from] of [['before', pair?.before], ['after', afterShot]]) {
        if (!from) {
          entry[side] = null
          entry[`${side}Error`] = side === 'before' ? `the steps did not reach shot ${name} on the base` : `the steps did not reach shot ${name} on this commit`
          continue
        }
        entry[side] = join(out, `${side}-${slug}.png`)
        copyFileSync(from, entry[side])
      }
      shot.push(entry)
    }
  } finally {
    if (before) await stackDown(before.run).catch(error => console.log(`stack down ${before.run} failed: ${error.message}`))
    await stackDown(head.run).catch(error => console.log(`stack down ${head.run} failed: ${error.message}`))
  }
  return shot
}

export async function shoot({ targets, root, out }) {
  mkdirSync(out, { recursive: true })
  const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }).stdout.trim()
  const head = git('rev-parse', 'HEAD')
  const base = git('merge-base', 'origin/main', 'HEAD')
  if (!base) throw new Error('This commit has no merge base with origin/main.')
  const indexed = targets.map((target, at) => ({ target, at }))
  const pages = indexed.filter(({ target }) => !target.steps)
  const drives = indexed.filter(({ target }) => target.steps)
  const shot = []
  if (pages.length) {
    const scratch = mkdtempSync(join(tmpdir(), 'legan-proof-'))
    const tree = join(scratch, 'base')
    const needs = { stories: pages.some(p => p.target.story), routes: pages.some(p => p.target.route) }
    await must('git worktree add', 'git', ['worktree', 'add', '--detach', tree, base], { cwd: root })
    await must('npm ci of the base', 'npm', ['ci', '--prefix', join(tree, 'app')], { cwd: root })
    const sides = {
      before: await buildSide(join(tree, 'app'), { ...needs, out: join(scratch, 'before') }),
      after: await buildSide(join(root, 'app'), { ...needs, out: join(scratch, 'after') }),
    }
    shot.push(...await shootPages(pages, sides, out))
  }
  if (drives.length) shot.push(...await shootDrives(drives, base, out))
  shot.sort((a, b) => a.at - b.at)
  const pairs = shot.map(entry => {
    const difference = entry.before && entry.after ? compare(readFileSync(entry.before), readFileSync(entry.after)) : null
    return {
      label: labelOf(entry.target),
      target: entry.target,
      before: entry.before && entry.before.slice(out.length + 1),
      after: entry.after && entry.after.slice(out.length + 1),
      ...(entry.beforeError ? { beforeError: entry.beforeError } : {}),
      ...(entry.afterError ? { afterError: entry.afterError } : {}),
      identical: difference?.identical ?? false,
      difference: difference ? describeDifference(difference) : null,
    }
  })
  const manifest = { format: 'legan-proof/1', base, head, viewport: { height: HEIGHT, scale: SCALE }, pairs }
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  for (const pair of pairs) console.log(`${pair.label}: ${pair.difference ?? [pair.beforeError, pair.afterError].filter(Boolean).join('; ')}`)
  return manifest
}
