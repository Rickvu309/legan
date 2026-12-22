import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, delimiter, extname, join, resolve, sep } from 'node:path'
import { waitForPreview } from '../../app/scripts/story-probe.mjs'
import { openBrowser } from '../verify/core/browser.mjs'
import { BOX, layout, measureScript, notesOf, svgOf, widthOfFrom, widthsFor } from '../verify/core/annotate.mjs'
import { busyBoxes, compare, decode, describeDifference } from './png.mjs'
import { lineOf } from './body.mjs'
import { AREA, HEIGHT, labelOf, shotName, slugOf } from './targets.mjs'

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
  let played = null
  await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: target.width, height: HEIGHT, deviceScaleFactor: SCALE, mobile: false })
  await page.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: target.theme }] })
  await page.go('about:blank')
  if (target.story) {
    const url = new URL('/iframe.html', storybook)
    url.search = new URLSearchParams({ id: target.story, viewMode: 'story', globals: `theme:${target.theme}`, ...(target.played ? {} : { embed: 'true' }) })
    await page.go(url.href)
    const preview = await waitForPreview(page.js, { id: target.story, type: 'story' }, { timeout: 30000, settle: 300 })
    if (preview?.error || preview?.timeout) throw new Error(`story ${target.story}: ${preview.error ?? 'it did not render in 30 s'}`)
    if (preview?.play) played = preview.play.split('\n')[0]
  } else {
    await page.go(`file://${join(demo, 'index.html')}?in#${target.route}`)
    await page.js(`new Promise((ok, no) => { const end = Date.now() + 20000; const look = () => document.querySelector('main')?.textContent.trim() ? ok(true) : Date.now() > end ? no(new Error('the route ${target.route.replace(/'/g, '')} drew no main region')) : setTimeout(look, 50); look() })`)
  }
  await settle(page)
  await page.screenshot(file)
  return played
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
          const play = await capture(page, target, where[side], files[side])
          if (play) files[`${side}Play`] = play
        } catch (error) {
          files[side] = null
          files[`${side}Error`] = error.message.split('\n')[0]
        }
      }
      if (files.after) {
        try {
          const controls = await findControls(page, target)
          if (controls.length) files.controls = controls
        } catch (error) {
          files.markedError = error.message.split('\n')[0]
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

const MIN_AREA = 16

export const markedName = after => `${basename(after, extname(after))}-marked.png`

export function areaItems(areas, scale, marks = []) {
  const notes = marks.filter(mark => mark.role === AREA)
  const stray = notes.find(mark => Number(mark.name) > areas.length)
  if (stray) throw new Error(`mark area ${stray.name} = ${stray.note}: the pair has ${areas.length} changed area${areas.length === 1 ? '' : 's'}, numbered in its line`)
  return areas.map((area, i) => {
    const width = (area.right - area.left + 1) / scale
    const height = (area.bottom - area.top + 1) / scale
    const shown = { width: Math.max(width, MIN_AREA), height: Math.max(height, MIN_AREA) }
    const box = { x: area.left / scale - (shown.width - width) / 2, y: area.top / scale - (shown.height - height) / 2, ...shown }
    const note = notes.find(mark => Number(mark.name) === i + 1)?.note ?? `Changed, ${area.right - area.left + 1}x${area.bottom - area.top + 1} picture px`
    return { kind: 'mark', box, target: { role: AREA, name: String(i + 1) }, note }
  })
}

export async function findControls(page, target) {
  const found = []
  for (const mark of (target.marks ?? []).filter(mark => mark.role !== AREA)) {
    const [node] = await page.nodesNamed(mark.role, mark.name)
    if (!node) throw new Error(`mark ${mark.role} ${mark.name}: the after picture shows no ${mark.role} named "${mark.name.replace(/^~/, '').trim()}"`)
    const box = await page.onNode(node.backendDOMNodeId, BOX)
    if (box.x + box.width <= 0 || box.y + box.height <= 0 || box.x >= target.width || box.y >= HEIGHT) throw new Error(`mark ${mark.role} ${mark.name}: it is outside the ${target.width}x${HEIGHT} window the after picture shows`)
    found.push({ kind: 'mark', box, target: { role: mark.role, name: mark.name }, note: mark.note })
  }
  return found
}

export function scaleOf(picture) {
  return picture.width % SCALE || picture.height % SCALE ? 1 : SCALE
}

export async function markPicture(page, after, items, file) {
  const png = readFileSync(after)
  const picture = decode(png)
  const scale = scaleOf(picture)
  const viewport = { width: picture.width / scale, height: picture.height / scale }
  await page.cdp.send('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: scale, mobile: false })
  await page.go('about:blank')
  const notes = items.map(item => item.note)
  const { words } = widthsFor(notes, [])
  const widths = await page.js(measureScript([...words, ' ']))
  const obstacles = busyBoxes(picture).map(b => ({ x: b.x / scale, y: b.y / scale, width: b.width / scale, height: b.height / scale }))
  const plan = layout({ viewport, obstacles, items, widthOf: widthOfFrom(widthsFor(notes, widths)) })
  const html = `<!doctype html><html><body style="margin:0;overflow:hidden"><img alt="" src="data:image/png;base64,${png.toString('base64')}" style="display:block;width:${viewport.width}px;height:${viewport.height}px">${svgOf(plan, viewport)}</body></html>`
  await page.js(`document.open(); document.write(${JSON.stringify(html)}); document.close(); true`)
  await page.js('new Promise(ok => { const img = document.images[0]; if (img.complete) ok(true); else img.onload = () => ok(true) }).then(() => document.fonts.ready).then(() => true)')
  await page.screenshot(file)
  return plan
}

export const markable = pair => Boolean(pair.after && !pair.markedError && (pair.areas?.length || (!pair.before && pair.controls?.length)))

export const MARKING = { label: 'node ci/proof.mjs', reason: 'draws the marked copy of pictures that exist only on this machine' }

export async function markAll(pairs, out, { open = () => openBrowser({ width: 1440, height: HEIGHT, scale: SCALE, slot: MARKING }), draw = markPicture } = {}) {
  let page
  try {
    page = await open()
  } catch (error) {
    for (const pair of pairs) pair.markedError = `no browser to draw it in: ${error.message.trim().split('\n').join('; ')}`
    return pairs
  }
  try {
    for (const pair of pairs) {
      const file = markedName(pair.after)
      try {
        const after = resolve(out, pair.after)
        const items = [...areaItems(pair.areas ?? [], scaleOf(decode(readFileSync(after))), pair.marks), ...(pair.controls ?? [])]
        await draw(page, after, items, join(out, file))
        pair.marked = file
        pair.notes = notesOf(items).trim().split('\n')
      } catch (error) {
        pair.markedError = error.message.split('\n')[0]
      }
    }
  } finally {
    await page.close()
  }
  return pairs
}

const unchanged = entry => Boolean(entry.before && entry.after && !entry.beforePlay && !entry.afterPlay && compare(readFileSync(entry.before), readFileSync(entry.after)).identical)

export async function playStill(rest, shootAgain) {
  const still = rest.filter(entry => entry.target.story && !entry.target.played && unchanged(entry))
  if (!still.length) return rest
  const started = Date.now()
  const again = await shootAgain(still.map(({ at, target }) => ({ at, target: { ...target, played: true } })))
  console.log(`shot ${still.length} ${still.length === 1 ? 'story' : 'stories'} identical at rest again after the play in ${((Date.now() - started) / 1000).toFixed(1)} s`)
  return rest.map(entry => {
    const played = again.find(other => other.at === entry.at)
    if (!played) return entry
    if (!unchanged(played)) return { ...played, restIdentical: true }
    for (const file of [played.before, played.after]) rmSync(file, { force: true })
    return { ...entry, alsoPlayed: true }
  })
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
    if (existsSync(join(tree, 'app/bun.lock'))) await must('bun install of the base', 'bun', ['install', '--frozen-lockfile', '--cwd', join(tree, 'app')], { cwd: root })
    else await must('npm ci of the base', 'npm', ['ci', '--prefix', join(tree, 'app')], { cwd: root })
    const sides = {
      before: await buildSide(join(tree, 'app'), { ...needs, out: join(scratch, 'before') }),
      after: await buildSide(join(root, 'app'), { ...needs, out: join(scratch, 'after') }),
    }
    shot.push(...await playStill(await shootPages(pages, sides, out), again => shootPages(again, sides, out)))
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
      ...(entry.beforePlay ? { beforePlay: entry.beforePlay } : {}),
      ...(entry.afterPlay ? { afterPlay: entry.afterPlay } : {}),
      ...(entry.restIdentical ? { restIdentical: true } : {}),
      ...(entry.alsoPlayed ? { alsoPlayed: true } : {}),
      identical: difference?.identical ?? false,
      difference: difference ? entry.alsoPlayed ? 'identical at rest and after the play, pixel for pixel' : describeDifference(difference) : null,
      ...(difference && !difference.identical && difference.areas.length ? { areas: difference.areas } : {}),
      ...(entry.target.marks ? { marks: entry.target.marks } : {}),
      ...(entry.controls ? { controls: entry.controls } : {}),
      ...(entry.markedError ? { markedError: entry.markedError } : {}),
    }
  })
  const marking = pairs.filter(markable)
  if (marking.length) await markAll(marking, out)
  const manifest = { format: 'legan-proof/1', base, head, viewport: { height: HEIGHT, scale: SCALE }, pairs }
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  for (const pair of pairs) console.log(lineOf(pair))
  return manifest
}
