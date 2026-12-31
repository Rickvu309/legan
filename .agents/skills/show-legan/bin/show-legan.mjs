#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { openBrowser } from '../../../../ci/verify/core/browser.mjs'
import { pageWidth, toHtml, toMarkdown } from './page.mjs'
import { readTree } from './tree.mjs'

const usage = 'node .agents/skills/show-legan/bin/show-legan.mjs <tree.json> [--out <dir>]'
const drawing = { label: 'show-legan tree', reason: 'draws one page from a file on disk in one Chrome, which no CI lane does' }
const interFile = 'app/src/design-system/fonts/InterVariable.woff2'
const imageTypes = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }

export function repoOf(cwd) {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()
  } catch {
    return resolve(import.meta.dirname, '../../../..')
  }
}

const fullPath = (repo, ref) => resolve(repo, ref.replace(/^~(?=\/)/, homedir()))

export function interCss(repo) {
  const file = join(repo, interFile)
  if (!existsSync(file)) return ''
  return `@font-face{font-family:"Inter Variable";font-weight:100 900;src:url(data:font/woff2;base64,${readFileSync(file).toString('base64')}) format("woff2")}`
}

export function resolverFor(repo) {
  return ref => {
    if (/^https:\/\/\S+$/.test(ref)) return true
    const [, file, line] = ref.replace(/#.*$/, '').match(/^(.+?)(?::(\d+))?$/) ?? []
    if (file === undefined) return false
    const full = fullPath(repo, file)
    if (!existsSync(full) || !statSync(full).isFile()) return false
    if (line === undefined) return true
    return Number(line) >= 1 && Number(line) <= readFileSync(full, 'utf8').split('\n').length
  }
}

export function localImages(tree, repo) {
  const images = {}
  const walk = node => {
    for (const piece of node.evidence ?? []) {
      const type = imageTypes[extname(piece.ref).toLowerCase()]
      const full = fullPath(repo, piece.ref)
      if (type && !/^https:\/\//.test(piece.ref) && existsSync(full)) images[piece.ref] = `data:${type};base64,${readFileSync(full).toString('base64')}`
    }
    for (const child of node.children ?? []) walk(child)
  }
  walk(tree)
  return images
}

const FAULTS = `(() => {
  const picture = document.querySelector('main')
  const edge = picture.getBoundingClientRect()
  const where = e => e.closest('.box')?.querySelector('.badge')?.textContent ?? (e.closest('.answer') ? 'answer' : 'page')
  const faults = []
  for (const photo of picture.querySelectorAll('.thumb')) {
    const full = photo.naturalWidth / 2
    if (full === 0) faults.push({ fault: 'photo-missing', at: where(photo), message: 'The photo did not load, so its box shows nothing.' })
    else if (photo.clientWidth < full - 1) faults.push({ fault: 'photo-shrunk', at: where(photo), message: 'The photo is drawn at ' + Math.round(photo.clientWidth / full * 100) + '% of its size. Crop it to at most ' + photo.clientWidth * 2 + ' px wide.' })
  }
  for (const text of picture.querySelectorAll('.claim,.points li'))
    if (text.scrollWidth > text.clientWidth + 1) faults.push({ fault: 'text-past-box', at: where(text), message: '"' + text.textContent.trim().slice(0, 60) + '" runs past its box. Use shorter words.' })
  for (const part of picture.querySelectorAll('*')) {
    const r = part.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) continue
    if (r.left < edge.left - 1 || r.top < edge.top - 1 || r.right > edge.right + 1 || r.bottom > edge.bottom + 1) { faults.push({ fault: 'past-edge', at: where(part), message: 'Part of this box is drawn past the picture edge.' }); break }
  }
  return faults
})()`

async function renderPng(htmlFile, pngFile) {
  const page = await openBrowser({ width: pageWidth, height: 800, slot: drawing })
  try {
    await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: pageWidth, height: 800, deviceScaleFactor: 2, mobile: false })
    await page.go(pathToFileURL(htmlFile).href)
    await page.js('Promise.all([document.fonts.ready, ...[...document.images].map(i => i.decode().catch(() => {}))]).then(() => { for (const p of document.querySelectorAll(".thumb")) p.style.width = (p.naturalWidth / 2) + "px" })')
    const box = await page.js('(() => { const r = document.querySelector("main").getBoundingClientRect(); return { x: r.x, y: r.y, width: Math.ceil(r.width), height: Math.ceil(r.height) } })()')
    await page.cdp.send('Emulation.setDeviceMetricsOverride', { width: Math.max(pageWidth, box.width), height: box.height + 40, deviceScaleFactor: 2, mobile: false })
    await page.screenshot(pngFile, box)
    return await page.js(FAULTS)
  } finally {
    await page.close()
  }
}

async function main(args) {
  const [input, flag, outDir] = args
  if (input === undefined || !existsSync(input)) throw new Error(`name a tree file: ${usage}`)
  if (flag !== undefined && (flag !== '--out' || outDir === undefined)) throw new Error(usage)
  const repo = repoOf(process.cwd())
  const { tree, refusals } = readTree(JSON.parse(readFileSync(input, 'utf8')), { resolves: resolverFor(repo) })
  if (tree === null) {
    console.log(JSON.stringify({ refusals }, null, 2))
    return 1
  }
  const out = resolve(outDir ?? dirname(input))
  mkdirSync(out, { recursive: true })
  const name = basename(input, '.json')
  const files = { md: join(out, `${name}.md`), html: join(out, `${name}.html`), png: join(out, `${name}.png`) }
  writeFileSync(files.md, toMarkdown(tree))
  writeFileSync(files.html, toHtml(tree, interCss(repo), localImages(tree, repo)))
  const faults = await renderPng(files.html, files.png)
  console.log(JSON.stringify({ verdict: tree.verdict, files, faults }, null, 2))
  return faults.length ? 1 : 0
}

const invoked = process.argv[1] !== undefined && existsSync(process.argv[1])
if (invoked && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2)).catch(error => {
    console.error(error.message)
    return 2
  })
}
