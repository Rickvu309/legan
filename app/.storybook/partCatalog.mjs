import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { toId } from 'storybook/internal/csf'
import { getStorySortParameter, loadCsf } from 'storybook/internal/csf-tools'
import { attachExamples, checkLayers, partDirectories } from '../scripts/atomic-design.mjs'
import { vesselRing, vesselBody } from '../src/design-system/foundations/brand.js'
import { readThemes } from '../scripts/token-contract.mjs'

// Pass plain metadata to the preview. All parsing stays in Node.
const id = 'virtual:legan-parts'
const themeId = 'virtual:legan-themes'
const ds = fileURLToPath(new URL('../src/design-system', import.meta.url))
const pages = fileURLToPath(new URL('../src/pages', import.meta.url))

const exampleDir = fileURLToPath(new URL('./examples', import.meta.url))
const tokensFile = join(ds, 'tokens', 'tokens.css')

// Storybook puts brandImage in an <img>, which cannot reach the page's web fonts,
// so the wordmark would fall back to a system face. With brandImage null it renders
// brandTitle as HTML in the manager document, where Inter Variable is loaded.
function brand(colors, font) {
  const mark = `<svg width="24" height="24" viewBox="0 0 48 48" aria-hidden="true" focusable="false"
    style="display:block;flex:none" fill="${colors.get('--ink')}">
    <path fill-rule="evenodd" d="${vesselRing}"/><path d="${vesselBody}"/></svg>`
  const hidden = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap'
  return `<span style='display:inline-flex;align-items:center;gap:7px;position:relative;
    font:600 15px/24px ${font};letter-spacing:normal;color:${colors.get('--heading')}'>${mark}
    <span data-legan-wordmark>Legan</span><span style="${hidden}"> design system</span></span>`.replace(/\n\s*/g, ' ')
}

export function managerTokens() {
  const { roles, shared } = readThemes(readFileSync(tokensFile, 'utf8'))
  const names = ['--shell', '--heading', '--body', '--muted', '--current', '--hover-row', '--hover-control', '--accent']
  return Object.entries(roles).map(([theme, colors]) => {
    const selector = theme === 'light' ? ':root' : ':root[data-legan-theme=dark]'
    return selector + '{--r-item:' + shared.get('--r-item') + ';' + names.map(name => name + ':' + colors.get(name)).join(';') + '}'
  }).join('\n')
}

export function storyThemes() {
  const { roles, shared } = readThemes(readFileSync(tokensFile, 'utf8'))
  return Object.fromEntries(Object.entries(roles).map(([base, colors]) => [base, {
    base, brandTitle: brand(colors, shared.get('--font-sans')), brandImage: null, brandTarget: '_self',
    fontBase: shared.get('--font-sans'), fontCode: shared.get('--font-mono'),
    colorPrimary: colors.get('--body'), colorSecondary: colors.get('--muted'),
    appBg: colors.get('--shell'), appContentBg: colors.get('--raised'), appPreviewBg: colors.get('--panel'),
    appBorderColor: colors.get('--rule'), barBg: colors.get('--raised'),
    barSelectedColor: colors.get('--heading'), barTextColor: colors.get('--muted'),
    textColor: colors.get('--heading'), textMutedColor: colors.get('--muted'),
    inputBg: colors.get('--raised'), inputBorder: colors.get('--field'), inputTextColor: colors.get('--body'),
    appBorderRadius: parseInt(shared.get('--r-card'), 10), inputBorderRadius: parseInt(shared.get('--r-item'), 10),
  }]))
}

// Storybook and local tools read the same exports, dependency graph and examples.
export function readParts(watch = () => {}) {
  const files = readdirSync(ds, { recursive: true, withFileTypes: true })
    .filter(f => f.isFile()).map(f => join(f.parentPath, f.name))
  for (const file of files) if (/\.jsx?$/.test(file)) watch(file)
  const catalog = checkLayers({
    ds, files, parts: [...partDirectories(ds), join(ds, 'icons')],
    read: f => readFileSync(f, 'utf8'),
    report(file, line, message) { throw new Error(`${relative(ds, file)}:${line} ${message}`) },
  })
  const examples = new Map()
  for (const file of readdirSync(exampleDir).filter(name => name.endsWith('.jsx'))) {
    const path = join(exampleDir, file)
    watch(path)
    examples.set(file, readFileSync(path, 'utf8'))
  }
  attachExamples(catalog, examples)
  for (const [title, meta] of Object.entries(catalog)) meta.id = toId(meta.id || title, 'docs')
  return catalog
}

// Read the public page index from CSF, without loading the app into Overview.
// The same section order, titles and links drive both ways into a screen.
export function readPageSections(watch = () => {}) {
  const preview = fileURLToPath(new URL('./preview.jsx', import.meta.url))
  watch(preview)
  const { order } = getStorySortParameter(readFileSync(preview, 'utf8'))
  const ids = new Set()
  const groups = new Map(order[order.indexOf('Pages') + 1].map(name => [name, []]))
  for (const file of readdirSync(pages, { recursive: true }).sort()) {
    if (!/\.stories\.jsx?$/.test(file)) continue
    const fileName = join(pages, file)
    watch(fileName)
    const csf = loadCsf(readFileSync(fileName, 'utf8'), { fileName, makeTitle: title => title }).parse()
    const [root, group] = csf.meta.title.split('/')
    if (root !== 'Pages') continue
    if (!groups.has(group)) groups.set(group, [])
    const manifest = join(dirname(fileName), 'feature.json')
    let feature
    if (group === 'Features' && existsSync(manifest)) {
      watch(manifest)
      feature = JSON.parse(readFileSync(manifest, 'utf8'))
    }
    for (const { id, name } of csf.stories) {
      if (ids.has(id)) throw new Error('Duplicate page id ' + id + ' in ' + file)
      ids.add(id)
      groups.get(group).push(feature
        ? { id, name: name === 'Page' ? feature.label : feature.label + ' (' + name + ')', icon: feature.icon, slug: feature.key }
        : { id, name, slug: id.split('--')[1] })
    }
  }
  return [...groups].filter(([, items]) => items.length).map(([label, items]) => ({ label, items }))
}

export function partCatalog() {
  return {
    name: 'legan-part-catalog',
    resolveId(name) {
      if (name === id || name === themeId) return '\0' + name
    },
    load(name) {
      if (name === '\0' + themeId) {
        this.addWatchFile(tokensFile)
        return 'export default ' + JSON.stringify(storyThemes())
      }
      if (name !== '\0' + id) return
      const watch = path => this.addWatchFile(path)
      return 'export const pageSections = ' + JSON.stringify(readPageSections(watch))
        + '\nexport default ' + JSON.stringify(readParts(watch))
    },
  }
}
