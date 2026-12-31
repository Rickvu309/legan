import { setComputer } from '../../lib/agent/computer.ts'
import { useStore } from '../../lib/store.ts'
import { useSubagentsHere } from '../../lib/subagents/subagents.ts'
import { Select, SettingsCard, SettingsRow, SettingsSection } from '../../design-system/index.ts'
import { fieldPick } from './computers.tsx'

const CHOICES = [{ value: 'any', label: 'Any of my chats' }, { value: 'named', label: 'Only chats I name' }]

const WHAT = {
  any: 'An agent looks in your other chats when your request needs them. What it reads goes to the company of its AI.',
  named: 'An agent gets only the chats that you name with @ in your message, and the sub-agents it started.',
}

export function OtherChatsSetting() {
  const here = useSubagentsHere()
  const chosen = useStore(s => (s.computer.otherChats === undefined ? 'any' : 'named'))
  if (!here) return null
  return (
    <SettingsSection className="s-section" title="Your other chats">
      <SettingsCard flush>
        <SettingsRow label="Chats that agents may find and read" description={WHAT[chosen]}>
          <Select {...fieldPick} value={chosen} ariaLabel="Chats that agents may find and read" width={200} options={CHOICES}
            onChange={value => setComputer({ otherChats: value === 'any' ? undefined : 'named' })} />
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}
