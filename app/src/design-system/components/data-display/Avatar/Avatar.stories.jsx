import { Avatar, AvatarStack, WorkspaceAvatar } from './Avatar.jsx'

const Row = ({ children }) => <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>{children}</div>

export default {
  title: 'Components/Data display/Avatar',
  component: Avatar,
  args: { id: 'mv', size: 24 },
  argTypes: { id: { control: 'inline-radio', options: ['mv', 'ln', 'hp', 'tn', 'legan'] }, size: { control: { type: 'range', min: 16, max: 48, step: 2 } } },
  parameters: { docs: { description: { component: 'People come from the app store (demo data). Pass person to render without it. id="legan" shows the Legan mark.' } } },
}

export const Playground = {}
export const People = { render: () => <Row><Avatar id="mv" size={24} /><Avatar id="ln" size={24} /><Avatar id="hp" size={24} /><Avatar id="tn" size={24} /><Avatar id="legan" size={24} /></Row> }
export const Stack = { render: () => <AvatarStack ids={['mv', 'ln', 'hp', 'tn']} size={20} /> }
export const Workspace = { render: () => <Row><WorkspaceAvatar size={24} /><WorkspaceAvatar size={32} label="TA" /></Row> }
