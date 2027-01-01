import type { OtherChats } from '../../../../shared/index.ts'
import { setComputer } from '../../lib/agent/computer.ts'
import { useStore } from '../../lib/store.ts'
import { useSubagentsHere } from '../../lib/subagents/subagents.ts'
import { Select, SettingsCard, SettingsRow, SettingsSection } from '../../design-system/index.ts'
import { fieldPick } from './computers.tsx'

type Choice = 'any' | OtherChats

const CHOICES: { value: Choice; label: string }[] = [{ value: 'any', label: 'Any of my chats' }, { value: 'ask', label: 'Ask me first' }, { value: 'named', label: 'Only chats I name' }]

const WHAT: Record<Choice, string> = {
  any: 'An agent looks in your other chats when your request needs them. What it reads goes to the company of its AI.',
  ask: 'Legan asks you before an agent reads another chat, writes to it or gives it work. Until you say yes, it sees only titles and times. Chats you name with @ and the agent’s own sub-agents need no question.',
  named: 'An agent gets only the chats that you name with @ in your message, and the sub-agents it started.',
}

const choiceOf = (stored: string | undefined): Choice => (stored === undefined ? 'any' : stored === 'ask' ? 'ask' : 'named')

export function OtherChatsSetting() {
  const here = useSubagentsHere()
  const chosen = useStore(s => choiceOf(s.computer.otherChats))
  if (!here) return null
  return (
    <SettingsSection className="s-section" title="Your other chats">
      <SettingsCard flush>
        <SettingsRow label="Chats that agents may find and read" description={WHAT[chosen]}>
          <Select {...fieldPick} value={chosen} ariaLabel="Chats that agents may find and read" width={200} options={CHOICES}
            onChange={value => setComputer({ otherChats: value === 'any' ? undefined : value as OtherChats })} />
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}
