import { useState } from 'react'
import type { AgentAccount } from '../../../../../shared/index.ts'
import {
  ActionMenu, Badge, Button, CodeBlock, Frame, Icon, ModelLogo, Panel, SettingsCard, SettingsPage, SettingsRow, SettingsSection, Sidebar, Toggle, confirmDialog, toast,
} from '../../../design-system/index.ts'
import { hrefTo, navigate } from '../../../lib/router.ts'
import '../../settings/index.tsx'
import { tabPath } from './kit.tsx'
import { useWorld } from './state.tsx'
import type { ProtoComputer } from './world.ts'

const HOME = '/settings/agents/computer'
const AGENT = { claude: 'Claude Code', codex: 'Codex' }

const State = ({ tone, children }: { tone: 'review' | 'pending' | 'error' | 'neutral'; children: string }) => <span className="pc-state"><Badge dot tone={tone} />{children}</span>

const summary = (c: ProtoComputer, accounts: AgentAccount[]) => {
  if (c.status === 'offline') return 'Last seen 2 days ago. Wake it, or start Legan on it again.'
  if (c.canBuild === 'windows') return `${c.os}. Writes documents. Can’t build work orders on Windows yet.`
  const ready = accounts.filter(a => a.machine === c.id && a.state === 'ready').length
  return `${c.os}, ${c.repos.length ? `${c.repos.length} ${c.repos.length === 1 ? 'repository' : 'repositories'}` : 'no repositories yet'}, ${ready ? `${ready} ${ready === 1 ? 'account' : 'accounts'} connected` : 'no account connected'}`
}

function List() {
  const { world } = useWorld()
  return (
    <SettingsPage className="s-page" title="Computers" description="Legan does your work on these computers, with Claude Code or Codex." actions={<Button icon="plus">Add computer</Button>}>
      <SettingsSection className="s-section">
        <SettingsCard flush>
          {world.computers.map(c => (
            <SettingsRow key={c.id} className="pc-row" icon={<Icon name="computer" size={16} />} label={c.name} description={summary(c, world.accounts)} onClick={() => navigate('/settings/computer/' + c.id)}>
              <State tone={c.status === 'online' ? 'review' : 'neutral'}>{c.status === 'online' ? 'Online' : 'Offline'}</State><Icon name="chevronRight" />
            </SettingsRow>
          ))}
          {!world.computers.length && <SettingsRow className="pc-device pc-waiting" icon={<Icon name="computer" size={16} />} label="No computer yet" />}
        </SettingsCard>
      </SettingsSection>
    </SettingsPage>
  )
}

const WORDS: Record<AgentAccount['state'], { tone: 'review' | 'pending' | 'error' | 'neutral'; label: string }> = {
  ready: { tone: 'review', label: 'Connected' }, signed_out: { tone: 'error', label: 'Signed out' }, expired: { tone: 'error', label: 'Sign-in expired' },
  changed: { tone: 'pending', label: 'Different person' }, disconnected: { tone: 'neutral', label: 'Not connected' }, unknown: { tone: 'neutral', label: 'Computer is offline' },
}

function AccountRow({ account, computer }: { account: AgentAccount; computer: ProtoComputer }) {
  const { change } = useWorld()
  const words = WORDS[account.state]
  const set = (state: AgentAccount['state']) => change(w => ({ ...w, accounts: w.accounts.map(a => a.id === account.id ? { ...a, state } : a) }))
  const fix = account.state === 'expired' || account.state === 'signed_out'
  const connect = () => { set('ready'); toast(`${AGENT[account.agent]} on ${computer.name} can build work orders`) }
  const disconnect = () => confirmDialog({
    title: `Disconnect ${AGENT[account.agent]} on ${computer.name}?`, danger: true, confirm: 'Disconnect account',
    body: 'No new build can use this account, and one that is running stops. Claude Code stays signed in on the computer.',
    onConfirm: () => { set('disconnected'); toast('Account disconnected') },
  })
  return (
    <>
      <SettingsRow icon={<ModelLogo agent={account.agent} />} label={`${AGENT[account.agent]} ${account.plan ?? ''}`} description={account.state === 'changed' ? `Now signed in as ${account.label}. Connect it again if that’s you.` : account.label}>
        <State tone={words.tone}>{words.label}</State>
        {account.state === 'disconnected' || account.state === 'changed' ? <Button size="sm" onClick={connect}>Connect</Button>
          : <ActionMenu label={`${AGENT[account.agent]} options`} items={[{ id: 'off', label: 'Disconnect account', icon: 'close', danger: true, onSelect: disconnect }]} />}
      </SettingsRow>
      {fix && <div className="pf-set-fix"><p>Sign in again on {computer.name}. Legan never asks for the password here.</p><CodeBlock code={`legan account login ${account.agent}`} filename="Terminal" /></div>}
    </>
  )
}

