import { addons } from 'storybook/manager-api'
import { CURRENT_STORY_WAS_SET, GLOBALS_UPDATED, SET_GLOBALS } from 'storybook/internal/core-events'
import { create } from 'storybook/theming'

if (!window.requestIdleCallback) {
  window.requestIdleCallback = (callback, options) => window.setTimeout(
    () => callback({ didTimeout: true, timeRemaining: () => 0 }),
    Math.min(options?.timeout ?? 100, 100),
  )
  window.cancelIdleCallback = id => window.clearTimeout(id)
}

const settings = JSON.parse(document.getElementById('legan-themes').textContent)
const themes = { light: create(settings.light), dark: create(settings.dark) }
const globals = new URLSearchParams(location.search).get('globals') || ''
const initial = globals.split(';').includes('theme:dark') ? 'dark' : 'light'

document.documentElement.dataset.leganTheme = initial
addons.setConfig({ theme: themes[initial] })

addons.register('legan/page-layout', api => {
  let previous
  api.on(CURRENT_STORY_WAS_SET, ({ storyId }) => {
    const page = storyId?.startsWith('pages-') || storyId?.startsWith('introduction-composition--')
    if (page && previous === undefined) {
      previous = api.getIsPanelShown()
      if (previous) api.togglePanel(false)
    } else if (!page && previous !== undefined) {
      if (previous !== api.getIsPanelShown()) api.togglePanel(previous)
      previous = undefined
    }
  })
})

addons.register('legan/theme', api => {
  function sync({ globals }) {
    if (!themes[globals?.theme]) return
    document.documentElement.dataset.leganTheme = globals.theme
    api.setOptions({ theme: themes[globals.theme] })
  }
  api.on(SET_GLOBALS, sync)
  api.on(GLOBALS_UPDATED, sync)
})
