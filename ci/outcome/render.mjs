import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const LOCAL = join(homedir(), '.cache/pptx-tools')

export function tool(name) {
  const fromEnv = process.env[name.toUpperCase()]
  if (fromEnv) return { cmd: fromEnv, env: process.env }
  const wrapper = join(LOCAL, 'bin', name)
  if (existsSync(wrapper)) return { cmd: wrapper, env: process.env }
  const unpacked = join(LOCAL, 'usr/bin', name)
  if (existsSync(unpacked)) {
    const libs = [join(LOCAL, 'usr/lib/libreoffice/program'), join(LOCAL, 'usr/lib/x86_64-linux-gnu'), process.env.LD_LIBRARY_PATH].filter(Boolean).join(':')
    return { cmd: unpacked, env: { ...process.env, LD_LIBRARY_PATH: libs } }
  }
  return { cmd: name, env: process.env }
}

const exec = (name, args, opts = {}) => {
  const { cmd, env } = tool(name)
  return run(cmd, args, { env, maxBuffer: 64 * 1024 * 1024, timeout: 240_000, ...opts })
}

export const STAND_INS = [
  { font: 'Calibri', draws: /^(Calibri|Carlito)$/, get: 'Install Carlito: apt install fonts-crosextra-carlito, or copy its .ttf files into ~/.local/share/fonts and run fc-cache.' },
  { font: 'Arial', draws: /^(Arial|Arimo|Liberation Sans)$/, get: 'Install Liberation Sans: apt install fonts-liberation.' },
]

export async function checkFonts(match = async font => (await exec('fc-match', ['-f', '%{family}', font])).stdout) {
  for (const { font, draws, get } of STAND_INS) {
    const got = (await match(font)).split(',').map(f => f.trim())
    if (!got.some(f => draws.test(f))) throw new Error(`${font} would be drawn in ${got[0] || 'an unknown font'}, which has other widths, so the score would report overflow Office does not show. ${get}`)
  }
}

export async function toPdf(file, outDir) {
  await mkdir(outDir, { recursive: true })
  const profile = await mkdtemp(join(tmpdir(), 'outcome-soffice-'))
  try {
    await exec('soffice', [`-env:UserInstallation=${pathToFileURL(profile).href}`, '--headless', '--norestore', '--nologo', '--convert-to', 'pdf', '--outdir', outDir, file])
  } finally {
    await rm(profile, { recursive: true, force: true })
  }
  const pdf = join(outDir, `${basename(file, extname(file))}.pdf`)
  if (!existsSync(pdf)) throw new Error(`soffice made no PDF for ${file}`)
  return pdf
}

export async function toPngs(pdf, pagesDir, dpi = 110) {
  await rm(pagesDir, { recursive: true, force: true })
  await mkdir(pagesDir, { recursive: true })
  await exec('pdftoppm', ['-r', String(dpi), '-png', pdf, join(pagesDir, 'raw')])
  const raw = (await readdir(pagesDir)).filter(f => /^raw-\d+\.png$/.test(f))
  const ordered = raw.map(f => ({ f, n: Number(f.match(/(\d+)\.png$/)[1]) })).sort((a, b) => a.n - b.n)
  const pages = []
  for (const { f, n } of ordered) {
    const to = join(pagesDir, `page-${n}.png`)
    await rename(join(pagesDir, f), to)
    pages.push(to)
  }
  return pages
}

const num = (s, key) => Number(s.match(new RegExp(`${key}="([-\\d.]+)"`))[1])
const unescape = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')

export function parseBbox(html) {
  return [...html.matchAll(/<page ([^>]*)>([\s\S]*?)<\/page>/g)].map(([, attrs, body], i) => ({
    n: i + 1,
    width: num(attrs, 'width'),
    height: num(attrs, 'height'),
    lines: [...body.matchAll(/<line ([^>]*)>([\s\S]*?)<\/line>/g)].map(([, box, words]) => ({
      text: [...words.matchAll(/<word [^>]*>([^<]*)<\/word>/g)].map(w => unescape(w[1])).join(' '),
      xMin: num(box, 'xMin'), yMin: num(box, 'yMin'), xMax: num(box, 'xMax'), yMax: num(box, 'yMax'),
    })),
  }))
}

export async function layout(pdf) {
  const { stdout } = await exec('pdftotext', ['-bbox-layout', '-enc', 'UTF-8', pdf, '-'])
  return parseBbox(stdout)
}

export async function render(file, outDir) {
  const started = Date.now()
  const pdf = await toPdf(file, outDir)
  const converted = Date.now()
  const pages = await toPngs(pdf, join(outDir, 'pages'))
  const lines = await layout(pdf)
  return { pdf, pages, layout: lines, ms: { pdf: converted - started, png: Date.now() - converted } }
}
