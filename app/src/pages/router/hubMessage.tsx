import { useEffect, useState } from 'react'
import { SettingsCard, SettingsRow, SettingsSection, Toggle } from '../../design-system/index.ts'
import { failedText, hubCalls, type HubMessages } from './hubCalls.ts'

const LABEL = 'Message me when my hub goes off'

const whenText = ({ byMail }: HubMessages): string =>
  `You get a message in Telegram${byMail ? ', or by email if you haven’t connected it' : ''}, when the hub has been off for 10 minutes, at most once a day. Legan keeps to your quiet hours, and stays silent when you turned the hub off yourself.`

export function HubMessage() {
  const [now, setNow] = useState<HubMessages | null>(null)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)

  useEffect(() => {
    let here = true
    let latest = 0
    const read = () => {
      const mine = ++latest
      hubCalls.messages().then(answer => { if (here && mine === latest) setNow(answer) }, () => {})
    }
    read()
    window.addEventListener('online', read)
    return () => {
      here = false
      window.removeEventListener('online', read)
    }
  }, [])

  if (!now) return null

  const change = async (on: boolean) => {
    if (saving) return
    setFailed(null)
    setSaving(true)
    setNow({ ...now, on })
    try {
      setNow(await hubCalls.setMessages(on))
    } catch (error) {
      setNow(now)
      setFailed(failedText(error, 'Legan couldn’t save this. Try again.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <SettingsSection className="s-section" title="Messages">
      <SettingsCard flush>
        <SettingsRow className="pc-row" label={LABEL} description={<>
          <span className="pc-line">{whenText(now)}</span>
          {failed && <span className="pc-line pc-problem" role="alert">{failed}</span>}
        </>}>
          <Toggle label={LABEL} checked={now.on} onChange={on => void change(on)} />
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}
