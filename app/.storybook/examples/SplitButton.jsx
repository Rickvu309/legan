import { useState } from 'react'
import { SplitButton, Text } from '../../src/design-system'

export default function SendUpdate() {
  const [delivery, setDelivery] = useState('')
  if (delivery) return <Text role="status">{delivery}</Text>
  return (
    <SplitButton variant="secondary" icon="send" onClick={() => setDelivery('Update sent')}
      menuLabel="Schedule delivery" menuItems={[
        { id: 'morning', label: 'Tomorrow at 9 AM', onSelect: () => setDelivery('Scheduled for tomorrow at 9 AM') },
        { id: 'monday', label: 'Monday at 9 AM', onSelect: () => setDelivery('Scheduled for Monday at 9 AM') },
      ]}>
      Send update
    </SplitButton>
  )
}
