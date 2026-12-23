import type { ReactNode } from 'react'
import type { Project, TestCase } from '../../../../../shared/index.ts'
import { Button, Crumbs, Panel } from '../../../design-system/index.ts'
import { useRoute } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { AgentButton } from '../../../shell/AgentButton.tsx'
import type { ModulePageProps } from '../frame/modules.ts'
import '../frame/frame.css'
import { listPath } from '../kit/kinds.ts'
import { RecordCrumb } from '../kit/RecordCrumb.tsx'
import { openNewTestCase } from './NewTestCase.tsx'
import { openNewTestRun } from './NewTestRun.tsx'
import { RunPage } from './RunPage.tsx'
import { TestCases } from './TestCases.tsx'
import { TestRuns } from './TestRuns.tsx'
import './tests.css'

export function Tests({ project, section, kind, record }: ModulePageProps) {
  const open = useRoute().query['case'] ?? null
  const run = useStore(s => kind === 'testRun' ? s.testRuns?.find(one => one.key === record) : undefined)
  const opened = useStore(s => kind === 'testCase' ? s.testCases?.find(one => one.key === record) : undefined)
  if (kind === 'testRun' && record) {
    return (
      <Panel className="fac-module" bodyClassName="tst-body" title={<Crumbs items={[{ label: 'Tests', to: listPath('testCase', project.id) }, { label: 'Test runs', to: listPath('testRun', project.id) }, { label: run ? <RecordCrumb record={run} /> : record }]} />} actions={<AgentButton context={{ type: 'project', id: project.id }} />}>
        <RunPage key={record} runKey={record} open={open} />
      </Panel>
    )
  }
  if (section === 'runs') return <List project={project} label="Test runs" action={<Button kind="primary" icon="plus" className="fac-create" aria-label="New test run" onClick={() => openNewTestRun({ project: project.id })}><span className="fac-create-label">New test run</span></Button>}><TestRuns project={project} /></List>
  return <List project={project} label="Test cases" opened={opened} action={<Button kind="primary" icon="plus" className="fac-create" aria-label="New test case" onClick={() => openNewTestCase({ project: project.id })}><span className="fac-create-label">New test case</span></Button>}><TestCases project={project} open={kind === 'testCase' ? record : null} /></List>
}

const List = ({ project, label, opened, action, children }: { project: Project; label: string; opened?: TestCase | undefined; action: ReactNode; children: ReactNode }) => (
  <Panel className="fac-module" bodyClassName="tst-body" title={<Crumbs items={[{ label: 'Tests', to: listPath('testCase', project.id) }, ...(opened ? [{ label, to: listPath('testCase', project.id) }, { label: <RecordCrumb record={opened} /> }] : [{ label }])]} />} actions={<>{action}<AgentButton context={{ type: 'project', id: project.id }} /></>}>{children}</Panel>
)
