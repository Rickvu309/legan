import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LICENCES } from '../../app/scripts/licences.mjs'
import { icons } from '../../app/src/design-system/icons/icons.ts'
import { vesselRing, vesselBody } from '../../app/src/design-system/foundations/brand.ts'

export const site = join(dirname(fileURLToPath(import.meta.url)), '..')
export const appDir = join(site, '../app')
export const src = join(site, 'src')
const system = join(appDir, 'src/design-system')

export const hashOf = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 10)

const tokensCss = readFileSync(join(system, 'tokens/tokens.css'), 'utf8')
const roots = tokensCss.match(/:root\s*\{[^}]*\}/g)
if (!roots || roots.length < 3) throw new Error('Missing design system tokens or sizing rules')
const tokens = [...roots, readFileSync(join(system, 'tokens/brand.css'), 'utf8')].join('\n')

const readFont = file => {
  const bytes = readFileSync(file)
  const name = `InterVariable.${hashOf(bytes)}.woff2`
  return { bytes, name, url: '/fonts/' + name }
}
export const appFont = readFont(join(system, 'fonts/InterVariable.woff2'))
export const landingFont = readFont(join(src, 'fonts/InterVariable-landing.woff2'))

export const readImages = (names, folder = src) => names.map(name => {
  const bytes = readFileSync(join(folder, name))
  return { name, hashed: name.replace(/\.webp$/, `.${hashOf(bytes)}.webp`), bytes }
})
const rewriteImages = (text, images) => images.reduce(
  (acc, { name, hashed }) => acc.replaceAll(`/${name}`, `/${hashed}`),
  text,
)

export const buildCss = ({ font, display = 'swap', styles = [], images = [] }) =>
  rewriteImages([tokens, ...['base.css', ...styles].map(name => readFileSync(join(src, name), 'utf8'))].join('\n'), images)
    .replaceAll('{{font}}', font.url)
    .replaceAll('{{display}}', display)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\n\s*\n/g, '\n')

const vessel = (fill = 'currentColor') =>
  `<path fill="${fill}" fill-rule="evenodd" d="${vesselRing}"/><path fill="${fill}" d="${vesselBody}"/>`

const mark = (cls = 'mark') =>
  `<svg class="${cls}" viewBox="0 0 48 48" aria-hidden="true" focusable="false">${vessel()}</svg>`

const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">${vessel('#0E4A2E')}</svg>`

export function buildPage(name, { css, font, images = [], values = {} }) {
  const given = { ...values, css, font: font.url }
  const html = readFileSync(join(src, name), 'utf8')
    .replace(/\{\{> (\w+)\}\}/g, (_, partial) => readFileSync(join(src, 'partials', partial + '.html'), 'utf8'))
    .replace(/\{\{icon:(\w+)\}\}/g, (_, icon) => icons[icon].replace('<svg ', '<svg class="ds-icon" aria-hidden="true" '))
    .replace(/\{\{mark(?::([\w-]+))?\}\}/g, (_, cls) => mark(cls))
    .replace(/\{\{([^}]*)\}\}/g, (placeholder, key) => {
      if (!Object.hasOwn(given, key)) throw new Error('Unfilled placeholder ' + placeholder)
      return given[key]
    })
  return rewriteImages(html, images)
}

export const escape = text => text.replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char])

export const legalLinks = ({ legal }, origin = '') =>
  [...(legal ? [['Privacy', '/privacy'], ['Terms', '/terms']] : []), ['Licences', `/assets/app/${LICENCES}`]]
    .map(([name, path]) => `<a href="${origin}${path}">${name}</a>\n      `).join('')

export const sitemap = (origin, paths) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map(path => `  <url>\n    <loc>${origin}${path}</loc>\n  </url>`).join('\n')}
</urlset>
`

export function openDist(name) {
  const dist = join(site, name)
  const git = (...args) => spawnSync('git', args, { cwd: site, encoding: 'utf8' })
  const head = git('rev-parse', 'HEAD')
  const commit = head.status === 0 ? head.stdout.trim() : null
  const dirty = git('status', '--porcelain', '--untracked-files=no').stdout?.trim() !== ''
  rmSync(dist, { recursive: true, force: true })
  mkdirSync(join(dist, 'fonts'), { recursive: true })
  writeFileSync(join(dist, 'version.json'), JSON.stringify({ commit, dirty }) + '\n')
  return dist
}

export function writeShared(dist, { fonts, immutable = [] }) {
  for (const { name, bytes } of fonts) writeFileSync(join(dist, 'fonts', name), bytes)
  copyFileSync(join(system, 'fonts/Inter-OFL.txt'), join(dist, 'fonts/Inter-OFL.txt'))
  writeFileSync(join(dist, 'favicon.svg'), favicon)
  writeFileSync(join(dist, '_headers'), `${[...fonts.map(({ url }) => url), ...immutable].map(path => `${path}\n  Cache-Control: public, max-age=31536000, immutable`).join('\n')}
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
`)
}
