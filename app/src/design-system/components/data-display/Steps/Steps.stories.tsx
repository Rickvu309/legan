import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import { Step, Steps } from './Steps.tsx'

const dark = { globals: { theme: 'dark' } }

const STEPS = [
  { title: 'Connect your computer', body: 'Install the runner and sign in. Legan lists the computer under **Settings**, then **Computers**.' },
  { title: 'Send your first request', body: 'Write what you need in the app, by email or on Telegram. Attach the files Legan should read.' },
  { title: 'Review the draft', body: 'Open the document Legan wrote, edit it, and export it to Word or PowerPoint.' },
]

const meta = {
  title: 'Molecules/Data display/Steps',
  id: 'components-data-display-steps',
  component: Step,
  args: { title: 'Connect your computer', level: 3, children: 'Install the runner and sign in.' },
  argTypes: {
    title: { control: 'text', description: 'The step as a short heading.' },
    level: { control: 'inline-radio', options: [2, 3, 4], description: 'Heading level of the title. Use 3 under a ## section.' },
    children: { control: 'text', description: 'What to do in this step.' },
    className: { table: { disable: true } },
  },
  render: args => (
    <Steps>
      <Step {...args} />
      {STEPS.slice(1).map(s => <Step key={s.title} title={s.title}>{s.body}</Step>)}
    </Steps>
  ),
  decorators: [Story => <div style={{ width: 'min(640px, 100%)' }}><Story /></div>],
} satisfies Meta<typeof Step>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

const StartHere = () => (
  <Steps>
    {STEPS.map(s => <Step key={s.title} title={s.title}><p>{s.body.split('**').map((part, i) => i % 2 ? <strong key={i}>{part}</strong> : part)}</p></Step>)}
  </Steps>
)

export const Light: Story = {
  render: () => <StartHere />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('list')).toBeInTheDocument()
    await expect(c.getAllByRole('listitem')).toHaveLength(3)
    await expect(c.getByRole('heading', { level: 3, name: 'Review the draft' })).toBeInTheDocument()
  },
}

export const Dark: Story = { ...dark, render: () => <StartHere /> }

export const TitlesOnly: Story = {
  render: () => <Steps>{STEPS.map(s => <Step key={s.title} title={s.title} />)}</Steps>,
}
