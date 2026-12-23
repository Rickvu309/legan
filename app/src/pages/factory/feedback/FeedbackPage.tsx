import type { Project } from '../../../../../shared/index.ts'
import { Button, Crumbs, Panel, useHotkey } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { AgentButton } from '../../../shell/AgentButton.tsx'
import { modulePath } from '../frame/paths.ts'
import type { ModulePageProps } from '../frame/modules.ts'
import { RecordCrumb } from '../kit/RecordCrumb.tsx'
import { undoLast } from './actions.ts'
import { openAddFeedback } from './AddFeedback.tsx'
import { Inbox } from './Inbox.tsx'
import { openNewTheme } from './MakeWork.tsx'
import { Themes } from './Themes.tsx'
import './feedback.css'

export type ListProps = { project: Project; open: string | null }

export function FeedbackPage({ project, section, kind, record }: ModulePageProps) {
  const themes = kind === 'theme' || (!kind && section === 'themes')
  const List = themes ? Themes : Inbox
  const title = useStore(s => (themes ? s.feedbackThemes : s.feedback)?.find(one => one.key === record)?.title)
  const add = themes ? 'New theme' : 'New feedback'
  useHotkey('mod+z', undoLast)
  return (
    <Panel className="fac-module fb-panel" bodyClassName="fb-body" actions={<>
      <Button kind="primary" icon="plus" className="fac-create" aria-label={add} onClick={() => themes ? openNewTheme({ project: project.id }) : openAddFeedback(project.id)}><span className="fac-create-label">{add}</span></Button>
      <AgentButton context={{ type: 'project', id: project.id }} />
    </>} title={(
      <Crumbs items={[
        { label: 'Feedback', to: modulePath(project.id, 'feedback') },
        { label: themes ? 'Themes' : 'Inbox', ...(record && { to: modulePath(project.id, 'feedback', themes ? 'themes' : '') }) },
        ...(record ? [{ label: title ? <RecordCrumb record={{ key: record, title }} /> : record }] : []),
      ]} />
    )}>
      <List key={themes ? 'themes' : 'inbox'} project={project} open={record} />
    </Panel>
  )
}
