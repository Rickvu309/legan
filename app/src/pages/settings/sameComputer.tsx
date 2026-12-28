import { useState } from 'react'
import type { Computer } from '../../../../shared/index.ts'
import { recentText } from '../../lib/when.ts'
import { api } from '../../lib/remote/index.ts'
import { Button, Icon, SettingsCard, SettingsRow, SettingsSection, toast } from '../../design-system/index.ts'
import { SAME_COMPUTER } from './computerFacts.ts'
import { useDates } from './dates.ts'
import { failureOf } from './remoteChannels.ts'

export function SameComputer({ computer }: { computer: Computer }) {
  const d = useDates()
  const [sent, setSent] = useState<{ earlier: string; same: boolean; done: boolean } | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const { name, sameAs } = computer
  if (!sameAs || (sent?.done && sent.earlier === sameAs.id)) return null
  const { id: earlier, lastSeenAt, holds, hub } = sameAs
  const busy = sent?.earlier === earlier ? sent : null

  const answer = async (same: boolean) => {
    setSent({ earlier, same, done: false })
    setRefused(null)
    try {
      await api().machines.answerSame(computer.id, earlier, same)
      toast(same ? 'Your choices moved here' : 'Kept as another computer')
    } catch (error) {
      if ((error as { status?: number }).status !== 404) {
        setSent(null)
        setRefused(failureOf(error)!.message)
        return
      }
    }
    setSent({ earlier, same, done: true })
  }

  return (
    <SettingsSection className="s-section" aria-label={SAME_COMPUTER}>
      <SettingsCard flush>
        <SettingsRow className="pc-row pc-same" data-part="same" icon={<Icon name="computer" size={16} />} label={SAME_COMPUTER}
          description={(
            <>
              <span className="pc-line">An earlier entry “{name}” was last seen {recentText(lastSeenAt) ?? d.when(lastSeenAt)}. If you answer yes, Legan moves your choices here and removes that entry. Work still set to that entry ends.{hub && ' Its hub connections end, so set them up again afterwards.'}</span>
              {holds && <span className="pc-line">What you turned off there stays off here until you answer or that computer is online again. If you answer no, it is turned on here.</span>}
              <span role="status">{refused && <span className="pc-line pc-problem">{refused}</span>}</span>
            </>
          )}>
          <Button size="sm" loading={busy?.same === false} disabled={!!busy} onClick={() => answer(false)}>No, another one</Button>
          <Button size="sm" loading={busy?.same === true} disabled={!!busy} onClick={() => answer(true)}>Yes, same computer</Button>
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}
