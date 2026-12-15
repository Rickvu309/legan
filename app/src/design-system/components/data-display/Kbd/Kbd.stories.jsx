import { Kbd } from './Kbd.jsx'

const Row = ({ children }) => <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>{children}</div>

export default {
  title: 'Components/Data display/Shortcut',
  component: Kbd,
  args: { children: 'K' },
  argTypes: { tone: { control: 'inline-radio', options: ['', 'plain', 'on-accent'] } },
}

export const Playground = {}
export const Shortcuts = { render: () => <Row><Kbd>⌘</Kbd><Kbd>K</Kbd><span style={{ width: 12 }} /><Kbd>G</Kbd><Kbd>I</Kbd><span style={{ width: 12 }} /><Kbd kind="plain">Esc</Kbd></Row> }
