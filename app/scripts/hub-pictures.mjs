import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SIZES = { tower: 1000, laptop: 820, display: 820, mini: 640, tile: 420 }
const SAMPLES = 160
const QUALITY = 82

export const PICTURES = Object.keys(SIZES).flatMap(shape => ['light', 'dark'].flatMap(theme => (shape === 'tile' ? ['on'] : ['on', 'off']).map(state => ({ shape, theme, state, name: `${shape}-${theme}-${state}` }))))

const scene = fileURLToPath(new URL('hub-pictures.py', import.meta.url))
const folder = fileURLToPath(new URL('../src/pages/router/hubTable/pictures/', import.meta.url))

async function draw(python, { shape, theme, state, name }, dir) {
  const png = join(dir, `${name}.png`)
  execFileSync(python, [scene, '--', shape, theme, state, png, String(SIZES[shape]), String(SAMPLES)], { stdio: ['ignore', 'ignore', 'inherit'] })
  writeFileSync(join(folder, `${name}.webp`), await new globalThis.Bun.Image(readFileSync(png)).webp({ quality: QUALITY }).bytes())
}

if (import.meta.main) {
  const [python, ...names] = process.argv.slice(2)
  const wanted = PICTURES.filter(({ name }) => !names.length || names.includes(name))
  if (!python || !wanted.length || !globalThis.Bun) {
    console.error(`Usage: bun app/scripts/hub-pictures.mjs <python that has hub-pictures.requirements.txt> [${PICTURES[0].name} …]`)
    process.exit(2)
  }
  const dir = mkdtempSync(join(tmpdir(), 'legan-hub-pictures-'))
  try {
    for (const picture of wanted) await draw(python, picture, dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
