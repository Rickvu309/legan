import '../ref/fonts.css'
import '../src/design-system'
import './preview.css'
import { DesignSystemProvider, OverlayHost } from '../src/design-system'
import { seed } from '../src/data/seed.js'

const demo = seed()

export default {
  globalTypes: {
    theme: {
      name: 'Theme',
      description: 'Light or dark Linear theme',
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
          <OverlayHost><Story /></OverlayHost>
        </DesignSystemProvider>
      )
    },
  ],
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    controls: { expanded: true, matchers: { color: /(background|color)$/i } },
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
          'Introduction', ['Overview', 'Atomic architecture', 'Domain model', 'Harness and parity'],
          'Foundations', ['Color', 'Typography', 'Layout', 'Radius and elevation', 'Motion', 'Motion lab', 'Icons'],
          'Components', ['Primitives', 'Actions', 'Forms', 'Navigation', 'Data display', 'Feedback', 'Disclosure', 'Brand'],
          'Layout',
          'Overlays',
          'Pages',
        ],
      },
    },
  },
  initialGlobals: { theme: 'light', backgrounds: { value: 'panel' } },
}
