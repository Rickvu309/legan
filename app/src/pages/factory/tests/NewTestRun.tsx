import { useRef, useState } from 'react'
import type { TestRun } from '../../../../../shared/index.ts'
import { Button, Dialog, openDialog, toast } from '../../../design-system/index.ts'
import { ReasonButton } from '../kit/ReasonButton.tsx'
import { ApiError } from '../../../lib/remote/index.ts'
import { navigate } from '../../../lib/router.ts'
import { getState } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { factoryApi } from '../api.ts'
import { projectHere } from '../kit/compose.ts'
import { recordPath } from '../kit/kinds.ts'
import { NewRecord, openComposer, useNewRecord } from '../kit/NewRecord.tsx'
import { editRecord } from '../kit/useEdits.ts'
import { PickCases } from './PickCases.tsx'
import './tests.css'

type From = { project?: string | null; cases?: readonly string[] }

export function openNewTestRun({ project = projectHere(), cases }: From = {}): void {
  if (!getState().projects.length) {
    toast('A test run belongs to a project. Create a project first.', { action: 'New project', onAction: () => actions.newProject?.() })
    return
  }
  openComposer(close => <NewTestRun project={project} cases={cases} close={close} />)
}

function NewTestRun({ project, cases, close }: { project: string | null; cases: readonly string[] | undefined; close: () => void }) {
  const made = useRef<string | null>(null)
  const form = useNewRecord<{ cases: string[] }>({
    kind: 'testRun', project, extra: { cases: [] }, ...(cases && { chosen: { cases: [...cases] } }),
    send: async (input, extra) => {
      if (!extra.cases.length) throw new ApiError({ code: 'cases_required', message: 'Choose at least one test case.', status: 422 })
      const run = await factoryApi().createTestRun({ ...input, cases: extra.cases })
      made.current = run.key
      return run
    },
    close: () => {
      close()
      if (made.current) navigate(recordPath('testRun', made.current))
    },
  })
  const { draft: { project: here, extra }, setExtra } = form
  return (
    <NewRecord form={form} placeholder="What is being tested, such as a release or a build">
      <PickCases key={here} project={here ?? ''} value={extra.cases} onChange={next => setExtra({ cases: next })} />
    </NewRecord>
  )
}

export const openAddCases = (run: TestRun, cases: readonly string[]): void => { openDialog(close => <AddCases run={run} cases={cases} close={close} />) }

function AddCases({ run, cases, close }: { run: TestRun; cases: readonly string[]; close: () => void }) {
  const [picked, setPicked] = useState<string[]>([])
  const add = () => {
    editRecord('testRuns', run.id, { cases: [...cases, ...picked] })
    close()
    toast(picked.length === 1 ? '1 test case added' : `${picked.length} test cases added`)
  }
  return (
    <Dialog title={`Add test cases to ${run.key}`} width={620} onClose={close} footer={<ReasonButton kind="primary" reason={picked.length ? null : 'Pick a test case first.'} onClick={add}>{picked.length > 1 ? `Add ${picked.length} test cases` : 'Add test case'}</ReasonButton>}>
      <div className="tst-add"><PickCases project={run.project} value={picked} locked={cases} onChange={setPicked} /></div>
    </Dialog>
  )
}
