import { useEffect, useState } from 'react'
import type { BotFact } from '../../../../shared/index.ts'
import { Button, IconButton, SettingsCard, SettingsRow, SettingsSection, Text } from '../../design-system/index.ts'
import type { Source } from './conversation.ts'
import { removeFact } from './removing.tsx'
import { dayOf } from './words.ts'

const FIRST = 5

export function Facts({ source, said, on }: { source: Source; said: string; on: boolean }) {
  const [facts, setFacts] = useState<BotFact[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  const [all, setAll] = useState(false)
  useEffect(() => {
    let current = true
    source.facts().then(read => {
      if (!current) return
      setFacts(read.toReversed())
      setFailed(false)
    }, () => { if (current) setFailed(true) })
    return () => { current = false }
  }, [source, said, tries])
  if (!facts && !failed || !on && !facts?.length) return null
  return (
    <SettingsSection title="What I remember">
      <SettingsCard>
        {!facts ? <SettingsRow label="Couldn’t load this list"><Button size="sm" onClick={() => setTries(tries + 1)}>Try again</Button></SettingsRow>
          : !facts.length ? <Text as="p" className="bot-no-facts" tone="muted">Nothing yet. Start a message with “Remember:” and I’ll keep what follows.</Text>
            : (all ? facts : facts.slice(0, FIRST)).map(fact => (
              <SettingsRow key={fact.id} className="bot-fact" label={fact.text} description={dayOf(fact.savedAt, new Date())}>
                <IconButton icon="trash" size="sm" label={`Delete “${fact.text}”`} onClick={() => void removeFact(fact, source, () => setFacts(now => now && now.filter(one => one.id !== fact.id)))} />
              </SettingsRow>
            ))}
      </SettingsCard>
      {facts && !all && facts.length > FIRST && <Button size="sm" variant="ghost" onClick={() => setAll(true)}>{`Show all ${facts.length}`}</Button>}
    </SettingsSection>
  )
}
