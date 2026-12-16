import { useSyncExternalStore } from 'react'
import { DocsContainer } from '@storybook/addon-docs/blocks'
import { create } from 'storybook/theming'
import settings from 'virtual:legan-themes'
import { addons } from 'storybook/preview-api'
import { CURRENT_STORY_WAS_SET, GLOBALS_UPDATED, SET_GLOBALS } from 'storybook/internal/core-events'
import './preview.css'
import { DesignSystemProvider, OverlayHost } from '../src/design-system'
import { PartDocs } from './PartDocs.jsx'
import { seed } from '../src/data/seed.js'

const demo = seed()
const themes = { light: create(settings.light), dark: create(settings.dark) }

// Use Storybook's embed mode for browsing. A play test should never type into
// a field or submit a form while someone is trying the component. Workflows
// intentionally demonstrate a sequence. Direct test runs use the full player.
if (window.frameElement?.id === 'storybook-preview-iframe') {
  const channel = addons.getChannel()
  function setPlayback({ storyId, viewMode }) {
    const url = new URL(location.href)
    const manual = viewMode === 'story' && !storyId.startsWith('pages-workflows--')
    if (manual === (url.searchParams.get('embed') === 'true')) return
    if (manual) url.searchParams.set('embed', 'true')
    else url.searchParams.delete('embed')
    history.replaceState(history.state, '', url)
  }
  channel.on(CURRENT_STORY_WAS_SET, setPlayback)
  import.meta.hot?.dispose(() => channel.off(CURRENT_STORY_WAS_SET, setPlayback))
}

// MDX pages have no story decorator. Use the same toolbar value and provider in both renderers.
function LeganDocs({ context, children }) {
  const { channel } = context
  const theme = useSyncExternalStore(
    listener => {
      channel.on(GLOBALS_UPDATED, listener)
      return () => channel.off(GLOBALS_UPDATED, listener)
    },
    () => channel.last(GLOBALS_UPDATED)?.[0]?.globals?.theme || channel.last(SET_GLOBALS)?.[0]?.globals?.theme || 'light',
  )
  return (
    <DocsContainer context={context} theme={themes[theme]}>
      <DesignSystemProvider people={demo.people} agent={demo.agent} labels={demo.labels} theme={theme}>
        <OverlayHost>{children}</OverlayHost>
      </DesignSystemProvider>
    </DocsContainer>
  )
}

export default {
  globalTypes: {
    theme: {
      name: 'Theme',
      description: 'Legan color theme',
      toolbar: {
        icon: 'mirror',
        items: [
          { value: 'light', title: 'Light' },
          { value: 'dark', title: 'Dark' },
        ],
        dynamicTitle: true,
      },
    },
  },
  // DesignSystemProvider supplies demo people/labels & theme; OverlayHost mounts portals (menus, dialogs, toasts, tooltips)
  decorators: [
    (Story, ctx) => {
      const theme = ctx.globals.theme || 'light'
      return (
        <DesignSystemProvider people={demo.people} agent={demo.agent} labels={demo.labels} theme={theme}>
          {ctx.title.startsWith('Pages/') || ctx.title.startsWith('Checks/')
            ? <Story />
            : <OverlayHost><Story /></OverlayHost>}
        </DesignSystemProvider>
      )
    },
  ],
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    docs: { container: LeganDocs, page: PartDocs },
    controls: { expanded: true },
    backgrounds: {
      options: {
        panel: { name: 'Panel', value: 'var(--panel)' },
        shell: { name: 'Shell', value: 'var(--shell)' },
        raised: { name: 'Raised', value: 'var(--raised)' },
      },
    },
    options: {
      storySort: {
        order: [
          'Introduction', ['Overview', 'Composition', 'Atomic architecture', 'Domain model', 'Harness and parity'],
          'Foundations', ['Color', 'Typography', 'Layout', 'Radius and elevation', 'Motion', 'Motion lab', 'Icons'],
          'Atoms', ['Primitives', 'Actions', 'Forms', 'Data display', 'Feedback', 'Brand'],
          'Molecules', ['Actions', 'Forms', 'Navigation', 'Data display', 'Feedback', 'Disclosure', 'Layout', 'Overlays'],
          'Organisms', ['Forms', 'Layout', 'Overlays'],
          'Templates',
          'Pages', [
            'Workspace', 'Issues', 'Documents', 'Projects', 'People and teams', 'Views',
            'Inbox', 'Work', 'Reviews', 'Search', 'Settings', 'Access', 'Features', 'Workflows',
          ],
        ],
      },
    },
  },
  initialGlobals: { theme: 'light', backgrounds: { value: 'panel' } },
}
