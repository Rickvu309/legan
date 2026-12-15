export default {
  title: 'Components/Forms/Input',
  parameters: { docs: { description: { component: 'Plain elements with classes: input, input lg, input pill, input error; textarea.' } } },
  argTypes: { variant: { control: 'inline-radio', options: ['', 'lg', 'pill', 'error'] }, placeholder: { control: 'text' } },
  args: { variant: '', placeholder: 'Issue title' },
  render: ({ variant, placeholder }) => <div style={{ width: 320 }}><input className={'input ' + variant} placeholder={placeholder} /></div>,
}

export const Playground = {}
export const Large = { args: { variant: 'lg' } }
export const Pill = { args: { variant: 'pill', placeholder: 'Find people…' } }
export const Error = { args: { variant: 'error', placeholder: 'lan@' } }
