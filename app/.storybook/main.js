import { readFileSync } from 'node:fs'
import { descriptionTag, storybookIdentity } from './identity.mjs'
import { partCatalog, storyThemes, managerTokens } from './partCatalog.mjs'

const withHead = head => head + `
  <link rel="icon" type="image/svg+xml" href="./favicon.svg">
  <link rel="preload" href="./fonts/InterVariable-primary.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="./fonts/inter.css">`

export default {
  stories: [
    '../src/**/*.mdx', '../src/**/*.stories.@(ts|tsx)',
    ...(process.env.LEGAN_CHECK_FLOWS ? ['../scripts/flows/*.stories.jsx'] : []),
  ],
  addons: ['@storybook/addon-docs', '@storybook/addon-a11y'],
  framework: { name: '@storybook/react-vite', options: {} },
  staticDirs: ['../public', './published', { from: '../src/design-system/fonts', to: '/fonts' }],
  previewHead: withHead,
  managerHead(head) {
    const json = JSON.stringify(storyThemes()).replaceAll('<', '\\u003c')
    const css = readFileSync(new URL('./manager.css', import.meta.url), 'utf8')
    return withHead(head) + `${descriptionTag}<style>${managerTokens()}${css}</style><script type="application/json" id="legan-themes">${json}</script>`
  },
  core: { disableTelemetry: true, disableWhatsNewNotifications: true },
  features: { sidebarOnboardingChecklist: false },
  async viteFinal(config) {
    config.plugins = (config.plugins || []).flat().filter(p => !(p && ['vite:singlefile', 'legan-worker'].includes(p.name)))
    config.plugins.push(partCatalog(), storybookIdentity())
    config.server = { ...config.server, strictPort: false }
    return config
  },
}
