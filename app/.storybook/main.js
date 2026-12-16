import { readFileSync } from 'node:fs'
import { partCatalog, storyThemes, managerTokens } from './partCatalog.mjs'

// The manager and the story iframe share a cache entry, but each needs the face.
const withFonts = head => head + `
  <link rel="preload" href="./fonts/InterVariable.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="./fonts/inter.css">`

// Storybook for the Legan design system. Stories live next to each part: src/design-system/**/<Name>.stories.jsx
export default {
  stories: [
    '../src/**/*.mdx', '../src/**/*.stories.@(js|jsx)',
    // Test-only routes exercise mutations and auth without adding QA pages to the published catalog.
    ...(process.env.LEGAN_CHECK_FLOWS ? ['../scripts/flows/*.stories.jsx'] : []),
  ],
  addons: ['@storybook/addon-docs', '@storybook/addon-a11y'],
  framework: { name: '@storybook/react-vite', options: {} },
  staticDirs: [{ from: '../src/design-system/fonts', to: '/fonts' }],
  previewHead: withFonts,
  // Storybook builds the manager separately from the Vite preview.
  managerHead(head) {
    const json = JSON.stringify(storyThemes()).replaceAll('<', '\\u003c')
    const css = readFileSync(new URL('./manager.css', import.meta.url), 'utf8')
    return withFonts(head) + `<style>${managerTokens()}${css}</style><script type="application/json" id="legan-themes">${json}</script>`
  },
  core: { disableTelemetry: true, disableWhatsNewNotifications: true },
  features: { sidebarOnboardingChecklist: false },
  // the app build packs everything into one HTML file; Storybook needs normal chunks, so drop that plugin here.
  // Stories use the preview engine, never the local worker that runs Claude Code.
  async viteFinal(config) {
    config.plugins = (config.plugins || []).flat().filter(p => !(p && ['vite:singlefile', 'legan-worker'].includes(p.name)))
    config.plugins.push(partCatalog())
    config.server = { ...config.server, strictPort: false }
    return config
  },
}
