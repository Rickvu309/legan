import { addons } from 'storybook/manager-api'
import { GLOBALS_UPDATED, SET_GLOBALS } from 'storybook/internal/core-events'
import { create } from 'storybook/theming'

const settings = JSON.parse(document.getElementById('legan-themes').textContent)
const themes = { light: create(settings.light), dark: create(settings.dark) }
const globals = new URLSearchParams(location.search).get('globals') || ''
const initial = globals.split(';').includes('theme:dark') ? 'dark' : 'light'

document.documentElement.dataset.leganTheme = initial
addons.setConfig({ theme: themes[initial] })
addons.register('legan/theme', api => {
  function sync({ globals }) {
    if (!themes[globals?.theme]) return
    document.documentElement.dataset.leganTheme = globals.theme
    api.setOptions({ theme: themes[globals.theme] })
  }
  api.on(SET_GLOBALS, sync)
  api.on(GLOBALS_UPDATED, sync)
})
