import { useStore } from '../../lib/store.js'
import { SettingsSection, SettingsCard, SettingsRow, Button, Icon, Badge, InlineCode } from '../../design-system'
import { Page, Go, Val } from '../settings/kit.jsx'
import { AGENTS, computerStatus } from './model.js'
import { STATUS_LABEL } from './Overview.jsx'

function Channel({ icon, name, connected, detail, setup }) {
  return (
    <div className="bs-channel">
      <span className="ico-box"><Icon name={icon} /></span>
      <div className="main">
        <div className="a">{name}{connected && <Badge tone="accent" size="sm">Connected</Badge>}</div>
        <div className="b">{connected ? detail : setup}</div>
      </div>
      <Button kind={connected ? 'secondary' : 'primary'} href="#/beta/channels" aria-label={(connected ? 'Manage ' : 'Set up ') + name}>{connected ? 'Manage' : 'Set up'}</Button>
    </div>
  )
}

// Channels belong to the Channels page. Setup shows the same state and sends you there to change it.
export function Accounts() {
  const a = useStore(s => s.betaSetup.accounts)
  const ch = useStore(s => s.channels)
  const c = useStore(s => s.betaSetup.computer)
  return (
    <Page title="Accounts" sub="How you sign in and where tasks can reach Legan.">
      <SettingsSection className="s-section" title="Channels" description="Hand over tasks and get results outside the app. Everything stays in the task.">
        <SettingsCard flush>
          <Channel icon="mail" name="Email" connected={ch.email.status === 'connected'}
            detail={<>Send or forward tasks to <InlineCode>{ch.email.address}</InlineCode></>}
            setup="Send tasks to Legan from your work address." />
          <Channel icon="bsPlane" name="Telegram" connected={ch.telegram.status === 'connected'}
            detail={<>Chatting as @{ch.telegram.username}</>}
            setup="Chat with the Legan bot to hand over tasks and get updates." />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection className="s-section" title="Computer">
        <SettingsCard flush>
          <SettingsRow href="#/beta/setup/computer" label={c.name || 'No computer connected'}
            description={c.name ? `Runs tasks with ${AGENTS[c.agent].label} by default` : 'Connect a computer to run tasks'}>
            <Val>{STATUS_LABEL[computerStatus(c)]}</Val><Go />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection className="s-section" title="File storage" description="Let Legan read project files from cloud storage.">
        <SettingsCard flush>
          <SettingsRow label="Google Drive" description="Read files in shared project folders" locked="Coming later" />
          <SettingsRow label="OneDrive and SharePoint" description="Read files in shared project folders" locked="Coming later" />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection className="s-section" title="Sign-in">
        <SettingsCard flush>
          <SettingsRow label={a.signIn.provider === 'Google' ? 'Google account' : 'Email code'} description={a.signIn.email}>
            <Val>Used to sign in</Val>
          </SettingsRow>
          <SettingsRow href="#/settings/account" label="Profile and sessions" description="Name, photo and signed-in devices">
            <Go />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </Page>
  )
}
