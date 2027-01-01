import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, delimiter, extname, join, resolve, sep } from 'node:path'
import { waitForPreview } from '../../app/scripts/story-probe.mjs'
import { pageRequest } from '../../app/scripts/page-request.mjs'
import { openBrowser } from '../verify/core/browser.mjs'
import { BOX } from '../verify/core/annotate.mjs'
import { areaText, busyBoxes, compare, decode, describeDifference } from './png.mjs'
import { lineOf } from './body.mjs'
import { SHEET, sheetPlan, sheetHtml } from './sheet.mjs'
import { AREA, HEIGHT, labelOf, pageOf, shotName, slugOf } from './targets.mjs'

const SCALE = 2
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.webp': 'image/webp' }
const SITES = { docs: { folder: 'docs-site', build: ['scripts/build.mjs'] }, site: { folder: 'site', build: ['scripts/build.mjs', '--preview'] } }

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

export function serve(dir) {
  const root = resolve(dir)
  const server = createServer(pageRequest((path, res) => {
    const named = resolve(join(root, path))
    const file = [named, `${named}.html`, join(named, 'index.html')].find(one => statSync(one, { throwIfNoEntry: false })?.isFile()) ?? named
    if (!`${file}${sep}`.startsWith(root + sep)) {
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
  }))
  return new Promise(ok => server.listen(0, '127.0.0.1', () => ok({ origin: `http://127.0.0.1:${server.address().port}`, close: () => server.close() })))
}

const buildEnv = app => ({ ...process.env, PATH: join(app, 'node_modules/.bin') + delimiter + process.env.PATH, LEGAN_CHECK_FLOWS: '1' })

export async function buildSide(app, { stories, routes, sites = [], out }) {
  const env = buildEnv(app)
  const built = {}
  if (stories) {
    built.storybook = join(out, 'storybook')
    await must(`Storybook build in ${app}`, 'storybook', ['build', '-o', built.storybook, '--quiet'], { cwd: app, env })
  }
  if (routes) {
    built.demo = join(out, 'demo')
    await must(`demo build in ${app}`, 'vite', ['build', '--outDir', built.demo, '--emptyOutDir'], { cwd: app, env })
  }
  for (const name of sites) {
    const cwd = join(app, '..', SITES[name].folder)
    await must(`bun install in ${cwd}`, 'bun', ['install', '--frozen-lockfile'], { cwd })
    await must(`build in ${cwd}`, process.execPath, SITES[name].build, { cwd })
    built[name] = join(cwd, 'dist')
  }
  return built
}

export function startAtWords(words) {
  const flat = text => text.replace(/\s+/g, ' ').trim()
  const pinned = el => ['fixed', 'sticky'].includes(getComputedStyle(el).position)
  const block = el => !/^(inline|contents|none)/.test(getComputedStyle(el).display)
  const shown = el => {
    const { width, height, right } = el.getBoundingClientRect()
    return width > 1 && height > 1 && right > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  }
  const lineOfWords = el => {
    const walker = document.createTreeWalker(el, 4)
    const places = []
    let text = ''
    while (walker.nextNode()) {
      const node = walker.currentNode
      for (let i = 0; i < node.data.length; i++) {
        const letter = node.data[i].replace(/\s/, ' ')
        if (letter === ' ' && (!text || text.endsWith(' '))) continue
        text += letter
        places.push([node, i])
      }
    }
    const [node, i] = places[text.indexOf(flat(words))]
    const range = document.createRange()
    range.setStart(node, i)
    range.setEnd(node, i + 1)
    return range.getBoundingClientRect()
  }
  const inPinned = el => Boolean(el) && (pinned(el) || inPinned(el.parentElement))
  const all = [...document.querySelectorAll('body *')]
  const holding = all.filter(el => !['SCRIPT', 'STYLE'].includes(el.tagName) && flat(el.textContent).includes(flat(words)) && block(el))
  const smallest = holding.filter(el => !holding.some(other => other !== el && el.contains(other)) && shown(el))
  const flowing = smallest.filter(el => !inPinned(el))
  const found = flowing.length ? flowing : smallest
  if (!found.length) return 0
  const [first] = found
  first.scrollIntoView({ block: 'start', behavior: 'instant' })
  const { top, left, right, height } = (first.closest('tr') ?? first).getBoundingClientRect()
  let clear = 0
  const covers = all.filter(el => pinned(el) && !el.contains(first) && shown(el)).map(el => el.getBoundingClientRect()).sort((a, b) => a.top - b.top)
  for (const box of covers) {
    if (box.left < right && box.right > left && box.top <= clear + 1 && box.height < innerHeight / 2) clear = Math.max(clear, box.bottom)
  }
  const room = innerHeight - clear - 16
  const line = height > room ? lineOfWords(first) : null
  const start = line && line.bottom - top > room / 2 ? line.top - room / 3 : top
  scrollBy({ top: start - clear - 16, behavior: 'instant' })
  return found.length
}

async function openPage(page, target, origins) {
  const { site, path, heading, words } = pageOf(target)
  await page.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: target.theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] })
  const { status } = await fetch(origins[site] + path)
  if (status !== 200) throw new Error(`page ${target.page}: the build holds no such page`)
  await page.go(origins[site] + path)
  await settle(page)
  if (heading && !await page.js(`(() => { const at = document.getElementById(${JSON.stringify(heading)}); at?.scrollIntoView({ block: 'start', behavior: 'instant' }); return !!at })()`)) throw new Error(`page ${target.page}: the page has nothing with the id ${heading}`)
  if (!words) return null
  const spots = await page.js(`(${startAtWords})(${JSON.stringify(words)})`)
  if (!spots) throw new Error(`page ${target.page}: the page shows these words nowhere`)
  return spots
}

