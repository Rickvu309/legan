import '../ref/fonts.css'
import '../src/design-system'
import './preview.css'
import { OverlayHost } from '../src/design-system'

export default {
  // menus, dialogs, toasts and tooltips mount through the overlay host
  decorators: [Story => <OverlayHost><Story /></OverlayHost>],
  tags: ['autodocs'],
  parameters: {
    layout: 'centered',
    controls: { expanded: true, matchers: { color: /(background|color)$/i } },
    backgrounds: {
      options: {
        panel: { name: 'Panel', value: '#F9F9FA' },
        shell: { name: 'Shell', value: '#EFEFF0' },
        raised: { name: 'Raised', value: '#FFFFFF' },
      },
    },
    options: {
      storySort: {
        order: [
          'Introduction', ['Introduction', 'Domain model', 'Harness and parity'],
          'Foundations', ['Color', 'Typography', 'Layout', 'Radius and elevation', 'Motion', 'Motion lab', 'Icons'],
          'Components', ['Actions', 'Forms', 'Navigation', 'Data display', 'Feedback', 'Disclosure', 'Brand'],
          'Layout',
          'Overlays',
          'Pages',
        ],
      },
    },
  },
  initialGlobals: { backgrounds: { value: 'panel' } },
}
