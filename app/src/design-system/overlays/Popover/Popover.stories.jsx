import { Popover, usePopover } from './Popover.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'

function Demo({ align, side }) {
  const p = usePopover()
  return (
    <>
      <Button ref={p.ref} aria-expanded={p.open} onClick={p.toggle}>Open popover</Button>
      {p.open && <Popover anchor={p.anchor} onClose={p.close} align={align} side={side} width={240}><div style={{ padding: '8px 14px', fontWeight: 400, color: 'var(--muted)' }}>Anchored to its trigger with a 4px gap. Click outside or press Esc to close.</div></Popover>}
    </>
  )
}

export default {
  title: 'Molecules/Overlays/Popover',
  id: 'overlays-popover',
  component: Popover,
  args: { align: 'start', side: 'bottom' },
  argTypes: { align: { control: 'inline-radio', options: ['start', 'end'] }, side: { control: 'inline-radio', options: ['bottom', 'top', 'right'] } },
  render: args => <Demo {...args} />,
  decorators: [Story => <div style={{ minHeight: 220, padding: 80 }}><Story /></div>],
}

export const Playground = {}