function One({ id }: { id: string }) {
  const { world, change } = useWorld()
  const [works, setWorks] = useState(true)
  const c = world.computers.find(x => x.id === id)
  if (!c) return <List />
  const accounts = world.accounts.filter(a => a.machine === c.id)
  const online = c.status === 'online'
  const remove = () => confirmDialog({
    title: `Remove “${c.name}”?`, danger: true, confirm: 'Remove computer',
    body: 'Legan stops the builds running on it and signs it out at once. Its accounts can’t be used any more. Work orders set to it keep their history and ask for another computer.',
    onConfirm: () => { change(w => ({ ...w, computers: w.computers.filter(x => x.id !== c.id), accounts: w.accounts.filter(a => a.machine !== c.id) })); navigate(HOME); toast(`“${c.name}” removed`) },
  })
  return (
    <SettingsPage className="s-page" title={c.name} description={`${c.os}. ${online ? 'Online' : 'Offline, last seen 2 days ago'}.`} above={<a className="s-backlink" href={hrefTo(HOME)}><Icon name="back" />Computers</a>}>
      <SettingsSection className="s-section">
        <SettingsCard flush>
          <SettingsRow label="Take new work" description={works ? 'Work you start can run here.' : 'Paused. Running work finishes. Nothing new starts here.'}>
            <Toggle size="lg" checked={works} label="Take new work" onChange={v => { setWorks(v); toast(v ? `${c.name} takes new work` : `${c.name} is paused`) }} />
          </SettingsRow>
          {c.updateAvailable && <SettingsRow label="Update available" description={`Runner ${c.runnerVersion}. It updates by itself when it isn’t working.`} />}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection className="s-section" title="Repositories" description="Work orders build only in repositories you added on this computer. Legan can’t add one from here.">
        <SettingsCard flush>
          {c.canBuild === 'windows' ? <SettingsRow label="Building isn’t available on Windows yet" description="This computer still writes documents. Use a Mac or a Linux computer for work orders." /> : <>
            {c.repos.map(r => <SettingsRow key={r.key} icon={<Icon name="folder" size={16} />} label={r.name} description={r.checks.length ? `Branch ${r.defaultBranch}. Checks: ${r.checks.map(x => x.name).join(', ')}` : `Branch ${r.defaultBranch}. No checks yet, so a review shows none.`} />)}
            <div className="pf-set-fix"><p>{c.repos.length ? 'Add another' : 'Add your first repository'}, on {c.name}:</p><CodeBlock code={'legan repo add ~/code/client-portal --check "npm test"'} filename="Terminal" /></div>
          </>}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection className="s-section" title="Accounts" description="Work orders use an account only after you connect it. The sign-in stays on this computer.">
        <SettingsCard flush>
          {accounts.map(a => <AccountRow key={a.id} account={a} computer={c} />)}
          {!accounts.length && <div className="pf-set-fix"><p>No account found. Sign in on {c.name}, and it shows here within a minute.</p><CodeBlock code="legan account login claude" filename="Terminal" /></div>}
        </SettingsCard>
      </SettingsSection>
      {c.canBuild !== 'windows' && <SettingsSection className="s-section" title="Use its accounts from your other computers" description="Your other computers send the work here over Tailscale. Only yours can, and Legan checks every build first.">
        <SettingsCard flush>
          <SettingsRow label={c.proxy ? 'On' : 'Off'} description={c.proxy ? 'A build on another computer can use the accounts above. The files it needs are copied here and deleted afterwards.' : 'The accounts above work only for builds on this computer.'}>
            <State tone={c.proxy ? 'review' : 'neutral'}>{c.proxy ? 'Reachable' : 'Not shared'}</State>
          </SettingsRow>
          <div className="pf-set-fix"><p>{c.proxy ? 'Turn it off' : 'Turn it on'}, on {c.name}:</p><CodeBlock code={c.proxy ? 'legan proxy off' : 'legan proxy on'} filename="Terminal" /></div>
        </SettingsCard>
      </SettingsSection>}
      <SettingsSection className="s-section">
        <SettingsCard flush><SettingsRow label="Remove computer" description="Stops its work and signs it out."><Button kind="danger" onClick={remove}>Remove</Button></SettingsRow></SettingsCard>
      </SettingsSection>
    </SettingsPage>
  )
}

export function Settings({ id }: { id: string | undefined }) {
  return (
    <Frame className="s-app" sidebar={
      <Sidebar id="settings" navigation className="s-side" label="Settings">
        <a href={hrefTo(tabPath('work-orders'))} className="s-back"><Icon name="back" />Back to app</a>
        <nav className="s-nav" aria-label="Settings sections">
          <div className="s-navgroup"><div className="s-group">Account</div>
            {[['gear', 'Preferences'], ['person', 'Profile'], ['bell', 'Notifications'], ['display', 'Appearance'], ['computer', 'Computers']].map(([icon, label]) => (
              <a key={label} href={hrefTo(HOME)} className="s-item" aria-current={label === 'Computers' ? 'page' : undefined}><span className="s-ico"><Icon name={icon!} /></span>{label}</a>
            ))}
          </div>
        </nav>
      </Sidebar>
    }>
      <Panel className="s-main" bodyClassName="s-panel" title={<a className="s-up" href={hrefTo(HOME)}><Icon name="back" />Settings</a>}>{id ? <One id={id} /> : <List />}</Panel>
    </Frame>
  )
}
