import { copyWithToast, Button, Icon, IconButton, LeganLogo, Menu, toast, usePopover, Crumbs, Panel } from '../../design-system'
import { pageLink } from '../../lib/pageLink.js'
import { navigate, hrefTo } from '../../lib/router.js'
import { update, useStore } from '../../lib/store.js'
import { available } from '../../lib/available.js'

export function Agent() {
  const starred = useStore(s => s.agentStarred)
  const myEmail = useStore(s => s.people.find(p => p.id === s.session.me)?.email)
  const stored = useStore(s => s.settings.agent)
  const settings = available('agentAccess') ? stored : { ...stored, enabled: true, sources: 'Linked only' }
  const linked = settings.sources === 'Linked only'
  const draftsOnly = settings.sendThrough === 'Drafts only'
  const mail = available('reviews')
  const permissions = [
    { icon: 'docRow', title: linked ? 'Read linked items' : 'Read linked items and team files',
      text: !linked ? 'Includes files from selected teams.' : mail ? 'Only the issues, files and threads you link.' : 'Only the issues, projects, documents and files you link.', value: settings.enabled ? 'Allowed' : 'Paused' },
    mail && { icon: 'mail', title: 'Send an email', text: draftsOnly ? 'Sending is off for this workspace.' : 'You approve every send. Lists of 50+ need a second review.',
      value: draftsOnly ? 'Drafts only' : 'Approval required' },
    mail && { icon: 'shield', title: 'Delete messages', text: 'Legan cannot delete mail.', value: 'Blocked' },
  ].filter(Boolean)
  const connection = useStore(s => s.connections?.find(c => c.id === 'gmail'))
  const gmail = connection?.status
  const email = connection?.account || myEmail
  const more = usePopover()
  const star = () => { update({ agentStarred: !starred }); toast(starred ? 'Removed from favorites' : 'Added to favorites') }
  return (
    <Panel
      title={<Crumbs items={[{ label: 'Workspace', to: '/workspace' }, { label: 'Agents', to: '/settings/agents' }, { label: 'Legan' }]} />}
      actions={<>
        <IconButton icon="star" label={starred ? 'Remove from favorites' : 'Add to favorites'} pressed={starred} onClick={star} />
        <IconButton ref={more.ref} icon="more" label="More" pressed={more.open} onClick={more.toggle} />
      </>}
    >
      {more.open && (
        <Menu anchor={more.anchor} onClose={more.close} align="end" width={220}
          items={[
            { id: 'wb', label: 'Open Work', icon: 'asChat', onSelect: () => navigate('/workbench') },
            available('agentAccess') && { id: 'perm', label: 'Manage permissions', icon: 'shield', onSelect: () => navigate('/settings/agents/legan') },
            { id: 'copy', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(pageLink(), 'Link copied') },
          ].filter(Boolean)} />
      )}
      <div className="as-profile">
        <div className="as-profile-head"><span className="as-profile-mark"><LeganLogo size={48} /></span><h1>Legan</h1></div>
        <p className="as-profile-desc">{!settings.enabled ? 'Legan is paused.' : mail ? 'Prepares emails, summaries and project updates from files you choose.' : 'Answers questions and writes documents from the work you link.'}</p>
        <h2>Permissions</h2>
        <div className="as-perms">
          {permissions.map(p => {
            const Row = available('agentAccess') ? 'a' : 'div'
            return (
              <Row key={p.title} className="as-perm" href={Row === 'a' ? hrefTo('/settings/agents/legan') : undefined}>
                <Icon name={p.icon} />
                <div><div className="as-perm-title">{p.title}</div><div className="as-perm-text">{p.text}</div></div>
                <span className="as-perm-value">{p.value}</span>
              </Row>
            )
          })}
        </div>
        {available('integrations') && <div className="as-gmail">
          <span>Gmail, {gmail === 'connected' ? `Connected as ${email}` : gmail === 'needs-signin' ? `Sign-in needed for ${email}` : 'Not connected'}</span>
          <Button onClick={() => navigate('/settings/connections/gmail')}>{gmail === 'connected' ? 'Manage Gmail' : gmail === 'needs-signin' ? 'Reconnect Gmail' : 'Connect Gmail'}</Button>
        </div>}
        <div className="as-profile-actions">
          <Button kind="primary" onClick={() => navigate('/workbench')}>Open Work</Button>
          {available('agentAccess') && <Button onClick={() => navigate('/settings/agents/legan')}>Manage permissions</Button>}
        </div>
      </div>
    </Panel>
  )
}
