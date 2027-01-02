import type { Clock, Db, Tool } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { SubagentsHandle } from './index.ts'
import type { InTurn } from './inTurn.ts'
import type { Holding } from './keys.ts'
import { listComputers } from './listComputers.ts'
import { runTools, type QuestionFor, type ToChat } from './runTools.ts'
import { settingOf } from './setting.ts'
import type { Store } from './store.ts'

type Deps = { work: RunsHandle; subagents: Pick<SubagentsHandle, 'start' | 'list' | 'stopFor'>; records: Pick<WorkspaceHandle, 'get'>; given: Store['given']; db: Db; clock: Clock; questionFor: QuestionFor; toChat: ToChat; readsNow: () => boolean; inTurn: InTurn; signal: AbortSignal }

export const startTools = ({ records, ...deps }: Deps, holder: () => Holding): readonly Tool[] =>
  [...runTools({ ...deps, records }, holder), listComputers(deps.work, deps.clock, holder, workspace => settingOf(records, workspace))]
