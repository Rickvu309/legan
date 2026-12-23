import { Button, Crumbs, Panel, useHotkey } from '../../../design-system/index.ts'
import { AgentButton } from '../../../shell/AgentButton.tsx'
import { modulePath } from '../frame/paths.ts'
import type { ModulePageProps } from '../frame/modules.ts'
import { undoLast } from './actions.ts'
import { openAddFeedback } from './AddFeedback.tsx'
import { Inbox } from './Inbox.tsx'
import { openNewTheme } from './MakeWork.tsx'
import { Themes } from './Themes.tsx'
import './feedback.css'

export function FeedbackPage({ project, section, kind, record }: ModulePageProps) {
  const themes = kind === 'theme' || (!kind && section === 'themes')
  const List = themes ? Themes : Inbox
  useHotkey('mod+z', undoLast)
  return (
    <Panel className="fb-panel" bodyClassName="fb-body" actions={<>
      <Button icon="plus" className="fb-new" onClick={() => themes ? openNewTheme({ project: project.id }) : openAddFeedback(project.id)}><span className="fb-new-words">{themes ? 'New theme' : 'New feedback'}</span></Button>
      <AgentButton context={{ type: 'project', id: project.id }} />
    </>} title={(
      <Crumbs items={[
        { label: 'Feedback', to: modulePath(project.id, 'feedback') },
        { label: themes ? 'Themes' : 'Inbox', ...(record && { to: modulePath(project.id, 'feedback', themes ? 'themes' : '') }) },
        ...(record ? [{ label: record }] : []),
      ]} />
    )}>
      <List key={themes ? 'themes' : 'inbox'} project={project} open={record} />
    </Panel>
  )
}
