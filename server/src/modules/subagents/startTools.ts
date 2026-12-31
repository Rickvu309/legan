import type { Clock, Db, Tool } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { SubagentsHandle } from './index.ts'
import type { Holding } from './keys.ts'
import { listComputers } from './listComputers.ts'
import { runTools, type QuestionFor } from './runTools.ts'
import { settingOf } from './setting.ts'
import type { Store } from './store.ts'

type Deps = { work: RunsHandle; subagents: Pick<SubagentsHandle, 'start' | 'list' | 'stop'>; records: Pick<WorkspaceHandle, 'get'>; given: Store['given']; db: Db; clock: Clock; questionFor?: QuestionFor }

const alwaysThePerson: QuestionFor = async () => 'person'

export const startTools = ({ records, questionFor = alwaysThePerson, ...deps }: Deps, holder: () => Holding): readonly Tool[] =>
  [...runTools({ ...deps, questionFor }, holder), listComputers(deps.work, deps.clock, holder, workspace => settingOf(records, workspace))]