async function settle(page) {
  await page.js('document.fonts.ready.then(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok(true)))))')
  await page.quiet(5000).catch(() => {})
}

export function storyIds(dir) {
  try {
    const { v, entries } = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'))
    if (v !== 5 || !entries || typeof entries !== 'object' || Array.isArray(entries)) return null
    const ids = Object.keys(entries)
    if (ids.length && ids.every(id => entries[id]?.id === id)) return new Set(ids)
  } catch {}
  return null
}

export async function capture(page, target, { storybook, demo, ids, sites }, file) {
  if (target.story && ids && !ids.has(target.story)) throw new Error(`story ${target.story}: missing from the Storybook index`)
  let played = null
  let spots = null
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
  } else if (target.page) {
    spots = await openPage(page, target, sites)
  } else {
    await page.go(`file://${join(demo, 'index.html')}?in#${target.route}`)
    await page.js(`new Promise((ok, no) => { const end = Date.now() + 20000; const look = () => document.querySelector('main')?.textContent.trim() ? ok(true) : Date.now() > end ? no(new Error('the route ${target.route.replace(/'/g, '')} drew no main region')) : setTimeout(look, 50); look() })`)
  }
  await settle(page)
  await page.screenshot(file)
  return { played, spots }
}

async function shootPages(targets, sides, out) {
  const servers = []
  const where = {}
  for (const [side, built] of Object.entries(sides)) {
    where[side] = { demo: built.demo, ids: built.ids, sites: {} }
    for (const name of Object.keys(SITES).filter(name => built[name])) {
      const server = await serve(built[name])
      servers.push(server)
      where[side].sites[name] = server.origin
    }
    if (built.storybook) {
      const server = await serve(built.storybook)
      servers.push(server)
      where[side].storybook = server.origin
      where[side].ids = storyIds(built.storybook)
    }
  }
  const page = await openBrowser({ width: 1440, height: HEIGHT, scale: SCALE })
  try {
    const shot = []
    for (const { target, at } of targets) {
      const slug = slugOf(target, at)
      const files = {}
      const found = {}
      for (const side of ['before', 'after']) {
        files[side] = join(out, `${side}-${slug}.png`)
        try {
          const { played, spots } = await capture(page, target, where[side], files[side])
          if (played) files[`${side}Play`] = played
          if (spots > 1) files[`${side}Spots`] = spots
        } catch (error) {
          files[side] = null
          files[`${side}Error`] = error.message.split('\n')[0]
          continue
        }
        try {
          found[side] = await controlBoxes(page, target)
        } catch (error) {
          files.markedError = error.message.split('\n')[0]
        }
      }
      if (files.after && !files.markedError) {
        try {
          const controls = controlsOf(target, found)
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

export async function shootDrives(targets, base, out, parts = {}) {
  const { stackDown, stackUp } = { ...await import('../verify/core/stack-control.mjs'), ...parts }
  const { baseStack, run } = { ...await import('../verify/drive.mjs'), ...parts }
  const { parseSteps, stackNeeds } = await import('../verify/core/steps.mjs')
  const steps = targets.flatMap(({ target }) => parseSteps(target.steps))
  const shot = []
  const head = await stackUp({ build: true, ...stackNeeds(steps) })
  let before
  try {
    before = await baseStack(base, steps, stackUp)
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
const SIDES = { before: { label: 'BEFORE (main)', missing: 'not on main' }, after: { label: 'AFTER (this PR)', missing: 'gone in this PR' } }

export const markedName = after => `${basename(after, extname(after))}-marked.png`

const controlName = mark => `${mark.role} named "${mark.name.replace(/^~/, '').trim()}"`

export async function controlBoxes(page, target) {
  const boxes = []
  for (const mark of (target.marks ?? []).filter(mark => mark.role !== AREA)) {
    const [node] = await page.nodesNamed(mark.role, mark.name)
    const box = node ? await page.onNode(node.backendDOMNodeId, BOX) : null
    const inside = box && box.x + box.width > 0 && box.y + box.height > 0 && box.x < target.width && box.y < HEIGHT
    boxes.push(inside ? box : null)
  }
  return boxes
}

export function controlsOf(target, found) {
  return (target.marks ?? []).filter(mark => mark.role !== AREA).map((mark, at) => {
    const boxes = [found.before?.[at] ?? null, found.after?.[at] ?? null]
    if (!boxes.some(Boolean)) throw new Error(`mark ${mark.role} ${mark.name}: neither picture shows a ${controlName(mark)} inside the ${target.width}x${HEIGHT} window`)
    return { role: mark.role, name: mark.name, boxes }
  })
}

export function areaBox(area, scale) {
  const width = (area.right - area.left + 1) / scale
  const height = (area.bottom - area.top + 1) / scale
  const shown = { width: Math.max(width, MIN_AREA), height: Math.max(height, MIN_AREA) }
  return { x: area.left / scale - (shown.width - width) / 2, y: area.top / scale - (shown.height - height) / 2, ...shown }
}

export function unnoted(pair) {
  const areas = pair.areas ?? []
  const listed = areas.length ? ` The run numbers ${areas.length === 1 ? 'one changed area' : `${areas.length} changed areas`}, in picture pixels: ${areas.map((area, i) => `${i + 1}. ${areaText(area)}`).join('; ')}.` : ''
  return `no --mark says what changed, and each number on the annotated picture needs your note.${listed} Add --mark 'area <n> = <what changed there>' for each area to show, or --mark '<role> <name> = <note>' for a control, after the target.`
}

export function calloutsOf(pair, scale) {
  const areas = pair.areas ?? []
  const callouts = (pair.marks ?? []).map(mark => {
    if (mark.role === AREA) {
      const area = areas[Number(mark.name) - 1]
      if (!area) throw new Error(`mark area ${mark.name} = ${mark.note}: the pair has ${areas.length} changed area${areas.length === 1 ? '' : 's'}, numbered in its line`)
      const box = areaBox(area, scale)
      return { note: mark.note, boxes: pair.before ? [box, box] : [box] }
    }
    const control = (pair.controls ?? []).find(found => found.role === mark.role && found.name === mark.name)
    if (!control) throw new Error(`mark ${mark.role} ${mark.name}: neither picture shows a ${controlName(mark)}`)
    return { note: mark.note, boxes: pair.before ? control.boxes : control.boxes.slice(1) }
  })
  if (!callouts.length) throw new Error(unnoted(pair))
  return callouts
}

export function scaleOf(picture) {
  return picture.width % SCALE || picture.height % SCALE ? 1 : SCALE
}

export function cardOf(pair, out) {
  const files = [pair.before, pair.after].filter(Boolean).map(file => readFileSync(resolve(out, file)))
  const pictures = files.map(decode)
  const scale = scaleOf(pictures.at(-1))
  const viewport = { width: pictures.at(-1).width / scale, height: pictures.at(-1).height / scale }
  const callouts = calloutsOf(pair, scale)
  const sides = (pair.before ? ['before', 'after'] : ['after']).map((side, at) => ({ ...SIDES[side], src: `data:image/png;base64,${files[at].toString('base64')}` }))
  const obstacles = pictures.map(picture => busyBoxes(picture).map(box => ({ x: box.x / scale, y: box.y / scale, width: box.width / scale, height: box.height / scale })))
  const plan = sheetPlan({ viewport, sides, callouts, obstacles })
  return { title: pair.label, badge: pair.before ? null : 'No picture on main', reason: pair.before ? null : pair.beforeError ?? null, sides, callouts, plan }
}

export async function drawSheet(page, card, file) {
  const metrics = height => page.cdp.send('Emulation.setDeviceMetricsOverride', { width: SHEET.width, height, deviceScaleFactor: SCALE, mobile: false })
  await metrics(1000)
  await page.go('about:blank')
  await page.js(`document.open(); document.write(${JSON.stringify(sheetHtml(card))}); document.close(); true`)
  const height = await page.js('Promise.all([...document.images].map(img => img.decode())).then(() => document.fonts.ready).then(() => Math.ceil(document.querySelector("main").getBoundingClientRect().height))')
  await metrics(height)
  await page.screenshot(file)
}

export const markable = pair => Boolean(pair.after && !pair.markedError && (pair.areas?.length || (!pair.before && pair.controls?.length)))

export const MARKING = { label: 'node ci/proof.mjs', reason: 'draws the annotated before and after of pictures that exist only on this machine' }

export async function markAll(pairs, out, { open = () => openBrowser({ width: SHEET.width, height: 1000, scale: SCALE, slot: MARKING }), draw = drawSheet } = {}) {
  const cards = pairs.map(pair => {
    try {
      return cardOf(pair, out)
    } catch (error) {
      pair.markedError = error.message.split('\n')[0]
      return null
    }
  })
  if (!cards.some(Boolean)) return pairs
  let page
  try {
    page = await open()
  } catch (error) {
    for (const [at, pair] of pairs.entries()) if (cards[at]) pair.markedError = `no browser to draw it in: ${error.message.trim().split('\n').join('; ')}`
    return pairs
  }
  try {
    for (const [at, pair] of pairs.entries()) {
      if (!cards[at]) continue
      const file = markedName(pair.after)
      try {
        await draw(page, cards[at], join(out, file))
        pair.marked = file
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

export function reusableStorybook(storybook, base) {
  if (!storybook || basename(storybook) !== base || !storyIds(storybook)) return false
  try {
    const html = readFileSync(join(storybook, 'iframe.html'), 'utf8')
    if (!html.includes('id="storybook-root"') || !html.includes('</html>')) return false
    const bundle = html.match(/<script\b[^>]*\bsrc="(?:\.\/|\/)?(assets\/iframe-[\w-]+\.js)"/)?.[1]
    if (!bundle) return false
    const file = statSync(join(storybook, bundle))
    return file.isFile() && file.size > 0
  } catch {
    return false
  }
}

export function indexForNewStories(app, targets, scratch, run = spawnSync) {
  if (!targets.length || targets.some(target => !target.story)) return null
  const result = run('storybook', ['index', '--disable-telemetry', '--output-file', join(scratch, 'index.json')], {
    cwd: app, env: buildEnv(app), stdio: 'ignore', timeout: 10000,
  })
  if (result.status !== 0) return null
  const ids = storyIds(scratch)
  return ids && targets.every(target => !ids.has(target.story)) ? ids : null
}

async function buildBefore({ needs, targets, base, root, scratch, storybook }) {
  if (needs.stories && !needs.routes && !needs.sites.length && reusableStorybook(storybook, base)) {
    console.log(`Reusing the Storybook build from main at ${base}`)
    return { storybook }
  }
  const tree = join(scratch, 'base')
  await must('git worktree add', 'git', ['worktree', 'add', '--detach', tree, base], { cwd: root })
  if (existsSync(join(tree, 'app/bun.lock'))) await must('bun install of the base', 'bun', ['install', '--frozen-lockfile', '--cwd', join(tree, 'app')], { cwd: root })
  else await must('npm ci of the base', 'npm', ['ci', '--prefix', join(tree, 'app')], { cwd: root })
  const app = join(tree, 'app')
  const ids = indexForNewStories(app, targets, scratch)
  if (ids) {
    console.log('No requested story exists in the base index. Skipping the base Storybook build.')
    return { ids }
  }
  return buildSide(app, { ...needs, out: join(scratch, 'before') })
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
    const needs = { stories: pages.some(p => p.target.story), routes: pages.some(p => p.target.route), sites: Object.keys(SITES).filter(name => pages.some(p => pageOf(p.target)?.site === name)) }
    const sides = {
      before: await buildBefore({ needs, targets: pages.map(p => p.target), base, root, scratch, storybook: process.env.PROOF_BASE_STORYBOOK }),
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
      ...(entry.beforeSpots ? { beforeSpots: entry.beforeSpots } : {}),
      ...(entry.afterSpots ? { afterSpots: entry.afterSpots } : {}),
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
