import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { toId } from 'storybook/internal/csf'
import { attachExamples, checkLayers, partDirectories } from '../scripts/atomic-design.mjs'
import { vesselRing, vesselBody } from '../src/design-system/foundations/brand.js'
import { readThemes } from '../scripts/token-contract.mjs'

// Pass plain metadata to the preview. All parsing stays in Node.
const id = 'virtual:legan-parts'
const themeId = 'virtual:legan-themes'
const ds = fileURLToPath(new URL('../src/design-system', import.meta.url))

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
      const files = readdirSync(ds, { recursive: true, withFileTypes: true })
        .filter(f => f.isFile()).map(f => join(f.parentPath, f.name))
      for (const file of files) if (/\.jsx?$/.test(file)) this.addWatchFile(file)
      const catalog = checkLayers({
        ds, files, parts: [...partDirectories(ds), join(ds, 'icons')],
        read: f => readFileSync(f, 'utf8'),
        report: (file, line, message) => this.error(`${relative(ds, file)}:${line} ${message}`),
      })
      const examples = new Map()
      for (const file of readdirSync(exampleDir).filter(name => name.endsWith('.jsx'))) {
        const path = join(exampleDir, file)
        this.addWatchFile(path)
        examples.set(file, readFileSync(path, 'utf8'))
      }
      attachExamples(catalog, examples)
      for (const [title, meta] of Object.entries(catalog)) meta.id = toId(meta.id || title, 'docs')
      return 'export default ' + JSON.stringify(catalog)
    },
  }
}
