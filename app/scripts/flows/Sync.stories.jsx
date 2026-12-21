import { expect, waitFor } from 'storybook/test'
import { update } from '../../src/lib/store.ts'
import { page } from '../../src/pages/StoryPage.tsx'

export default { title: 'Checks/Sync', tags: ['!autodocs'], parameters: { layout: 'fullscreen' } }

const sync = () => document.documentElement.dataset.sync
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

export const PausedAfterTwoSeconds = {
  ...page('/workbench'),
  play: async () => {
    await expect(sync()).toBeUndefined()
    update({ remote: { status: 'connecting' } })
    await sleep(1900)
    await expect(sync()).toBeUndefined()
    await waitFor(() => expect(sync()).toBe('paused'), { timeout: 1500 })
    update({ remote: { status: 'live' } })
    await waitFor(() => expect(sync()).toBeUndefined(), { timeout: 1500 })
  },
}

export const ShortBlipShowsNothing = {
  ...page('/workbench'),
  play: async () => {
    update({ remote: { status: 'connecting' } })
    await sleep(1200)
    update({ remote: { status: 'live' } })
    await sleep(1500)
    await expect(sync()).toBeUndefined()
  },
}
