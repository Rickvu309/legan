// Storybook for the Legan design system. Stories live next to each part: src/design-system/**/<Name>.stories.jsx
export default {
  stories: ['../src/**/*.mdx', '../src/**/*.stories.@(js|jsx)'],
  addons: ['@storybook/addon-docs', '@storybook/addon-a11y'],
  framework: { name: '@storybook/react-vite', options: {} },
  staticDirs: [],
  core: { disableTelemetry: true, disableWhatsNewNotifications: true },
  features: { sidebarOnboardingChecklist: false },
  // the app build packs everything into one HTML file; Storybook needs normal chunks, so drop that plugin here
  async viteFinal(config) {
    config.plugins = (config.plugins || []).flat().filter(p => !(p && p.name === 'vite:singlefile'))
    config.server = { ...config.server, strictPort: false }
    return config
  },
}
