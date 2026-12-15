import { useId, useState } from 'react'
import { SettingsCard, SettingsRow, SettingsSection, Toggle } from '../../src/design-system'

export default function DigestPreference() {
  const [enabled, setEnabled] = useState(true)
  const id = useId()
  return (
    <SettingsSection title="Email notifications">
      <SettingsCard>
        <SettingsRow label="Weekly digest" htmlFor={id}
          description="Send a summary of project updates every Monday."
          control={<Toggle id={id} label="Weekly digest" checked={enabled} onChange={setEnabled} />} />
      </SettingsCard>
    </SettingsSection>
  )
}
