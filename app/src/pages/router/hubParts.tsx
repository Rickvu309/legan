import { Badge, CodeBlock, Icon, SettingsCard, SettingsRow } from '../../design-system/index.ts'
import { leganCommand } from '../../lib/agent/fixes.ts'
import { hrefTo } from '../../lib/router.ts'
import { hubSources } from '../../lib/hubs/hubs.ts'
import { useStore } from '../../lib/store.ts'
import { kindsUsing, type Ending, type Mark } from './hubFacts.ts'
import { ROUTER } from './moved.ts'

export const State = ({ tone, label, live = false }: Mark & { live?: boolean }) => <span className="pc-state" data-tone={tone} role={live ? 'status' : undefined}><Badge dot tone={tone} /><span>{label}</span></span>

export const Command = ({ name, args }: { name: string; args: string }) => <div className="pc-terminal"><CodeBlock filename={name} code={leganCommand(`hub ${args}`)} showCopy /></div>

export const endingBody = ({ ends, forget, also, after }: Ending, hub: string) => (
  <div className="hubt-do">
    <p>{ends}</p>
    {forget && <><p>To end it at once, run this in Terminal on {hub}.{also && ` ${also}`}</p><CodeBlock filename="Terminal" code={leganCommand(`hub ${forget}`)} showCopy /></>}
    <p>{after}</p>
  </div>
)

export const BackToRouter = () => <a className="s-backlink" href={hrefTo(ROUTER)}><Icon name="back" style={{ width: 'var(--space-4)', height: 'var(--space-4)' }} />Router</a>

export function UsedFor({ hub, none }: { hub: string; none?: string }) {
  const kinds = useStore(s => kindsUsing(hubSources(hub), s.computer?.routes))
  const says = kinds ? `Set to use this hub: ${kinds}.` : none
  return says && (
    <SettingsCard flush>
      <SettingsRow className="pc-row" to={ROUTER} label="What goes where" description={says}><Icon name="chevronRight" /></SettingsRow>
    </SettingsCard>
  )
}
