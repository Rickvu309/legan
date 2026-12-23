import type { ReactNode } from 'react'
import type { Project } from '../../../../../shared/index.ts'
import { Button, Crumbs, Panel, Tabs } from '../../../design-system/index.ts'
import { navigate, useRoute } from '../../../lib/router.ts'
import { AgentButton } from '../../../shell/AgentButton.tsx'
import type { ModulePageProps } from '../frame/modules.ts'
import { listPath } from '../kit/kinds.ts'
import { openNewTestCase } from './NewTestCase.tsx'
import { openNewTestRun } from './NewTestRun.tsx'
import { RunPage } from './RunPage.tsx'
import { TestCases } from './TestCases.tsx'
import { TestRuns } from './TestRuns.tsx'
import './tests.css'

export function Tests({ project, section, kind, record }: ModulePageProps) {
  const open = useRoute().query['case'] ?? null
  if (kind === 'testRun' && record) {
    return (
      <Panel bodyClassName="tst-body" title={<Crumbs items={[{ label: 'Tests', to: listPath('testCase', project.id) }, { label: 'Test runs', to: listPath('testRun', project.id) }, { label: record }]} />} actions={<AgentButton context={{ type: 'project', id: project.id }} />}>
        <RunPage key={record} runKey={record} open={open} />
      </Panel>
    )
  }
  if (section === 'runs') return <List project={project} tab="testRun" action={<Button size="sm" icon="plus" aria-label="New test run" onClick={() => openNewTestRun({ project: project.id })}><span className="tst-long">New test run</span></Button>}><TestRuns project={project} /></List>
  return <List project={project} tab="testCase" action={<Button size="sm" icon="plus" aria-label="New test case" onClick={() => openNewTestCase({ project: project.id })}><span className="tst-long">New test case</span></Button>}><TestCases project={project} open={kind === 'testCase' ? record : null} /></List>
}

type ListKind = 'testCase' | 'testRun'

const LISTS: { id: ListKind; label: string }[] = [{ id: 'testCase', label: 'Test cases' }, { id: 'testRun', label: 'Test runs' }]

const List = ({ project, tab, action, children }: { project: Project; tab: ListKind; action: ReactNode; children: ReactNode }) => (
  <Panel bodyClassName="tst-body" title={<div className="tst-head"><span className="tst-long"><Crumbs items={[{ label: 'Tests' }]} /></span><Tabs variant="compact" label="Tests" tabs={LISTS} value={tab} onChange={id => navigate(listPath(id as ListKind, project.id))} /></div>} actions={<>{action}<AgentButton context={{ type: 'project', id: project.id }} /></>}>{children}</Panel>
)
